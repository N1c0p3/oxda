using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OxdaContpaqi;

/// <summary>Cliente del endpoint /api/contpaqi/agente. Solo hace conexiones de salida.</summary>
public sealed class Oxda : IDisposable
{
    private readonly HttpClient cliente;

    public Oxda(string url, string token)
    {
        cliente = new HttpClient { BaseAddress = new Uri(url.TrimEnd('/') + "/"), Timeout = TimeSpan.FromMinutes(3) };
        cliente.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        cliente.DefaultRequestHeaders.UserAgent.ParseAdd($"OxdaContpaqi/{Programa.Version}");
    }

    public JsonNode? Enviar(string json)
    {
        for (var intento = 1; ; intento++)
        {
            try
            {
                using var contenido = new StringContent(json, Encoding.UTF8, "application/json");
                using var respuesta = cliente.PostAsync("api/contpaqi/agente", contenido).GetAwaiter().GetResult();
                var texto = respuesta.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                if (respuesta.IsSuccessStatusCode) return JsonNode.Parse(texto);

                var reintentable = respuesta.StatusCode is HttpStatusCode.TooManyRequests or >= HttpStatusCode.InternalServerError;
                if (!reintentable || intento == 4) throw new OxdaError((int)respuesta.StatusCode, MensajeDe(texto));
            }
            catch (HttpRequestException) when (intento < 4) { }
            catch (TaskCanceledException) when (intento < 4) { }
            Thread.Sleep(TimeSpan.FromSeconds(5 * intento));
        }
    }

    private static string MensajeDe(string texto)
    {
        try
        {
            return JsonNode.Parse(texto)?["error"]?.GetValue<string>() ?? texto;
        }
        catch (JsonException)
        {
            return texto.Length > 200 ? texto[..200] : texto;
        }
    }

    public void Dispose() => cliente.Dispose();
}

public sealed class OxdaError(int estatus, string mensaje) : Exception($"OXDA respondió {estatus}: {mensaje}")
{
    public int Estatus { get; } = estatus;
}
