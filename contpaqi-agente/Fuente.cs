using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Text.Json;
using Microsoft.Data.SqlClient;

namespace OxdaContpaqi;

public interface IFuente
{
    List<BaseDatos> Inventario(out List<string> sinAcceso);
    bool EsAdministrador();
    /// <summary>Valores de cada fila en el orden de tabla.Columnas; los nulos llegan como null.</summary>
    IEnumerable<object?[]> LeerFilas(Tabla tabla);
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
        SELECT s.name, t.name, c.name, ISNULL(TYPE_NAME(c.system_type_id), TYPE_NAME(c.user_type_id))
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

    public IEnumerable<object?[]> LeerFilas(Tabla tabla)
    {
        if (tabla.Columnas.Count == 0) yield break;
        var columnas = tabla.Columnas.Select(columna => Productos.TiposEspeciales.Contains(columna.Tipo)
            ? $"CONVERT(varbinary(max), {Citar(columna.Nombre)})"
            : Citar(columna.Nombre));
        var orden = tabla.Llave.Count == 0 ? "" : $" ORDER BY {string.Join(", ", tabla.Llave.Select(Citar))}";

        // READ UNCOMMITTED: la lectura nunca bloquea a quien está capturando en CONTPAQi.
        // Si toma un dato a medio guardar, la siguiente sincronización lo corrige.
        var consulta = $"SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SELECT {string.Join(", ", columnas)} FROM {Citar(tabla.Esquema)}.{Citar(tabla.Nombre)}{orden}";
        using var conexion = Abrir(tabla.Base);
        using var comando = new SqlCommand(consulta, conexion) { CommandTimeout = 900 };
        using var lector = comando.ExecuteReader();
        while (lector.Read()) yield return Valores(lector);
    }

    internal static object?[] Valores(IDataRecord registro)
    {
        var valores = new object?[registro.FieldCount];
        for (var i = 0; i < valores.Length; i++) valores[i] = registro.IsDBNull(i) ? null : Valor(registro, i);
        return valores;
    }

    // SQL Server admite 38 dígitos y .NET solo 28: los decimales que no caben se leen como texto exacto.
    private static object Valor(IDataRecord registro, int posicion)
    {
        if (registro is not SqlDataReader lector || lector.GetFieldType(posicion) != typeof(decimal)) return registro.GetValue(posicion);
        try
        {
            return lector.GetDecimal(posicion);
        }
        catch (OverflowException)
        {
            return lector.GetSqlDecimal(posicion).ToString();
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

    public IEnumerable<object?[]> LeerFilas(Tabla tabla)
    {
        var simulada = Cargar().Single(item => item.Base == tabla.Base && item.Tabla == tabla.Clave);
        var columnas = simulada.Columnas;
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
        using DbDataReader lector = datos.CreateDataReader();
        while (lector.Read()) yield return SqlFuente.Valores(lector);
    }
}
