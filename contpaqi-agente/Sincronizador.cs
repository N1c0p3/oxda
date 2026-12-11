using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace OxdaContpaqi;

public sealed class Sincronizador(IFuente fuente, Oxda oxda)
{
    private const int MaxBytesPorLote = 1_500_000;
    private const int MaxFilasPorLote = 1_000;
    private const int LotesEntreGuardados = 10;

    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public void Ejecutar()
    {
        var reloj = Stopwatch.StartNew();
        string? error = null;
        var administrador = false;
        var completo = false;
        List<string> sinAcceso = [];
        var resultados = new List<ResultadoTabla>();
        try
        {
            administrador = fuente.EsAdministrador();
            var bases = fuente.Inventario(out sinAcceso);
            var tablas = bases.SelectMany(baseDatos => baseDatos.Tablas).ToList();
            Registro.Info($"Inventario: {bases.Count} bases, {tablas.Count} tablas, {sinAcceso.Count} sin permiso.");

            // El inventario completo solo viaja si cambió la estructura o cada 6 horas; si no,
            // basta con preguntar qué tablas copiar.
            var huella = Inventario.Huella(tablas);
            completo = Inventario.TocaCompleto(huella);
            var respuesta = completo
                ? oxda.Enviar(JsonSerializer.Serialize(new
                {
                    accion = "inventario",
                    equipo = Environment.MachineName,
                    version = Programa.Version,
                    administrador,
                    sinAcceso,
                    tablas,
                }, Json))
                : oxda.Enviar("""{"accion":"configuracion"}""");
            if (completo) Inventario.Guardar(huella);
            var porSincronizar = respuesta?["tablas"].Deserialize<List<TablaPorSincronizar>>() ?? [];
            Registro.Info($"OXDA pidió {porSincronizar.Count} tablas.");

            var indice = tablas.ToDictionary(tabla => (tabla.Base, tabla.Clave));
            foreach (var pedida in porSincronizar)
            {
                if (!indice.TryGetValue((pedida.Base, pedida.Tabla), out var tabla)) continue;
                var resultado = SincronizarTabla(tabla, pedida.Generacion);
                // Solo viaja lo que cambió o falló; en la vuelta completa, todo, para refrescar conteos.
                if (resultado is not null && (completo || resultado.Cambios || resultado.Error is not null)) resultados.Add(resultado);
            }
        }
        catch (LimiteAlcanzado limite)
        {
            error = limite.Message;
            Registro.Info(limite.Message);
        }
        catch (Exception fallo)
        {
            error = fallo.Message;
            Registro.Error("La sincronización se detuvo", fallo);
        }

        try
        {
            oxda.Enviar(JsonSerializer.Serialize(new
            {
                accion = "resumen",
                equipo = Environment.MachineName,
                version = Programa.Version,
                administrador,
                error,
                duracionSegundos = (int)reloj.Elapsed.TotalSeconds,
                sinAcceso = completo ? sinAcceso : null,
                tablas = resultados,
            }, new JsonSerializerOptions(Json) { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull }));
        }
        catch (Exception fallo)
        {
            Registro.Error("No se pudo reportar el estado a OXDA", fallo);
        }
        Registro.Info($"Terminado en {reloj.Elapsed.TotalSeconds:0} s.");
    }

    private ResultadoTabla? SincronizarTabla(Tabla tabla, int generacion)
    {
        var estado = Estado.Cargar(tabla, generacion);
        var vistas = new HashSet<string>(StringComparer.Ordinal);
        var lote = new List<Fila>();
        var bytesLote = 0;
        int enviadas = 0, lotes = 0, filas = 0;

        void Enviar()
        {
            if (lote.Count == 0) return;
            oxda.Enviar(PaqueteFilas(tabla, generacion, lote));
            foreach (var fila in lote) estado.Hashes[fila.Llave] = fila.Hash;
            enviadas += lote.Count;
            lote.Clear();
            bytesLote = 0;
            if (++lotes % LotesEntreGuardados == 0) estado.Guardar();
        }

        try
        {
            foreach (var fila in fuente.LeerFilas(tabla))
            {
                if (!vistas.Add(fila.Llave)) continue;
                filas++;
                if (estado.Hashes.TryGetValue(fila.Llave, out var hash) && hash == fila.Hash) continue;
                lote.Add(fila);
                bytesLote += fila.Json.Length + fila.Llave.Length + 32;
                if (bytesLote >= MaxBytesPorLote || lote.Count >= MaxFilasPorLote) Enviar();
            }
            Enviar();

            var borradas = estado.Hashes.Keys.Where(llave => !vistas.Contains(llave)).ToList();
            foreach (var grupo in borradas.Chunk(MaxFilasPorLote))
            {
                oxda.Enviar(JsonSerializer.Serialize(new { accion = "borrar", @base = tabla.Base, tabla = tabla.Clave, generacion, llaves = grupo }, Json));
                foreach (var llave in grupo) estado.Hashes.Remove(llave);
            }

            estado.Guardar();
            if (enviadas > 0 || borradas.Count > 0) Registro.Info($"{tabla.Base}.{tabla.Clave}: {enviadas} nuevas o cambiadas, {borradas.Count} borradas.");
            return new ResultadoTabla(tabla.Base, tabla.Clave, filas, enviadas > 0 || borradas.Count > 0, null);
        }
        catch (OxdaError fallo) when (fallo.Estatus == 409)
        {
            // Dirección la desactivó o pidió reenviarla mientras corría; la próxima vuelta empieza limpia.
            Registro.Info($"{tabla.Base}.{tabla.Clave}: cambió en OXDA durante el envío, se retoma en la próxima vuelta.");
            return null;
        }
        catch (OxdaError fallo) when (fallo.Estatus == 413)
        {
            // Lo ya enviado queda registrado; nada más se envía hasta que haya espacio.
            estado.Guardar();
            throw new LimiteAlcanzado(fallo.Message);
        }
        catch (Exception fallo)
        {
            estado.Guardar();
            Registro.Error($"{tabla.Base}.{tabla.Clave}", fallo);
            return new ResultadoTabla(tabla.Base, tabla.Clave, filas, false, fallo.Message);
        }
    }

    private static string PaqueteFilas(Tabla tabla, int generacion, List<Fila> lote)
    {
        using var memoria = new MemoryStream();
        using (var escritor = new Utf8JsonWriter(memoria))
        {
            escritor.WriteStartObject();
            escritor.WriteString("accion", "filas");
            escritor.WriteString("base", tabla.Base);
            escritor.WriteString("tabla", tabla.Clave);
            escritor.WriteNumber("generacion", generacion);
            escritor.WriteStartArray("filas");
            foreach (var fila in lote)
            {
                escritor.WriteStartObject();
                escritor.WriteString("llave", fila.Llave);
                escritor.WritePropertyName("datos");
                escritor.WriteRawValue(fila.Json, skipInputValidation: true);
                escritor.WriteEndObject();
            }
            escritor.WriteEndArray();
            escritor.WriteEndObject();
        }
        return Encoding.UTF8.GetString(memoria.ToArray());
    }
}

public sealed record ResultadoTabla(
    [property: JsonPropertyName("base")] string Base,
    [property: JsonPropertyName("tabla")] string Tabla,
    [property: JsonPropertyName("filas")] int Filas,
    [property: JsonIgnore] bool Cambios,
    [property: JsonPropertyName("error")] string? Error);

public sealed class LimiteAlcanzado(string mensaje) : Exception(mensaje);

/// <summary>Recuerda cuándo se envió el inventario completo y con qué estructura.</summary>
public static class Inventario
{
    private static readonly TimeSpan Vigencia = TimeSpan.FromHours(6);
    private static string Archivo => Path.Combine(Configuracion.Carpeta, "estado", "inventario.txt");

    // Solo la estructura: los conteos de filas cambian todo el día y no justifican reenviarlo.
    public static string Huella(IEnumerable<Tabla> tablas) =>
        Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(
            tablas.Select(tabla => new { tabla.Base, tabla.Clave, tabla.Producto, tabla.Columnas, tabla.Llave })))));

    public static bool TocaCompleto(string huella)
    {
        if (!File.Exists(Archivo)) return true;
        var partes = File.ReadAllText(Archivo).Split('\t');
        return partes.Length != 2 || partes[0] != huella
            || !long.TryParse(partes[1], out var ticks) || DateTime.UtcNow - new DateTime(ticks, DateTimeKind.Utc) > Vigencia;
    }

    public static void Guardar(string huella)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Archivo)!);
        File.WriteAllText(Archivo, $"{huella}\t{DateTime.UtcNow.Ticks}");
    }
}

/// <summary>Lo último que OXDA recibió de cada tabla, para mandar solo lo que cambió.</summary>
public sealed class Estado
{
    public Dictionary<string, string> Hashes { get; } = new(StringComparer.Ordinal);
    private string archivo = "";
    private int generacion;

    public static Estado Cargar(Tabla tabla, int generacion)
    {
        var carpeta = Path.Combine(Configuracion.Carpeta, "estado");
        Directory.CreateDirectory(carpeta);
        var nombre = Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(Encoding.UTF8.GetBytes($"{tabla.Base}\n{tabla.Clave}")));
        var estado = new Estado { archivo = Path.Combine(carpeta, nombre + ".txt"), generacion = generacion };
        if (!File.Exists(estado.archivo)) return estado;

        var lineas = File.ReadAllLines(estado.archivo);
        // Otra generación significa que OXDA vació la tabla: hay que reenviarla completa.
        if (lineas.Length == 0 || lineas[0] != $"gen\t{generacion}") return estado;
        foreach (var linea in lineas.Skip(1))
        {
            var separador = linea.IndexOf('\t');
            if (separador <= 0) continue;
            estado.Hashes[Encoding.UTF8.GetString(Convert.FromBase64String(linea[(separador + 1)..]))] = linea[..separador];
        }
        return estado;
    }

    public void Guardar()
    {
        var temporal = archivo + ".tmp";
        using (var escritor = new StreamWriter(temporal, false, new UTF8Encoding(false)))
        {
            escritor.WriteLine($"gen\t{generacion}");
            foreach (var (llave, hash) in Hashes) escritor.WriteLine($"{hash}\t{Convert.ToBase64String(Encoding.UTF8.GetBytes(llave))}");
        }
        File.Move(temporal, archivo, overwrite: true);
    }
}

public static class Registro
{
    private static readonly object Candado = new();

    public static void Info(string mensaje) => Escribir("INFO", mensaje);

    public static void Error(string contexto, Exception error) => Escribir("ERROR", $"{contexto}: {error.Message}");

    private static void Escribir(string nivel, string mensaje)
    {
        var linea = $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {nivel} {mensaje}";
        lock (Candado)
        {
            Console.WriteLine(linea);
            try
            {
                var carpeta = Path.Combine(Configuracion.Carpeta, "registros");
                Directory.CreateDirectory(carpeta);
                File.AppendAllText(Path.Combine(carpeta, $"{DateTime.Now:yyyy-MM-dd}.log"), linea + Environment.NewLine);
                foreach (var viejo in Directory.GetFiles(carpeta, "*.log").Where(ruta => File.GetLastWriteTime(ruta) < DateTime.Now.AddDays(-14)))
                {
                    File.Delete(viejo);
                }
            }
            catch (IOException)
            {
                // Sin registro en disco se sigue mostrando en consola.
            }
        }
    }
}
