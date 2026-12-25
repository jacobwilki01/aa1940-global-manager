using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace Aa40.Api.Storage;

/// <summary>
/// Stores games in Upstash Redis over its REST API (no Redis client library or open connection needed, which
/// suits hosts that scale to zero).
///
/// Keys are the same as the old Vercel app's, so this server reads games that app created:
///   games         hash: game id -> {"name","createdAt"}
///   game:{id}     string: the game document
///   turns:{id}    hash: turn id -> turn record
/// plus one new key, rev:{id}, the revision counter (missing = 0, as for games the old app wrote).
/// Writes run as Lua scripts, so the revision check and the write happen as one atomic step.
/// </summary>
public sealed class UpstashGameStore(HttpClient http) : IGameStore, IKeyValueStore
{
    public string Kind => "upstash";

    // KEYS: rev, game, turns, index. ARGV: expected rev ("new" to create), doc, index entry, id, turn op, turn id, turn json.
    // Returns the new revision, or -1 stale revision, -2 already exists, -3 not found.
    internal const string WriteScript = """
        local cur = tonumber(redis.call('GET', KEYS[1]) or '0')
        local exists = redis.call('EXISTS', KEYS[2]) == 1
        if ARGV[1] == 'new' then
          if exists then return -2 end
        else
          if not exists then return -3 end
          if tonumber(ARGV[1]) ~= cur then return -1 end
        end
        local nxt = cur + 1
        redis.call('SET', KEYS[1], tostring(nxt))
        redis.call('SET', KEYS[2], ARGV[2])
        redis.call('HSET', KEYS[4], ARGV[4], ARGV[3])
        if ARGV[5] == 'put' then
          redis.call('HSET', KEYS[3], ARGV[6], ARGV[7])
        elseif ARGV[5] == 'del' then
          redis.call('HDEL', KEYS[3], ARGV[6])
        end
        return nxt
        """;

    // KEYS: rev, game, turns. Returns {rev, doc or false, flat turns}.
    internal const string ReadScript = """
        local doc = redis.call('GET', KEYS[2])
        if not doc then return {0, false, {}} end
        return {tonumber(redis.call('GET', KEYS[1]) or '0'), doc, redis.call('HGETALL', KEYS[3])}
        """;

    // KEYS: rev, game, turns, index. ARGV: id. Returns 1 if the game existed.
    internal const string DeleteScript = """
        local n = redis.call('DEL', KEYS[2])
        redis.call('DEL', KEYS[1], KEYS[3])
        redis.call('HDEL', KEYS[4], ARGV[1])
        return n
        """;

    private static string[] Keys(string id) => [$"rev:{id}", $"game:{id}", $"turns:{id}", "games"];

    private async Task<JsonElement> Command(CancellationToken ct, params object[] args)
    {
        HttpResponseMessage res;
        JsonElement body;
        try
        {
            // Exactly "application/json" (no charset): Upstash-compatible servers check it strictly.
            var content = new StringContent(JsonSerializer.Serialize(args));
            content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
            res = await http.PostAsync("", content, ct);
            body = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
        }
        catch (Exception e) when (e is HttpRequestException or JsonException || (e is TaskCanceledException && !ct.IsCancellationRequested))
        {
            throw new StorageUnavailableException("Can't reach Upstash Redis.", e);
        }
        using (res)
        {
            if (body.ValueKind == JsonValueKind.Object && body.TryGetProperty("error", out var err))
                throw new StorageUnavailableException("Redis error: " + err.GetString());
            if (!res.IsSuccessStatusCode || !body.TryGetProperty("result", out var result))
                throw new StorageUnavailableException($"Redis error {(int)res.StatusCode}");
            return result;
        }
    }

    private static Dictionary<string, string> Pairs(JsonElement flat)
    {
        var d = new Dictionary<string, string>();
        if (flat.ValueKind != JsonValueKind.Array) return d;
        var a = flat.EnumerateArray().ToArray();
        for (var i = 0; i + 1 < a.Length; i += 2) d[a[i].GetString()!] = a[i + 1].GetString()!;
        return d;
    }

    public async Task<IReadOnlyList<GameSummary>> ListAsync(CancellationToken ct)
    {
        var list = new List<GameSummary>();
        foreach (var (id, json) in Pairs(await Command(ct, "HGETALL", "games")))
        {
            try
            {
                using var j = JsonDocument.Parse(json);
                var name = j.RootElement.TryGetProperty("name", out var n) ? n.GetString() ?? "Game" : "Game";
                var created = j.RootElement.TryGetProperty("createdAt", out var c) && c.TryGetInt64(out var v) ? v : 0;
                list.Add(new GameSummary(id, name, created));
            }
            catch (JsonException) { list.Add(new GameSummary(id, "Game", 0)); }
        }
        return [.. list.OrderByDescending(g => g.CreatedAt)];
    }

    public async Task<GameSnapshot?> GetAsync(string id, CancellationToken ct)
    {
        var k = Keys(id);
        var r = await Command(ct, "EVAL", ReadScript, "3", k[0], k[1], k[2]);
        var a = r.EnumerateArray().ToArray();
        if (a[1].ValueKind != JsonValueKind.String) return null;
        return new GameSnapshot(a[0].GetInt64(), a[1].GetString()!, Pairs(a[2]));
    }

    public async Task<WriteResult> WriteAsync(GameWrite w, CancellationToken ct)
    {
        var k = Keys(w.Id);
        var index = JsonSerializer.Serialize(new { name = w.Name, createdAt = w.CreatedAt });
        var (op, tid, tjson) = w.Turn switch
        {
            TurnChange.Put p => ("put", p.TurnId, p.Json),
            TurnChange.Delete d => ("del", d.TurnId, ""),
            _ => ("none", "", ""),
        };
        var r = (await Command(ct, "EVAL", WriteScript, "4", k[0], k[1], k[2], k[3],
            w.ExpectedRev?.ToString() ?? "new", w.DocJson, index, w.Id, op, tid, tjson)).GetInt64();
        return r switch
        {
            -1 => new(WriteStatus.Conflict, 0),
            -2 => new(WriteStatus.AlreadyExists, 0),
            -3 => new(WriteStatus.NotFound, 0),
            _ => new(WriteStatus.Ok, r),
        };
    }

    public async Task<bool> DeleteAsync(string id, CancellationToken ct)
    {
        var k = Keys(id);
        return (await Command(ct, "EVAL", DeleteScript, "4", k[0], k[1], k[2], k[3], id)).GetInt64() > 0;
    }

    // KEYS: counter. ARGV: ttl seconds. INCR, and set the expiry when the counter is new.
    internal const string IncrScript = """
        local n = redis.call('INCR', KEYS[1])
        if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
        return n
        """;

    async Task<string?> IKeyValueStore.GetAsync(string key, CancellationToken ct)
    {
        var r = await Command(ct, "GET", key);
        return r.ValueKind == JsonValueKind.String ? r.GetString() : null;
    }

    async Task IKeyValueStore.SetAsync(string key, string value, CancellationToken ct) => await Command(ct, "SET", key, value);

    async Task IKeyValueStore.DeleteAsync(string key, CancellationToken ct) => await Command(ct, "DEL", key);

    async Task<long> IKeyValueStore.IncrementAsync(string key, TimeSpan ttl, CancellationToken ct) =>
        (await Command(ct, "EVAL", IncrScript, "1", key, ((long)ttl.TotalSeconds).ToString())).GetInt64();

    /// <summary>Configure an HttpClient for Upstash's REST endpoint.</summary>
    public static void Configure(HttpClient c, string url, string token)
    {
        c.BaseAddress = new Uri(url.TrimEnd('/') + "/");
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        c.Timeout = TimeSpan.FromSeconds(10);
    }
}
