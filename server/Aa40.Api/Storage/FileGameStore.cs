using System.Text.Json;
using System.Text.Json.Nodes;

namespace Aa40.Api.Storage;

/// <summary>
/// Stores each game as one JSON file in a folder. For local development, or a host with a persistent disk.
/// (Container hosts like Vercel and Render's free tier wipe the disk on every deploy or restart: use Upstash there.)
/// </summary>
public sealed class FileGameStore(string directory, TimeProvider? clock = null) : IGameStore, IKeyValueStore
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    // Counters only matter while the server runs, so they stay in memory.
    private readonly Dictionary<string, (long Count, DateTimeOffset Expires)> _counters = [];
    private readonly SemaphoreSlim _lock = new(1, 1);
    public string Kind => "file";

    private sealed class FileModel
    {
        public long Rev { get; set; }
        public string Name { get; set; } = "Game";
        public long CreatedAt { get; set; }
        public JsonNode? Doc { get; set; }
        public Dictionary<string, JsonNode?> Turns { get; set; } = [];
    }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private string PathFor(string id) => Path.Combine(directory, id + ".json");

    private async Task<FileModel?> ReadAsync(string id, CancellationToken ct)
    {
        var path = PathFor(id);
        if (!File.Exists(path)) return null;
        await using var s = File.OpenRead(path);
        return await JsonSerializer.DeserializeAsync<FileModel>(s, Json, ct);
    }

    public async Task<IReadOnlyList<GameSummary>> ListAsync(CancellationToken ct)
    {
        if (!Directory.Exists(directory)) return [];
        var list = new List<GameSummary>();
        foreach (var f in Directory.EnumerateFiles(directory, "*.json"))
        {
            var m = await ReadAsync(Path.GetFileNameWithoutExtension(f), ct);
            if (m != null) list.Add(new GameSummary(Path.GetFileNameWithoutExtension(f), m.Name, m.CreatedAt));
        }
        return [.. list.OrderByDescending(g => g.CreatedAt)];
    }

    public async Task<GameSnapshot?> GetAsync(string id, CancellationToken ct)
    {
        var m = await ReadAsync(id, ct);
        if (m?.Doc == null) return null;
        return new GameSnapshot(m.Rev, m.Doc.ToJsonString(), m.Turns.ToDictionary(t => t.Key, t => t.Value?.ToJsonString() ?? "null"));
    }

    public async Task<WriteResult> WriteAsync(GameWrite w, CancellationToken ct)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var m = await ReadAsync(w.Id, ct);
            if (w.ExpectedRev == null && m != null) return new(WriteStatus.AlreadyExists, m.Rev);
            if (w.ExpectedRev != null && m == null) return new(WriteStatus.NotFound, 0);
            if (m != null && w.ExpectedRev != m.Rev) return new(WriteStatus.Conflict, m.Rev);
            m ??= new FileModel();
            m.Rev++;
            m.Name = w.Name;
            m.CreatedAt = w.CreatedAt;
            m.Doc = JsonNode.Parse(w.DocJson);
            switch (w.Turn)
            {
                case TurnChange.Put p: m.Turns[p.TurnId] = JsonNode.Parse(p.Json); break;
                case TurnChange.Delete d: m.Turns.Remove(d.TurnId); break;
            }
            Directory.CreateDirectory(directory);
            // Write to a temp file and move it into place so a crash never leaves half a file.
            var tmp = PathFor(w.Id) + ".tmp";
            await File.WriteAllTextAsync(tmp, JsonSerializer.Serialize(m, Json), ct);
            File.Move(tmp, PathFor(w.Id), overwrite: true);
            return new(WriteStatus.Ok, m.Rev);
        }
        finally { _lock.Release(); }
    }

    public async Task<bool> DeleteAsync(string id, CancellationToken ct)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var path = PathFor(id);
            if (!File.Exists(path)) return false;
            File.Delete(path);
            return true;
        }
        finally { _lock.Release(); }
    }

    private string KvPath(string key) =>
        Path.Combine(directory, "kv", Convert.ToHexString(System.Text.Encoding.UTF8.GetBytes(key)) + ".txt");

    async Task<string?> IKeyValueStore.GetAsync(string key, CancellationToken ct)
    {
        var p = KvPath(key);
        return File.Exists(p) ? await File.ReadAllTextAsync(p, ct) : null;
    }

    async Task IKeyValueStore.SetAsync(string key, string value, CancellationToken ct)
    {
        var p = KvPath(key);
        Directory.CreateDirectory(Path.GetDirectoryName(p)!);
        await File.WriteAllTextAsync(p + ".tmp", value, ct);
        File.Move(p + ".tmp", p, overwrite: true);
    }

    Task IKeyValueStore.DeleteAsync(string key, CancellationToken ct)
    {
        File.Delete(KvPath(key));
        return Task.CompletedTask;
    }

    Task<long> IKeyValueStore.IncrementAsync(string key, TimeSpan ttl, CancellationToken ct)
    {
        lock (_counters)
        {
            var now = _clock.GetUtcNow();
            var c = _counters.TryGetValue(key, out var v) && v.Expires > now ? (v.Count + 1, v.Expires) : (1, now + ttl);
            _counters[key] = c;
            return Task.FromResult(c.Item1);
        }
    }
}
