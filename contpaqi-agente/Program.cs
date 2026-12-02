using System.Text.Json;

namespace OxdaContpaqi;

public static class Programa
{
    public const string Version = "1.0.0";

    public static int Main(string[] args)
    {
        var comando = args.FirstOrDefault()?.ToLowerInvariant() ?? "instalar";
        var simulacion = ValorDe(args, "--simulacion");
        try
        {
            return comando switch
            {
                "sincronizar" => Sincronizar(simulacion),
                "diagnostico" => Diagnostico(simulacion),
                "instalar" => Instalador.Ejecutar(),
                "desinstalar" => Instalador.Desinstalar(),
                _ => Ayuda(),
            };
        }
        catch (Exception error)
        {
            Registro.Error("Error", error);
            if (comando is "instalar" or "desinstalar") Instalador.Pausa();
            return 1;
        }
    }

    private static string? ValorDe(string[] args, string opcion)
    {
        var posicion = Array.IndexOf(args, opcion);
        return posicion >= 0 && posicion + 1 < args.Length ? args[posicion + 1] : null;
    }

    private static IFuente Fuente(Configuracion configuracion, string? simulacion) =>
        simulacion is null ? new SqlFuente(configuracion.CadenaConexion()) : new SimulacionFuente(simulacion);

    private static int Sincronizar(string? simulacion)
    {
        // La tarea programada corre cada 15 minutos; si la anterior sigue, esta no hace nada.
        using var candado = new Mutex(false, @"Global\OxdaContpaqiSincronizar");
        bool propio;
        try
        {
            propio = candado.WaitOne(0);
        }
        catch (AbandonedMutexException)
        {
            propio = true;
        }
        if (!propio)
        {
            Registro.Info("Ya hay una sincronización en curso.");
            return 0;
        }
        try
        {
            var configuracion = Configuracion.Cargar();
            using var oxda = new Oxda(configuracion.Url, configuracion.Token);
            new Sincronizador(Fuente(configuracion, simulacion), oxda).Ejecutar();
            return 0;
        }
        finally
        {
            candado.ReleaseMutex();
        }
    }

    /// <summary>Muestra lo que el programa ve en SQL Server, sin enviar nada a OXDA.</summary>
    internal static int Diagnostico(string? simulacion)
    {
        var configuracion = Configuracion.Cargar();
        var fuente = Fuente(configuracion, simulacion);
        Console.WriteLine($"Servidor: {configuracion.Servidor}  Usuario: {(configuracion.Usuario.Length > 0 ? configuracion.Usuario : "Windows")}");
        Console.WriteLine($"Permisos de administrador: {(fuente.EsAdministrador() ? "sí (conviene usar el usuario de solo lectura)" : "no")}");
        var bases = fuente.Inventario(out var sinAcceso);
        foreach (var baseDatos in bases)
        {
            var filas = baseDatos.Tablas.Sum(tabla => tabla.Filas);
            Console.WriteLine($"{baseDatos.Nombre,-40} {baseDatos.Producto,-13} {baseDatos.Tablas.Count,5} tablas {filas,12:N0} filas");
        }
        foreach (var nombre in sinAcceso) Console.WriteLine($"{nombre,-40} sin permiso de lectura");
        var resumen = Path.Combine(Configuracion.Carpeta, "diagnostico.json");
        File.WriteAllText(resumen, JsonSerializer.Serialize(new { bases, sinAcceso }, new JsonSerializerOptions { WriteIndented = true }));
        Console.WriteLine($"\nDetalle guardado en {resumen}");
        return 0;
    }

    private static int Ayuda()
    {
        Console.WriteLine("""
            OXDA CONTPAQi: copia de solo lectura de CONTPAQi hacia OXDA.

              OxdaContpaqi.exe              instala o reconfigura (doble clic)
              OxdaContpaqi.exe sincronizar  envía los cambios (lo usa la tarea programada)
              OxdaContpaqi.exe diagnostico  muestra lo que ve en SQL Server, sin enviar nada
              OxdaContpaqi.exe desinstalar  quita la tarea programada
            """);
        return 0;
    }
}
