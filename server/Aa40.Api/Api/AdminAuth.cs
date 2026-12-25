using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace Aa40.Api.Api;

/// <summary>
/// Admin password check for write endpoints: the X-Admin-Key header must equal ADMIN_PASSWORD.
/// Compared in constant time; repeated failures from one address are locked out for a while.
/// </summary>
public sealed class AdminAuth(IConfiguration config, TimeProvider clock)
{
    public const string Header = "X-Admin-Key";
    private const int MaxFailures = 10;
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(10);
    private readonly ConcurrentDictionary<string, (int Count, DateTimeOffset Since)> _failures = new();

    public bool Configured => !string.IsNullOrEmpty(config["ADMIN_PASSWORD"]);

    public enum Outcome { Ok, Missing, Wrong, LockedOut, NotConfigured }

    public Outcome Check(HttpContext ctx)
    {
        var pass = config["ADMIN_PASSWORD"];
        if (string.IsNullOrEmpty(pass)) return Outcome.NotConfigured;
        var ip = ctx.Connection.RemoteIpAddress?.ToString() ?? "?";
        var now = clock.GetUtcNow();
        if (_failures.TryGetValue(ip, out var f) && now - f.Since < Window && f.Count >= MaxFailures) return Outcome.LockedOut;
        var given = ctx.Request.Headers[Header].ToString();
        if (given.Length == 0) return Outcome.Missing;
        var ok = CryptographicOperations.FixedTimeEquals(
            SHA256.HashData(Encoding.UTF8.GetBytes(pass)), SHA256.HashData(Encoding.UTF8.GetBytes(given)));
        if (ok) { _failures.TryRemove(ip, out _); return Outcome.Ok; }
        _failures.AddOrUpdate(ip, (1, now), (_, old) => now - old.Since < Window ? (old.Count + 1, old.Since) : (1, now));
        return Outcome.Wrong;
    }

    /// <summary>Endpoint filter: lets the request through only with the right password.</summary>
    public static async ValueTask<object?> Filter(EndpointFilterInvocationContext ctx, EndpointFilterDelegate next)
    {
        var auth = ctx.HttpContext.RequestServices.GetRequiredService<AdminAuth>();
        return auth.Check(ctx.HttpContext) switch
        {
            Outcome.Ok => await next(ctx),
            Outcome.NotConfigured => Errors.Of(500, "Set ADMIN_PASSWORD on the server."),
            Outcome.LockedOut => Errors.Of(429, "Too many wrong passwords. Try again in a few minutes."),
            _ => Errors.Of(401, "Admin password required."),
        };
    }
}

public static class Errors
{
    public static IResult Of(int status, string message) => Results.Json(new { error = message }, statusCode: status);
}
