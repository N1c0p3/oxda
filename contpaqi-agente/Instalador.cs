using System.Diagnostics;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.Win32;

namespace OxdaContpaqi;

public static class Instalador
{
    private const string UsuarioLectura = "oxda_lectura";
    private const string NombreTarea = @"OXDA\Sincronizar CONTPAQi";

    public static int Ejecutar()
    {
        if (!OperatingSystem.IsWindows())
        {
            Console.WriteLine("El instalador solo funciona en Windows.");
            return 1;
        }
        return EjecutarEnWindows();
    }

    [SupportedOSPlatform("windows")]
    private static int EjecutarEnWindows()
    {
        Console.Title = "OXDA · Conexión con CONTPAQi";
        Console.WriteLine("OXDA · Conexión con CONTPAQi\n");
        Console.WriteLine("Este programa copia los datos de CONTPAQi hacia OXDA cada 15 minutos.");
        Console.WriteLine("Solo lee: no puede modificar nada en CONTPAQi.\n");

        // 1. Instancia de SQL Server
        var instancias = InstanciasSql();
        var sugerida = instancias.FirstOrDefault(nombre => nombre.Contains("COMPAC", StringComparison.OrdinalIgnoreCase)) ?? instancias.FirstOrDefault();
        if (instancias.Count > 0) Console.WriteLine($"Instancias de SQL Server en este equipo: {string.Join(", ", instancias)}");
        else Console.WriteLine("No encontré SQL Server en este equipo. Este programa debe abrirse en la computadora\ndonde están guardados los datos de CONTPAQi (la principal, no una terminal).\n");

        // 2. Entrada de administrador: solo para crear el usuario de lectura, no se guarda.
        var (servidor, conexionAdmin) = ConectarAdministrador(sugerida, Preguntar, LeerOculto);
        if (conexionAdmin is null)
        {
            Console.WriteLine("\nNo se instaló nada. Cuando tengas la contraseña, vuelve a abrir este programa.");
            Pausa();
            return 1;
        }

        var passwordLectura = PasswordSegura();
        CrearUsuarioLectura(conexionAdmin, passwordLectura);

        var configuracion = new Configuracion { Servidor = servidor, Usuario = UsuarioLectura, Password = passwordLectura };
        var fuente = new SqlFuente(configuracion.CadenaConexion());
        var bases = fuente.Inventario(out var sinAcceso);
        Console.WriteLine($"\nEl usuario de lectura ve {bases.Count} bases de datos:");
        foreach (var baseDatos in bases) Console.WriteLine($"  {baseDatos.Nombre} ({baseDatos.Producto}, {baseDatos.Tablas.Count} tablas)");
        foreach (var nombre in sinAcceso) Console.WriteLine($"  {nombre}: sin permiso");

        // 3. Conexión con OXDA
        configuracion.Url = Preguntar("\nDirección de OXDA", configuracion.Url);
        var sinConexion = false;
        while (true)
        {
            configuracion.Token = LeerOculto("Token de conexión (CONTPAQI_SYNC_TOKEN): ").Trim();
            Console.WriteLine("Comprobando la conexión con OXDA…");
            try
            {
                using var oxda = new Oxda(configuracion.Url, configuracion.Token);
                oxda.Enviar(JsonSerializer.Serialize(new { accion = "latido", equipo = Environment.MachineName, version = Programa.Version, administrador = false }));
                Console.WriteLine("Conexión con OXDA correcta.");
                break;
            }
            catch (OxdaError error) when (error.Estatus == 401)
            {
                Console.WriteLine("OXDA rechazó el token. Revísalo e inténtalo otra vez.");
            }
            catch (Exception error) when (error is OxdaError or HttpRequestException or TaskCanceledException)
            {
                // OXDA puede estar sin base de datos; el token no se pudo comprobar.
                Console.WriteLine($"OXDA no responde ahora ({error.Message}).");
                if (Preguntar("¿Instalar de todos modos? Los datos se enviarán solos cuando OXDA vuelva (s/n)", "s").StartsWith("s", StringComparison.OrdinalIgnoreCase))
                {
                    sinConexion = true;
                    break;
                }
            }
        }

        // 4. Archivos y tarea programada
        configuracion.Guardar();
        var destino = Path.Combine(Configuracion.Carpeta, "OxdaContpaqi.exe");
        var origen = Environment.ProcessPath!;
        if (!string.Equals(Path.GetFullPath(origen), Path.GetFullPath(destino), StringComparison.OrdinalIgnoreCase))
        {
            File.Copy(origen, destino, overwrite: true);
        }
        Schtasks("/Create", "/F", "/TN", NombreTarea, "/SC", "MINUTE", "/MO", "15", "/RU", "SYSTEM", "/RL", "HIGHEST", "/TR", $"{destino} sincronizar");
        Console.WriteLine($"\nTarea programada creada: se sincroniza cada 15 minutos mientras el equipo esté encendido.");

        // 5. Primera sincronización a la vista
        if (sinConexion)
        {
            Console.WriteLine("\nOXDA no responde, así que por ahora solo reviso lo que hay en SQL Server:\n");
            Programa.Diagnostico(null);
            Console.WriteLine($"\nQuedó instalado. Cada 15 minutos intentará enviar los datos; el avance queda en {Path.Combine(Configuracion.Carpeta, "registros")}.");
        }
        else
        {
            Console.WriteLine("\nPrimera sincronización (la primera vez puede tardar varios minutos):\n");
            using (var oxda = new Oxda(configuracion.Url, configuracion.Token))
            {
                new Sincronizador(fuente, oxda).Ejecutar();
            }
            Console.WriteLine("\nListo. Ya puedes revisar el avance en OXDA, en Administración → CONTPAQi.");
        }
        Pausa();
        return 0;
    }

    public static int Desinstalar()
    {
        if (!OperatingSystem.IsWindows()) return 1;
        Schtasks("/Delete", "/F", "/TN", NombreTarea);
        Console.WriteLine("Tarea programada eliminada. El usuario oxda_lectura sigue en SQL Server; puedes borrarlo desde SQL Server.");
        Pausa();
        return 0;
    }

    public static void Pausa()
    {
        if (Console.IsInputRedirected) return;
        Console.WriteLine("\nPresiona Enter para cerrar.");
        Console.ReadLine();
    }

    [SupportedOSPlatform("windows")]
    private static List<string> InstanciasSql()
    {
        var instancias = new List<string>();
        foreach (var vista in new[] { RegistryView.Registry64, RegistryView.Registry32 })
        {
            using var raiz = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, vista);
            using var clave = raiz.OpenSubKey(@"SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL");
            if (clave is null) continue;
            foreach (var nombre in clave.GetValueNames())
            {
                var servidor = nombre.Equals("MSSQLSERVER", StringComparison.OrdinalIgnoreCase) ? "." : $@".\{nombre}";
                if (!instancias.Contains(servidor, StringComparer.OrdinalIgnoreCase)) instancias.Add(servidor);
            }
        }
        return instancias;
    }

    /// <summary>
    /// Entra primero con la sesión de Windows, que no pide contraseña. Si esa sesión no es
    /// administradora de SQL Server, pide un usuario (normalmente sa) y deja reintentar.
    /// </summary>
    internal static (string Servidor, string? Conexion) ConectarAdministrador(string? sugerida, Func<string, string?, string> preguntar, Func<string, string> leerOculto)
    {
        while (true)
        {
            var servidor = preguntar("Servidor de SQL Server", sugerida);
            if (servidor.Length == 0) continue;
            Console.WriteLine("\nProbando con tu sesión de Windows, sin contraseña…");
            var intento = ProbarAdministrador(CadenaAdmin(servidor, null, null));
            if (intento == Acceso.Administrador)
            {
                Console.WriteLine("Listo: entré con tu sesión de Windows. No hace falta la contraseña de SQL Server.");
                return (servidor, CadenaAdmin(servidor, null, null));
            }
            if (intento == Acceso.SinServidor)
            {
                Console.WriteLine($"No encontré SQL Server en {servidor}, o está apagado. Revisa el nombre e inténtalo otra vez.\n");
                continue;
            }

            Console.WriteLine("Tu sesión de Windows no es administradora de SQL Server, así que hace falta su contraseña.");
            Console.WriteLine("La tiene quien instaló CONTPAQi: tu distribuidor o la persona de sistemas.");
            Console.WriteLine("Si no la tienes, escribe SALIR; no se cambia nada.\n");
            while (true)
            {
                var usuario = preguntar("Usuario administrador de SQL Server", "sa");
                if (usuario.Equals("salir", StringComparison.OrdinalIgnoreCase)) return (servidor, null);
                var password = leerOculto($"Contraseña de {usuario} (no se ve al escribir): ");
                if (password.Trim().Equals("salir", StringComparison.OrdinalIgnoreCase)) return (servidor, null);
                var cadena = CadenaAdmin(servidor, usuario, password);
                switch (ProbarAdministrador(cadena))
                {
                    case Acceso.Administrador:
                        Console.WriteLine("Contraseña correcta.");
                        return (servidor, cadena);
                    case Acceso.SinPermiso:
                        Console.WriteLine($"El usuario {usuario} entra, pero no es administrador. Prueba con otro o escribe SALIR.\n");
                        break;
                    case Acceso.Rechazado:
                        Console.WriteLine("SQL Server no aceptó ese usuario o contraseña. Inténtalo otra vez o escribe SALIR.\n");
                        break;
                    default:
                        Console.WriteLine("SQL Server dejó de responder. Inténtalo otra vez o escribe SALIR.\n");
                        break;
                }
            }
        }
    }

    internal enum Acceso { Administrador, SinPermiso, Rechazado, SinServidor }

    private static string CadenaAdmin(string servidor, string? usuario, string? password)
    {
        var cadena = new SqlConnectionStringBuilder
        {
            DataSource = servidor,
            ConnectTimeout = 20,
            Encrypt = SqlConnectionEncryptOption.Optional,
            TrustServerCertificate = true,
            ApplicationName = "OXDA CONTPAQi (instalador)",
        };
        if (usuario is null) cadena.IntegratedSecurity = true;
        else
        {
            cadena.UserID = usuario;
            cadena.Password = password;
        }
        return cadena.ConnectionString;
    }

    private static Acceso ProbarAdministrador(string cadena)
    {
        try
        {
            return new SqlFuente(cadena).EsAdministrador() ? Acceso.Administrador : Acceso.SinPermiso;
        }
        catch (SqlException error)
        {
            // Clase 20 o mayor sin número de SQL Server: no hubo conexión con el servidor.
            // 18456, 18452, 18470, 18486 a 18488: el servidor respondió y rechazó la entrada.
            return error.Number is 18456 or 18452 or 18470 or (>= 18486 and <= 18488) or 4060 or 4062 or 4064 ? Acceso.Rechazado
                : error.Class >= 20 && !EsAutenticacionWindows(error) ? Acceso.SinServidor
                : Acceso.Rechazado;
        }
    }

    // La sesión de Windows puede fallar antes de llegar a SQL Server (SSPI o Kerberos): no significa que falte el servidor.
    private static bool EsAutenticacionWindows(SqlException error) =>
        error.ToString().Contains("SSPI", StringComparison.OrdinalIgnoreCase) || error.ToString().Contains("Kerberos", StringComparison.OrdinalIgnoreCase)
        || error.ToString().Contains("GSS", StringComparison.OrdinalIgnoreCase);

    private static void CrearUsuarioLectura(string conexionAdmin, string password)
    {
        using var conexion = new SqlConnection(conexionAdmin);
        conexion.Open();
        var literal = password.Replace("'", "''");
        Ejecutar(conexion, $"""
            IF SUSER_ID(N'{UsuarioLectura}') IS NULL
                CREATE LOGIN [{UsuarioLectura}] WITH PASSWORD = N'{literal}', DEFAULT_DATABASE = [master];
            ELSE
                ALTER LOGIN [{UsuarioLectura}] WITH PASSWORD = N'{literal}';
            ALTER LOGIN [{UsuarioLectura}] ENABLE;
            """);

        var bases = new List<string>();
        using (var comando = new SqlCommand("SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0 AND is_read_only = 0", conexion))
        using (var lector = comando.ExecuteReader())
        {
            while (lector.Read()) bases.Add(lector.GetString(0));
        }

        // db_datareader solo permite SELECT: el usuario no puede escribir ni borrar.
        foreach (var nombre in bases)
        {
            try
            {
                Ejecutar(conexion, $"""
                    USE {SqlFuente.Citar(nombre)};
                    IF USER_ID(N'{UsuarioLectura}') IS NULL CREATE USER [{UsuarioLectura}] FOR LOGIN [{UsuarioLectura}];
                    EXEC sp_addrolemember N'db_datareader', N'{UsuarioLectura}';
                    """);
            }
            catch (SqlException error)
            {
                Console.WriteLine($"  Aviso: no se pudo dar lectura en {nombre}: {error.Message}");
            }
        }
        Ejecutar(conexion, "USE [master];");
        Console.WriteLine($"Usuario de solo lectura {UsuarioLectura} listo en {bases.Count} bases.");
    }

    private static void Ejecutar(SqlConnection conexion, string sql)
    {
        using var comando = new SqlCommand(sql, conexion);
        comando.ExecuteNonQuery();
    }

    private static void Schtasks(params string[] argumentos)
    {
        var inicio = new ProcessStartInfo("schtasks.exe") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };
        foreach (var argumento in argumentos) inicio.ArgumentList.Add(argumento);
        using var proceso = Process.Start(inicio)!;
        var error = proceso.StandardError.ReadToEnd();
        proceso.WaitForExit();
        if (proceso.ExitCode != 0) throw new InvalidOperationException($"No se pudo configurar la tarea programada: {error.Trim()}");
    }

    // Cumple la política de contraseñas de Windows: mayúsculas, minúsculas, números y símbolos.
    private static string PasswordSegura()
    {
        const string letras = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
        var texto = new StringBuilder("Ox9!");
        foreach (var byteAleatorio in RandomNumberGenerator.GetBytes(24)) texto.Append(letras[byteAleatorio % letras.Length]);
        return texto.ToString();
    }

    private static string Preguntar(string pregunta, string? sugerencia)
    {
        Console.Write(sugerencia is null ? $"{pregunta}: " : $"{pregunta} [{sugerencia}]: ");
        var respuesta = Console.ReadLine()?.Trim();
        return string.IsNullOrEmpty(respuesta) ? sugerencia ?? "" : respuesta;
    }

    private static string LeerOculto(string pregunta)
    {
        Console.Write(pregunta);
        var texto = new StringBuilder();
        while (true)
        {
            var tecla = Console.ReadKey(intercept: true);
            if (tecla.Key == ConsoleKey.Enter) break;
            if (tecla.Key == ConsoleKey.Backspace)
            {
                if (texto.Length > 0) texto.Length--;
                continue;
            }
            if (!char.IsControl(tecla.KeyChar)) texto.Append(tecla.KeyChar);
        }
        Console.WriteLine();
        return texto.ToString();
    }
}
