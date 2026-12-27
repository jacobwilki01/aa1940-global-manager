using System.Collections.Concurrent;
using System.Text;
using Aa40.Api.Storage;
using Microsoft.AspNetCore.Http.Features;

namespace Aa40.Api.Api;

/// <summary>
/// Wakes up the streams of a game the moment this server instance saves a change to it.
/// Changes saved by another instance are picked up by each stream's storage check (see <see cref="GameStream"/>).
/// </summary>
public sealed class GameChanges
{
    private readonly ConcurrentDictionary<string, TaskCompletionSource> _next = new();

    /// <summary>Completes on the next change to the game. Take it before reading the game, so no change is missed.</summary>
    public Task Next(string id) => _next.GetOrAdd(id, _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)).Task;

    public void Changed(string id)
    {
        if (_next.TryRemove(id, out var t)) t.TrySetResult();
    }
}

/// <summary>
/// GET /api/games/{id}/events: a server-sent event stream of the game.
///
/// - <c>event: state</c>, <c>id: rev</c>, <c>data: {id, rev, doc, turns}</c>: the whole game, sent at once (unless the
///   client already has that revision: <c>?rev=</c> or <c>Last-Event-ID</c>) and again after every change.
/// - <c>event: hello</c>: sent first when the client is already up to date.
/// - <c>event: gone</c>: the game was deleted.
/// - comments (<c>: ping</c>) every 15 s keep proxies from closing the connection.
///
/// A save on this instance wakes the stream at once; saves on other instances are seen by a storage check every
/// STREAM_CHECK_MS (default 1000 ms, one shared read per game per instance thanks to the storage cache).
/// The stream ends after STREAM_SECONDS (default 240: under Vercel Hobby's 300 s limit) and the client reconnects.
/// </summary>
public static class GameStream
{
    private static readonly TimeSpan Heartbeat = TimeSpan.FromSeconds(15);
    // Some proxies hold back the first few KB of a response; a padding comment pushes the first event through.
    private static readonly byte[] Preamble = Encoding.UTF8.GetBytes("retry: 2000\n:" + new string(' ', 2048) + "\n\n");

    public static async Task Run(HttpContext ctx, string id, long? knownRev, IGameStore store, GameChanges changes,
        IConfiguration cfg, IHostApplicationLifetime life, TimeProvider clock)
    {
        var check = TimeSpan.FromMilliseconds(Math.Clamp(cfg.GetValue("STREAM_CHECK_MS", 1000), 100, 60_000));
        var length = TimeSpan.FromSeconds(Math.Clamp(cfg.GetValue("STREAM_SECONDS", 240), 1, 3600));
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, life.ApplicationStopping);
        var ct = cts.Token;

        var next = changes.Next(id);
        var snap = await store.GetAsync(id, ct);
        if (snap == null)
        {
            await Errors.Of(404, "No such game.").ExecuteAsync(ctx);
            return;
        }

        var res = ctx.Response;
        res.ContentType = "text/event-stream; charset=utf-8";
        res.Headers.CacheControl = "no-store, no-transform";
        res.Headers["X-Accel-Buffering"] = "no";
        ctx.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();

        try
        {
            await res.Body.WriteAsync(Preamble, ct);
            long last;
            if (snap.Rev == knownRev) await Send(res, "hello", null, $"{{\"rev\":{snap.Rev}}}", ct);
            else await Send(res, "state", snap.Rev, GameEndpoints.StateJson(id, snap), ct);
            last = snap.Rev;

            var start = clock.GetUtcNow();
            var lastWrite = start;
            while (!ct.IsCancellationRequested)
            {
                var now = clock.GetUtcNow();
                var left = length - (now - start);
                if (left <= TimeSpan.Zero) break;
                var wait = Min(check, left, Heartbeat - (now - lastWrite));
                if (wait > TimeSpan.Zero) await Task.WhenAny(next, Task.Delay(wait, clock, ct));
                ct.ThrowIfCancellationRequested();

                next = changes.Next(id);
                snap = await store.GetAsync(id, ct);
                if (snap == null)
                {
                    await Send(res, "gone", null, "{}", ct);
                    break;
                }
                if (snap.Rev != last)
                {
                    await Send(res, "state", snap.Rev, GameEndpoints.StateJson(id, snap), ct);
                    last = snap.Rev;
                    lastWrite = clock.GetUtcNow();
                }
                else if (clock.GetUtcNow() - lastWrite >= Heartbeat)
                {
                    await res.WriteAsync(": ping\n\n", ct);
                    await res.Body.FlushAsync(ct);
                    lastWrite = clock.GetUtcNow();
                }
            }
        }
        catch (OperationCanceledException) { /* client left or server stopping */ }
        catch (StorageUnavailableException) { /* the client reconnects, or falls back to polling */ }
    }

    private static async Task Send(HttpResponse res, string evt, long? rev, string json, CancellationToken ct)
    {
        var sb = new StringBuilder();
        if (rev != null) sb.Append("id: ").Append(rev).Append('\n');
        sb.Append("event: ").Append(evt).Append('\n');
        foreach (var line in json.Split('\n')) sb.Append("data: ").Append(line.TrimEnd('\r')).Append('\n');
        sb.Append('\n');
        await res.WriteAsync(sb.ToString(), ct);
        await res.Body.FlushAsync(ct);
    }

    private static TimeSpan Min(params TimeSpan[] t) => t.Min();
}
