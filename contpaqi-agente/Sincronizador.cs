using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace OxdaContpaqi;

public sealed class Sincronizador(IFuente fuente, Oxda oxda)
{
    // Vercel acepta hasta 4.5 MB por petición; el contenido viaja en base64.
    private const int MaxCaracteresPorLote = 3_000_000;
    private const int MaxCaracteresPorBloque = 4_200_000;
    private const int MaxBloquesPorLote = 200;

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
        var vistos = new HashSet<string>(StringComparer.Ordinal);
        var lote = new List<(Bloque Bloque, string Datos)>();
        int caracteresLote = 0, enviados = 0, filas = 0;

        void Enviar()
        {
            if (lote.Count == 0) return;
            oxda.Enviar(JsonSerializer.Serialize(new
            {
                accion = "bloques",
                @base = tabla.Base,
                tabla = tabla.Clave,
                generacion,
                bloques = lote.Select(item => new { id = item.Bloque.Id, filas = item.Bloque.Filas, datos = item.Datos }),
            }, Json));
            foreach (var (bloque, _) in lote) estado.Hashes[bloque.Id] = bloque.Hash;
            enviados += lote.Count;
            lote.Clear();
            caracteresLote = 0;
            estado.Guardar();
        }

        try
        {
            foreach (var bloque in Bloques.Agrupar(tabla, fuente.LeerFilas(tabla)))
            {
                vistos.Add(bloque.Id);
                filas += bloque.Filas;
                if (estado.Hashes.TryGetValue(bloque.Id, out var hash) && hash == bloque.Hash) continue;
                var datos = Convert.ToBase64String(bloque.Comprimir());
                if (datos.Length > MaxCaracteresPorBloque) throw new InvalidOperationException("Una fila es demasiado grande para enviarla a OXDA.");
                if (caracteresLote + datos.Length > MaxCaracteresPorLote || lote.Count >= MaxBloquesPorLote) Enviar();
                lote.Add((bloque, datos));
                caracteresLote += datos.Length;
            }
            Enviar();

            var borrados = estado.Hashes.Keys.Where(id => !vistos.Contains(id)).ToList();
            foreach (var grupo in borrados.Chunk(MaxBloquesPorLote))
            {
                oxda.Enviar(JsonSerializer.Serialize(new { accion = "borrar", @base = tabla.Base, tabla = tabla.Clave, generacion, bloques = grupo }, Json));
                foreach (var id in grupo) estado.Hashes.Remove(id);
            }

            estado.Guardar();
            if (enviados > 0 || borrados.Count > 0) Registro.Info($"{tabla.Base}.{tabla.Clave}: {filas} filas, {enviados} bloques enviados, {borrados.Count} borrados.");
            return new ResultadoTabla(tabla.Base, tabla.Clave, filas, enviados > 0 || borrados.Count > 0, null);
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

/// <summary>Los bloques que OXDA ya tiene de cada tabla, para mandar solo los que cambiaron.</summary>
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
        if (lineas.Length == 0 || lineas[0] != $"bloques\t{generacion}") return estado;
        foreach (var linea in lineas.Skip(1))
        {
            var separador = linea.IndexOf('\t');
            if (separador <= 0) continue;
            estado.Hashes[linea[(separador + 1)..]] = linea[..separador];
        }
        return estado;
    }

    public void Guardar()
    {
        var temporal = archivo + ".tmp";
        using (var escritor = new StreamWriter(temporal, false, new UTF8Encoding(false)))
        {
            escritor.WriteLine($"bloques\t{generacion}");
            foreach (var (id, hash) in Hashes) escritor.WriteLine($"{hash}\t{id}");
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
