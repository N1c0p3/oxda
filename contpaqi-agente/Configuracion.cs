using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;

namespace OxdaContpaqi;

public sealed class Configuracion
{
    public string Servidor { get; set; } = "";
    public string Usuario { get; set; } = "";
    public string Password { get; set; } = "";
    public string Url { get; set; } = "https://www.oxda.space";
    public string Token { get; set; } = "";

    public static string Carpeta =>
        Environment.GetEnvironmentVariable("OXDA_CONTPAQI_DIR")
        ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "OXDA", "Contpaqi");

    private static string Archivo => Path.Combine(Carpeta, "config.json");

    public static Configuracion Cargar()
    {
        if (!File.Exists(Archivo)) throw new InvalidOperationException($"No hay configuración en {Archivo}. Ejecuta primero el instalador.");
        var guardada = JsonSerializer.Deserialize<Configuracion>(File.ReadAllText(Archivo))
            ?? throw new InvalidOperationException("La configuración está dañada. Vuelve a ejecutar el instalador.");
        guardada.Password = Descifrar(guardada.Password);
        guardada.Token = Descifrar(guardada.Token);
        return guardada;
    }

    public void Guardar()
    {
        Directory.CreateDirectory(Carpeta);
        var copia = new Configuracion { Servidor = Servidor, Usuario = Usuario, Url = Url, Password = Cifrar(Password), Token = Cifrar(Token) };
        File.WriteAllText(Archivo, JsonSerializer.Serialize(copia, new JsonSerializerOptions { WriteIndented = true }));
    }

    public string CadenaConexion()
    {
        var builder = new SqlConnectionStringBuilder
        {
            DataSource = Servidor,
            ApplicationName = "OXDA CONTPAQi (solo lectura)",
            ConnectTimeout = 20,
            // La instancia de CONTPAQi usa un certificado propio; la conexión no sale del equipo.
            Encrypt = SqlConnectionEncryptOption.Optional,
            TrustServerCertificate = true,
        };
        if (string.IsNullOrEmpty(Usuario))
        {
            builder.IntegratedSecurity = true;
        }
        else
        {
            builder.UserID = Usuario;
            builder.Password = Password;
        }
        return builder.ConnectionString;
    }

    // En Windows se cifra con DPAPI del equipo: el archivo copiado a otra computadora no sirve.
    private static string Cifrar(string texto)
    {
        if (string.IsNullOrEmpty(texto)) return "";
        if (!OperatingSystem.IsWindows()) return "plano:" + texto;
        var cifrado = ProtectedData.Protect(Encoding.UTF8.GetBytes(texto), null, DataProtectionScope.LocalMachine);
        return "dpapi:" + Convert.ToBase64String(cifrado);
    }

    private static string Descifrar(string texto)
    {
        if (texto.StartsWith("plano:", StringComparison.Ordinal)) return texto["plano:".Length..];
        if (!texto.StartsWith("dpapi:", StringComparison.Ordinal) || !OperatingSystem.IsWindows()) return texto;
        var bytes = ProtectedData.Unprotect(Convert.FromBase64String(texto["dpapi:".Length..]), null, DataProtectionScope.LocalMachine);
        return Encoding.UTF8.GetString(bytes);
    }
}
