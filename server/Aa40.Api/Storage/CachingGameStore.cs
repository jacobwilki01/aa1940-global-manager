using System.Collections.Concurrent;

namespace Aa40.Api.Storage;

/// <summary>
/// Keeps each game's latest snapshot for a moment, so a table full of players polling every 3 seconds costs
/// about one storage read per game per second instead of one per player. Writes through this instance
/// refresh the cache; changes made through another instance show up once the entry expires.
/// </summary>
public sealed class CachingGameStore(IGameStore inner, TimeSpan ttl, TimeProvider clock) : IGameStore
{
    private readonly ConcurrentDictionary<string, (GameSnapshot? Snap, DateTimeOffset At)> _cache = new();
    public string Kind => inner.Kind;

    public Task<IReadOnlyList<GameSummary>> ListAsync(CancellationToken ct) => inner.ListAsync(ct);

    public async Task<GameSnapshot?> GetAsync(string id, CancellationToken ct)
    {
        if (_cache.TryGetValue(id, out var e) && clock.GetUtcNow() - e.At < ttl) return e.Snap;
        var snap = await inner.GetAsync(id, ct);
        _cache[id] = (snap, clock.GetUtcNow());
        return snap;
    }

    public async Task<WriteResult> WriteAsync(GameWrite write, CancellationToken ct)
    {
        _cache.TryRemove(write.Id, out _);
        var r = await inner.WriteAsync(write, ct);
        _cache.TryRemove(write.Id, out _);
        return r;
    }

    public async Task<bool> DeleteAsync(string id, CancellationToken ct)
    {
        _cache.TryRemove(id, out _);
        var r = await inner.DeleteAsync(id, ct);
        _cache.TryRemove(id, out _);
        return r;
    }
}
