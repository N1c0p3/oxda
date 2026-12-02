using System.Text.Json.Serialization;

namespace OxdaContpaqi;

public sealed record Columna(
    [property: JsonPropertyName("nombre")] string Nombre,
    [property: JsonPropertyName("tipo")] string Tipo);

public sealed class Tabla
{
    [JsonPropertyName("base")] public string Base { get; init; } = "";
    [JsonIgnore] public string Esquema { get; init; } = "dbo";
    [JsonIgnore] public string Nombre { get; init; } = "";
    [JsonPropertyName("producto")] public string Producto { get; set; } = "otro";
    [JsonPropertyName("filas")] public long Filas { get; init; }
    [JsonPropertyName("tamanoMb")] public double? TamanoMb { get; init; }
    [JsonPropertyName("columnas")] public List<Columna> Columnas { get; init; } = [];
    [JsonPropertyName("llave")] public List<string> Llave { get; init; } = [];

    /// <summary>Nombre con el que la tabla se identifica en OXDA.</summary>
    [JsonPropertyName("tabla")]
    public string Clave => Esquema.Equals("dbo", StringComparison.OrdinalIgnoreCase) ? Nombre : $"{Esquema}.{Nombre}";
}

public sealed class BaseDatos
{
    public string Nombre { get; init; } = "";
    public string Producto { get; set; } = "otro";
    public List<Tabla> Tablas { get; init; } = [];
}

public sealed record Fila(string Llave, string Hash, string Json);

public sealed record TablaPorSincronizar(
    [property: JsonPropertyName("base")] string Base,
    [property: JsonPropertyName("tabla")] string Tabla,
    [property: JsonPropertyName("generacion")] int Generacion);

public static class Productos
{
    // Tipos de columna que no se envían: binarios, versiones de fila y tipos espaciales.
    public static readonly HashSet<string> TiposOmitidos = new(StringComparer.OrdinalIgnoreCase)
    {
        "image", "varbinary", "binary", "timestamp", "rowversion", "geography", "geometry", "hierarchyid", "sql_variant",
    };

    private static readonly HashSet<string> BasesGenerales = new(StringComparer.OrdinalIgnoreCase)
    {
        "CompacWAdmin", "GeneralesSQL", "DB_Directory", "nomGenerales", "Checador",
    };

    /// <summary>Reconoce el producto de CONTPAQi por sus tablas y, si no basta, por el prefijo de la base.</summary>
    public static string Clasificar(string nombreBase, IEnumerable<string> tablas)
    {
        var nombres = new HashSet<string>(tablas, StringComparer.OrdinalIgnoreCase);
        if (nombres.Contains("admDocumentos")) return "comercial";
        if (nombres.Any(nombre => nombre.StartsWith("nom1", StringComparison.OrdinalIgnoreCase))) return "nominas";
        if (nombres.Contains("Polizas") && nombres.Contains("Cuentas")) return "contabilidad";
        if (BasesGenerales.Contains(nombreBase)) return "general";
        if (nombreBase.StartsWith("ad", StringComparison.OrdinalIgnoreCase)) return "comercial";
        if (nombreBase.StartsWith("ct", StringComparison.OrdinalIgnoreCase)) return "contabilidad";
        if (nombreBase.StartsWith("nm", StringComparison.OrdinalIgnoreCase)) return "nominas";
        return "otro";
    }
}
