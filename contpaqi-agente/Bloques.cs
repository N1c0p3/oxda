using System.Buffers;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace OxdaContpaqi;

/// <summary>Un grupo de filas en JSON por columnas. Se comprime solo si cambió y hay que enviarlo.</summary>
public sealed record Bloque(string Id, int Filas, string Hash, byte[] Contenido)
{
    public byte[] Comprimir()
    {
        var destino = new byte[BrotliEncoder.GetMaxCompressedLength(Contenido.Length)];
        if (!BrotliEncoder.TryCompress(Contenido, destino, out var escritos, quality: 9, window: 22))
        {
            throw new InvalidOperationException($"No se pudo comprimir el bloque {Id}.");
        }
        return destino[..escritos];
    }
}

/// <summary>
/// Agrupa las filas por rangos de llave para que un cambio en CONTPAQi solo reenvíe su bloque.
/// No se pierde nada: nulos, ceros, vacíos, textos largos y binarios (en base64) viajan tal cual.
/// El lector está en lib/contpaqi/bloques.ts; un cambio de formato debe hacerse en ambos.
/// </summary>
public static class Bloques
{
    private const int LlavesPorBloque = 4_000;
    private const int MaxFilas = 8_000;
    // Aun con datos que no se comprimen (fotos), un bloque cabe en una petición a OXDA (4.5 MB).
    private const int MaxCaracteres = 3_000_000;

    private static readonly JsonWriterOptions Opciones = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static IEnumerable<Bloque> Agrupar(Tabla tabla, IEnumerable<object?[]> filas)
    {
        var nombres = tabla.Columnas.Select(columna => columna.Nombre).ToList();
        var posicionLlave = tabla.Llave.Count == 0 ? -1 : nombres.IndexOf(tabla.Llave[0]);
        if (tabla.Llave.Count == 0)
        {
            // Sin llave primaria SQL Server no garantiza el orden; se ordena por contenido para que el bloque sea estable.
            filas = filas.Select(fila => (Fila: fila, Texto: Encoding.UTF8.GetString(Serializar(nombres, [fila]))))
                .OrderBy(par => par.Texto, StringComparer.Ordinal).Select(par => par.Fila);
        }

        var pendientes = new List<object?[]>();
        long grupo = 0;
        var parte = 0;
        long caracteres = 0;
        foreach (var fila in filas)
        {
            var grupoFila = posicionLlave >= 0 && fila[posicionLlave] is byte or short or int or long
                ? (long)Math.Floor(Convert.ToInt64(fila[posicionLlave], CultureInfo.InvariantCulture) / (double)LlavesPorBloque)
                : 0;
            var peso = fila.Sum(Peso);
            var otroGrupo = grupoFila != grupo;
            if (pendientes.Count > 0 && (otroGrupo || pendientes.Count >= MaxFilas || caracteres + peso > MaxCaracteres))
            {
                yield return Crear(nombres, grupo, parte, pendientes);
                pendientes.Clear();
                caracteres = 0;
                parte++;
            }
            if (otroGrupo) parte = 0;
            grupo = grupoFila;
            pendientes.Add(fila);
            caracteres += peso;
        }
        if (pendientes.Count > 0) yield return Crear(nombres, grupo, parte, pendientes);
    }

    private static long Peso(object? valor) => valor switch
    {
        string texto => texto.Length,
        byte[] bytes => bytes.Length * 4L / 3,
        _ => 0,
    };

    private static Bloque Crear(List<string> nombres, long grupo, int parte, List<object?[]> filas)
    {
        var contenido = Serializar(nombres, filas);
        return new Bloque($"{grupo:D10}-{parte:D4}", filas.Count, Convert.ToHexString(SHA1.HashData(contenido)), contenido);
    }

    /// <summary>{"filas":n,"columnas":{"A":[...],"B":{"todas":valor}}}: una columna con un solo valor se escribe una vez.</summary>
    private static byte[] Serializar(List<string> nombres, List<object?[]> filas)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var escritor = new Utf8JsonWriter(buffer, Opciones))
        {
            escritor.WriteStartObject();
            escritor.WriteNumber("filas", filas.Count);
            escritor.WriteStartObject("columnas");
            for (var i = 0; i < nombres.Count; i++)
            {
                escritor.WritePropertyName(nombres[i]);
                var primero = filas[0][i];
                if (primero is not byte[] && filas.TrueForAll(fila => Equals(fila[i], primero)))
                {
                    escritor.WriteStartObject();
                    escritor.WritePropertyName("todas");
                    Escribir(escritor, primero);
                    escritor.WriteEndObject();
                    continue;
                }
                escritor.WriteStartArray();
                foreach (var fila in filas) Escribir(escritor, fila[i]);
                escritor.WriteEndArray();
            }
            escritor.WriteEndObject();
            escritor.WriteEndObject();
        }
        return buffer.WrittenSpan.ToArray();
    }

    private static void Escribir(Utf8JsonWriter escritor, object? valor)
    {
        const long maximoSeguro = 9_007_199_254_740_991;
        switch (valor)
        {
            case null: escritor.WriteNullValue(); break;
            case string texto: escritor.WriteStringValue(texto); break;
            case bool logico: escritor.WriteBooleanValue(logico); break;
            case byte or short or int: escritor.WriteNumberValue(Convert.ToInt32(valor, CultureInfo.InvariantCulture)); break;
            // JavaScript pierde dígitos en enteros y decimales muy largos: esos van como texto exacto.
            case long entero when Math.Abs((decimal)entero) > maximoSeguro: escritor.WriteStringValue(entero.ToString(CultureInfo.InvariantCulture)); break;
            case long entero: escritor.WriteNumberValue(entero); break;
            case decimal numero when !CabeEnDoble(numero): escritor.WriteStringValue(numero.ToString(CultureInfo.InvariantCulture)); break;
            case decimal numero: escritor.WriteNumberValue(numero); break;
            case double doble: escritor.WriteNumberValue(doble); break;
            case float simple: escritor.WriteNumberValue(simple); break;
            case byte[] bytes: escritor.WriteBase64StringValue(bytes); break;
            case DateTime fecha: escritor.WriteStringValue(fecha.ToString("yyyy-MM-dd'T'HH:mm:ss.FFFFFFF", CultureInfo.InvariantCulture)); break;
            case DateTimeOffset fecha: escritor.WriteStringValue(fecha.ToString("yyyy-MM-dd'T'HH:mm:ss.FFFFFFFzzz", CultureInfo.InvariantCulture)); break;
            case IFormattable formateable: escritor.WriteStringValue(formateable.ToString(null, CultureInfo.InvariantCulture)); break;
            default: escritor.WriteStringValue(valor.ToString()); break;
        }
    }

    private static bool CabeEnDoble(decimal numero) =>
        Math.Abs(numero) < 1_000_000_000_000_000m
        && decimal.Parse(((double)numero).ToString("R", CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture) == numero;
}
