using System.Net;
using System.Text;
using System.Text.Json;
using MoonSharp.Interpreter;

namespace Aa40.Api.Tests;

/// <summary>
/// An in-memory stand-in for Upstash's REST API: POST a JSON command array, get {"result": ...}.
/// EVAL runs the real Lua scripts in MoonSharp with redis.call wired to the same in-memory data, following
/// Redis's Lua conversion rules (nil bulk -> false, integer -> number, table -> array).
/// </summary>
public sealed class FakeUpstash : HttpMessageHandler
{
    public const string Token = "test-token";
    public readonly Dictionary<string, string> Strings = [];
    public readonly Dictionary<string, OrderedDictionary<string, string>> Hashes = [];
    public readonly Dictionary<string, long> Expiries = [];
    public int Requests;

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
    {
        Requests++;
        if (req.Headers.Authorization?.ToString() != "Bearer " + Token)
            return new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent("{\"error\":\"Unauthorized\"}") };
        var args = JsonSerializer.Deserialize<JsonElement[]>(await req.Content!.ReadAsStringAsync(ct))!
            .Select(a => a.ValueKind == JsonValueKind.String ? a.GetString()! : a.GetRawText()).ToArray();
        string json;
        try { json = JsonSerializer.Serialize(new { result = Exec(args) }); }
        catch (Exception e) { return new HttpResponseMessage(HttpStatusCode.BadRequest) { Content = new StringContent(JsonSerializer.Serialize(new { error = e.Message })) }; }
        return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
    }

    public object? Exec(string[] a)
    {
        switch (a[0].ToUpperInvariant())
        {
            case "GET": return Strings.GetValueOrDefault(a[1]);
            case "SET": Strings[a[1]] = a[2]; return "OK";
            case "INCR":
            {
                var n = long.Parse(Strings.GetValueOrDefault(a[1]) ?? "0") + 1;
                Strings[a[1]] = n.ToString();
                return n;
            }
            case "EXPIRE": Expiries[a[1]] = long.Parse(a[2]); return Strings.ContainsKey(a[1]) || Hashes.ContainsKey(a[1]) ? 1L : 0L;
            case "EXISTS": return (long)a.Skip(1).Count(k => Strings.ContainsKey(k) || Hashes.ContainsKey(k));
            case "DEL": return (long)a.Skip(1).Count(k => Strings.Remove(k) | Hashes.Remove(k));
            case "HSET":
            {
                var h = Hashes.TryGetValue(a[1], out var x) ? x : Hashes[a[1]] = [];
                long added = 0;
                for (var i = 2; i + 1 < a.Length; i += 2) { if (!h.ContainsKey(a[i])) added++; h[a[i]] = a[i + 1]; }
                return added;
            }
            case "HDEL":
            {
                if (!Hashes.TryGetValue(a[1], out var h)) return 0L;
                var n = a.Skip(2).LongCount(f => h.Remove(f));
                if (h.Count == 0) Hashes.Remove(a[1]);
                return n;
            }
            case "HGETALL":
                return Hashes.TryGetValue(a[1], out var hh) ? hh.SelectMany(kv => new object?[] { kv.Key, kv.Value }).ToList() : new List<object?>();
            case "EVAL": return Eval(a[1], a.Skip(3).Take(int.Parse(a[2])).ToArray(), a.Skip(3 + int.Parse(a[2])).ToArray());
            default: throw new InvalidOperationException("ERR unknown command " + a[0]);
        }
    }

    private object? Eval(string script, string[] keys, string[] argv)
    {
        var s = new Script(CoreModules.Preset_SoftSandbox);
        s.Globals["KEYS"] = Table(s, keys);
        s.Globals["ARGV"] = Table(s, argv);
        var redis = new Table(s);
        redis["call"] = DynValue.NewCallback((_, args) =>
            ToLua(s, Exec([.. Enumerable.Range(0, args.Count).Select(i => args[i].CastToString())])));
        s.Globals["redis"] = redis;
        return FromLua(s.DoString(script));
    }

    private static Table Table(Script s, string[] items)
    {
        var t = new Table(s);
        for (var i = 0; i < items.Length; i++) t[i + 1] = items[i];
        return t;
    }

    private static DynValue ToLua(Script s, object? v) => v switch
    {
        null => DynValue.False,
        string str => DynValue.NewString(str),
        long n => DynValue.NewNumber(n),
        List<object?> list => DynValue.NewTable(Table(s, [])).Also(t => { for (var i = 0; i < list.Count; i++) t.Table[i + 1] = ToLua(s, list[i]); }),
        _ => throw new InvalidOperationException("unexpected reply " + v),
    };

    private static object? FromLua(DynValue v) => v.Type switch
    {
        DataType.Number => (long)Math.Truncate(v.Number),
        DataType.String => v.String,
        DataType.Boolean => v.Boolean ? 1L : null,
        DataType.Nil or DataType.Void => null,
        DataType.Table => Enumerable.Range(1, int.MaxValue).Select(i => v.Table.Get(i)).TakeWhile(x => !x.IsNil()).Select(FromLua).ToList(),
        _ => throw new InvalidOperationException("unexpected Lua value " + v.Type),
    };
}

internal static class DynValueExt
{
    public static DynValue Also(this DynValue v, Action<DynValue> f) { f(v); return v; }
}
