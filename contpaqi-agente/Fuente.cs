using System.Buffers;
using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.Data.SqlClient;

namespace OxdaContpaqi;

public interface IFuente
{
    List<BaseDatos> Inventario(out List<string> sinAcceso);
    bool EsAdministrador();
    IEnumerable<Fila> LeerFilas(Tabla tabla);
}

/// <summary>Convierte filas a JSON estable: mismo contenido, mismo texto y mismo hash.</summary>
public static class Serializador
{
    public const int MaxCaracteresPorValor = 20_000;

    private static readonly JsonWriterOptions Opciones = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public static Fila Serializar(IDataRecord registro, IReadOnlyList<string> nombres, IReadOnlyList<int> posicionesLlave)
    {
        // Cada columna se lee una sola vez, en orden.
        var valores = new object?[nombres.Count];
        for (var i = 0; i < nombres.Count; i++) valores[i] = registro.IsDBNull(i) ? null : registro.GetValue(i);

        var buffer = new ArrayBufferWriter<byte>();
        using (var escritor = new Utf8JsonWriter(buffer, Opciones))
        {
            escritor.WriteStartObject();
            for (var i = 0; i < nombres.Count; i++)
            {
                if (valores[i] is { } valor) EscribirValor(escritor, nombres[i], valor);
            }
            escritor.WriteEndObject();
        }
        var bytes = buffer.WrittenSpan;
        var hash = Convert.ToHexString(SHA1.HashData(bytes));
        var json = Encoding.UTF8.GetString(bytes);

        // Sin llave primaria, la fila completa es su propia identidad.
        var llave = posicionesLlave.Count == 0
            ? hash
            : string.Join("|", posicionesLlave.Select(posicion => Texto(valores[posicion])));
        return new Fila(llave, hash, json);
    }

    private static void EscribirValor(Utf8JsonWriter escritor, string nombre, object valor)
    {
        switch (valor)
        {
            case string texto:
                texto = texto.TrimEnd();
                if (texto.Length == 0 || texto.Length > MaxCaracteresPorValor) return;
                escritor.WriteString(nombre, texto);
                return;
            case bool logico:
                escritor.WriteBoolean(nombre, logico);
                return;
            case byte or short or int or long:
                escritor.WriteNumber(nombre, Convert.ToInt64(valor, CultureInfo.InvariantCulture));
                return;
            case decimal numero:
                escritor.WriteNumber(nombre, numero);
                return;
            case double doble:
                if (double.IsFinite(doble)) escritor.WriteNumber(nombre, doble);
                return;
            case float simple:
                if (float.IsFinite(simple)) escritor.WriteNumber(nombre, simple);
                return;
            case byte[]:
                return;
            default:
                escritor.WriteString(nombre, Texto(valor));
                return;
        }
    }

    public static string Texto(object? valor) => valor switch
    {
        null => "",
        DateTime fecha => fecha.ToString("yyyy-MM-dd'T'HH:mm:ss.FFF", CultureInfo.InvariantCulture),
        DateTimeOffset fecha => fecha.ToString("yyyy-MM-dd'T'HH:mm:ss.FFFzzz", CultureInfo.InvariantCulture),
        IFormattable formateable => formateable.ToString(null, CultureInfo.InvariantCulture),
        _ => valor.ToString()?.TrimEnd() ?? "",
    };
}

public sealed class SqlFuente(string cadenaConexion) : IFuente
{
    private const string ConsultaBases = """
        SELECT name FROM sys.databases
        WHERE database_id > 4 AND state = 0
        ORDER BY name
        """;

    private const string ConsultaTablas = """
        SELECT s.name, t.name,
            ISNULL((SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)), 0),
            (SELECT SUM(a.total_pages) * 8 / 1024.0 FROM sys.partitions p
                JOIN sys.allocation_units a ON a.container_id = p.partition_id
                WHERE p.object_id = t.object_id)
        FROM sys.tables t
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE t.is_ms_shipped = 0
        """;

    private const string ConsultaColumnas = """
        SELECT s.name, t.name, c.name, TYPE_NAME(c.system_type_id)
        FROM sys.columns c
        JOIN sys.tables t ON t.object_id = c.object_id
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE t.is_ms_shipped = 0
        ORDER BY s.name, t.name, c.column_id
        """;

    private const string ConsultaLlaves = """
        SELECT s.name, t.name, c.name
        FROM sys.indexes i
        JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
        JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        JOIN sys.tables t ON t.object_id = i.object_id
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE i.is_primary_key = 1
        ORDER BY s.name, t.name, ic.key_ordinal
        """;

    private SqlConnection Abrir(string? baseDatos = null)
    {
        var builder = new SqlConnectionStringBuilder(cadenaConexion);
        if (baseDatos is not null) builder.InitialCatalog = baseDatos;
        var conexion = new SqlConnection(builder.ConnectionString);
        conexion.Open();
        return conexion;
    }

    public bool EsAdministrador()
    {
        using var conexion = Abrir();
        using var comando = new SqlCommand("SELECT IS_SRVROLEMEMBER('sysadmin')", conexion);
        return Convert.ToInt32(comando.ExecuteScalar() ?? 0) == 1;
    }

    public List<BaseDatos> Inventario(out List<string> sinAcceso)
    {
        var nombres = new List<string>();
        using (var conexion = Abrir())
        using (var comando = new SqlCommand(ConsultaBases, conexion))
        using (var lector = comando.ExecuteReader())
        {
            while (lector.Read()) nombres.Add(lector.GetString(0));
        }

        var bases = new List<BaseDatos>();
        sinAcceso = [];
        foreach (var nombre in nombres)
        {
            try
            {
                bases.Add(LeerBase(nombre));
            }
            catch (SqlException error) when (error.Number is 916 or 4060 or 18456)
            {
                sinAcceso.Add(nombre);
            }
        }
        return bases;
    }

    private BaseDatos LeerBase(string nombre)
    {
        using var conexion = Abrir(nombre);
        var tablas = new Dictionary<(string, string), (long Filas, double? Mb)>();
        using (var comando = new SqlCommand(ConsultaTablas, conexion))
        using (var lector = comando.ExecuteReader())
        {
            while (lector.Read())
            {
                tablas[(lector.GetString(0), lector.GetString(1))] = (
                    Convert.ToInt64(lector.GetValue(2), CultureInfo.InvariantCulture),
                    lector.IsDBNull(3) ? null : Convert.ToDouble(lector.GetValue(3), CultureInfo.InvariantCulture));
            }
        }

        var columnas = new Dictionary<(string, string), List<Columna>>();
        using (var comando = new SqlCommand(ConsultaColumnas, conexion))
        using (var lector = comando.ExecuteReader())
        {
            while (lector.Read())
            {
                var clave = (lector.GetString(0), lector.GetString(1));
                if (!columnas.TryGetValue(clave, out var lista)) columnas[clave] = lista = [];
                lista.Add(new Columna(lector.GetString(2), lector.IsDBNull(3) ? "desconocido" : lector.GetString(3)));
            }
        }

        var llaves = new Dictionary<(string, string), List<string>>();
        using (var comando = new SqlCommand(ConsultaLlaves, conexion))
        using (var lector = comando.ExecuteReader())
        {
            while (lector.Read())
            {
                var clave = (lector.GetString(0), lector.GetString(1));
                if (!llaves.TryGetValue(clave, out var lista)) llaves[clave] = lista = [];
                lista.Add(lector.GetString(2));
            }
        }

        var resultado = new BaseDatos
        {
            Nombre = nombre,
            Tablas = tablas.Select(par => new Tabla
            {
                Base = nombre,
                Esquema = par.Key.Item1,
                Nombre = par.Key.Item2,
                Filas = par.Value.Filas,
                TamanoMb = par.Value.Mb is null ? null : Math.Round(par.Value.Mb.Value, 2),
                Columnas = columnas.GetValueOrDefault(par.Key) ?? [],
                Llave = llaves.GetValueOrDefault(par.Key) ?? [],
            }).OrderBy(tabla => tabla.Clave, StringComparer.OrdinalIgnoreCase).ToList(),
        };
        resultado.Producto = Productos.Clasificar(nombre, resultado.Tablas.Select(tabla => tabla.Nombre));
        foreach (var tabla in resultado.Tablas) tabla.Producto = resultado.Producto;
        return resultado;
    }

    public IEnumerable<Fila> LeerFilas(Tabla tabla)
    {
        var columnas = tabla.Columnas.Where(columna => !Productos.TiposOmitidos.Contains(columna.Tipo)).Select(columna => columna.Nombre).ToList();
        if (columnas.Count == 0) yield break;
        var posicionesLlave = tabla.Llave.Select(llave => columnas.IndexOf(llave)).ToList();
        if (posicionesLlave.Any(posicion => posicion < 0)) posicionesLlave = [];

        // READ UNCOMMITTED: la lectura nunca bloquea a quien está capturando en CONTPAQi.
        // Si toma un dato a medio guardar, la siguiente sincronización lo corrige.
        var consulta = $"SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SELECT {string.Join(", ", columnas.Select(Citar))} FROM {Citar(tabla.Esquema)}.{Citar(tabla.Nombre)}";
        using var conexion = Abrir(tabla.Base);
        using var comando = new SqlCommand(consulta, conexion) { CommandTimeout = 900 };
        using var lector = comando.ExecuteReader();
        while (lector.Read())
        {
            yield return Serializador.Serializar(lector, columnas, posicionesLlave);
        }
    }

    public static string Citar(string nombre) => $"[{nombre.Replace("]", "]]")}]";
}

/// <summary>Fuente de pruebas: lee bases y filas desde un JSON en lugar de SQL Server.</summary>
public sealed class SimulacionFuente(string archivo) : IFuente
{
    private sealed record TablaSimulada(string Base, string Tabla, List<string> Llave, List<Columna> Columnas, List<Dictionary<string, JsonElement>> Filas);

    private List<TablaSimulada> Cargar()
    {
        using var documento = JsonDocument.Parse(File.ReadAllText(archivo));
        var resultado = new List<TablaSimulada>();
        foreach (var tabla in documento.RootElement.GetProperty("tablas").EnumerateArray())
        {
            resultado.Add(new TablaSimulada(
                tabla.GetProperty("base").GetString()!,
                tabla.GetProperty("tabla").GetString()!,
                tabla.GetProperty("llave").EnumerateArray().Select(valor => valor.GetString()!).ToList(),
                tabla.GetProperty("columnas").EnumerateArray().Select(valor => new Columna(valor.GetProperty("nombre").GetString()!, valor.GetProperty("tipo").GetString()!)).ToList(),
                tabla.GetProperty("filas").EnumerateArray().Select(fila => fila.EnumerateObject().ToDictionary(propiedad => propiedad.Name, propiedad => propiedad.Value.Clone())).ToList()));
        }
        return resultado;
    }

    public bool EsAdministrador() => false;

    public List<BaseDatos> Inventario(out List<string> sinAcceso)
    {
        sinAcceso = ["adEmpresaSinPermiso"];
        return Cargar().GroupBy(tabla => tabla.Base).Select(grupo =>
        {
            var tablas = grupo.Select(tabla => new Tabla
            {
                Base = tabla.Base,
                Nombre = tabla.Tabla,
                Filas = tabla.Filas.Count,
                TamanoMb = 0.01,
                Columnas = tabla.Columnas,
                Llave = tabla.Llave,
            }).ToList();
            var producto = Productos.Clasificar(grupo.Key, tablas.Select(tabla => tabla.Nombre));
            foreach (var tabla in tablas) tabla.Producto = producto;
            return new BaseDatos { Nombre = grupo.Key, Producto = producto, Tablas = tablas };
        }).ToList();
    }

    public IEnumerable<Fila> LeerFilas(Tabla tabla)
    {
        var simulada = Cargar().Single(item => item.Base == tabla.Base && item.Tabla == tabla.Clave);
        var columnas = simulada.Columnas.Where(columna => !Productos.TiposOmitidos.Contains(columna.Tipo)).ToList();
        var datos = new DataTable();
        foreach (var columna in columnas)
        {
            datos.Columns.Add(columna.Nombre, columna.Tipo switch
            {
                "int" => typeof(int),
                "float" => typeof(double),
                "decimal" => typeof(decimal),
                "datetime" => typeof(DateTime),
                "bit" => typeof(bool),
                _ => typeof(string),
            });
        }
        foreach (var fila in simulada.Filas)
        {
            var registro = datos.NewRow();
            foreach (var columna in columnas)
            {
                if (!fila.TryGetValue(columna.Nombre, out var valor) || valor.ValueKind == JsonValueKind.Null) continue;
                registro[columna.Nombre] = columna.Tipo switch
                {
                    "int" => valor.GetInt32(),
                    "float" => valor.GetDouble(),
                    "decimal" => valor.GetDecimal(),
                    "datetime" => DateTime.Parse(valor.GetString()!, CultureInfo.InvariantCulture),
                    "bit" => valor.GetBoolean(),
                    _ => (object)valor.GetString()!,
                };
            }
            datos.Rows.Add(registro);
        }
        var nombres = columnas.Select(columna => columna.Nombre).ToList();
        var posiciones = simulada.Llave.Select(llave => nombres.IndexOf(llave)).ToList();
        using DbDataReader lector = datos.CreateDataReader();
        while (lector.Read()) yield return Serializador.Serializar(lector, nombres, posiciones);
    }
}
