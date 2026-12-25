namespace Aa40.Api.Storage;

public static class StorageSetup
{
    /// <summary>
    /// Upstash Redis when its REST URL and token are configured (Vercel's Upstash integration sets KV_REST_API_*,
    /// a database linked from the Upstash console uses UPSTASH_REDIS_REST_*); otherwise JSON files in DATA_DIR
    /// (default: ./data).
    /// </summary>
    public static IServiceCollection AddGameStore(this IServiceCollection services)
    {
        services.AddSingleton<IGameStore>(sp =>
        {
            var cfg = sp.GetRequiredService<IConfiguration>();
            var url = First(cfg["KV_REST_API_URL"], cfg["UPSTASH_REDIS_REST_URL"]);
            var token = First(cfg["KV_REST_API_TOKEN"], cfg["UPSTASH_REDIS_REST_TOKEN"]);
            if (url != null && token != null)
            {
                // One long-lived client; recycling pooled connections picks up DNS changes.
                var http = new HttpClient(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) });
                UpstashGameStore.Configure(http, url, token);
                return new CachingGameStore(new UpstashGameStore(http), TimeSpan.FromSeconds(1), sp.GetRequiredService<TimeProvider>());
            }
            var dir = First(cfg["DATA_DIR"]) ?? Path.Combine(sp.GetRequiredService<IHostEnvironment>().ContentRootPath, "data");
            return new FileGameStore(dir);
        });
        return services;
    }

    private static string? First(params string?[] v) => v.FirstOrDefault(s => !string.IsNullOrWhiteSpace(s));
}
