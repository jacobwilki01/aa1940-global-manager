using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Aa40.Api.Storage;
using Microsoft.AspNetCore.Mvc;

namespace Aa40.Api.Api;

public sealed record DocBody(JsonObject? Doc);
public sealed record TurnBody(JsonObject? Turn, JsonObject? Doc);
public sealed record UndoBody(string? TurnId, JsonObject? Doc);

/// <summary>
/// The REST API. Reads are public; writes need the admin password.
///
///   GET    /api/health                      storage kind, for checking a deployment
///   GET    /api/auth                        200 if X-Admin-Key is right, else 401
///   GET    /api/games                       list of games, newest first
///   GET    /api/games/{id}                  {id, rev, doc, turns}; ETag = rev; If-None-Match gives 304
///   POST   /api/games                       create from {doc}; returns {id, rev}
///   PUT    /api/games/{id}                  replace the document; needs If-Match
///   DELETE /api/games/{id}                  delete the game and its turns
///   PUT    /api/games/{id}/turns/{turnId}   save a turn record and the document together; needs If-Match
///   POST   /api/games/{id}/undo             remove the last turn and save the document together; needs If-Match
///
/// A stale If-Match gets 412: someone else changed the game first.
/// </summary>
public static partial class GameEndpoints
{
    public const int MaxDocBytes = 400_000;
    public const int MaxTurnBytes = 100_000;
    public const int PowerCount = 9;

    [GeneratedRegex("^[A-Za-z0-9-]{1,40}$")] private static partial Regex GameIdRx();
    [GeneratedRegex(@"^(\d{3})-(\d)$")] private static partial Regex TurnIdRx();

    public static void MapGameApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api");
        api.MapGet("/health", (IGameStore s) => Results.Ok(new { ok = true, storage = s.Kind }));
        api.MapGet("/auth", () => Results.Ok(new { ok = true })).AddEndpointFilter(AdminAuth.Filter);
        api.MapGet("/games", async (IGameStore s, CancellationToken ct) => Results.Ok(await s.ListAsync(ct)));
        api.MapGet("/games/{id}", GetGame);
        api.MapGet("/games/{id}/events", Events);

        var admin = api.MapGroup("").AddEndpointFilter(AdminAuth.Filter);
        admin.MapPost("/games", CreateGame);
        admin.MapPut("/games/{id}", SaveGame);
        admin.MapDelete("/games/{id}", DeleteGame);
        admin.MapPut("/games/{id}/turns/{turnId}", SaveTurn);
        admin.MapPost("/games/{id}/undo", Undo);

        api.Map("/{**rest}", () => Errors.Of(404, "No such API endpoint."));
    }

    private static async Task<IResult> GetGame(string id, HttpContext ctx, IGameStore store, CancellationToken ct)
    {
        if (!GameIdRx().IsMatch(id)) return Errors.Of(400, "Bad game id.");
        var snap = await store.GetAsync(id, ct);
        if (snap == null) return Errors.Of(404, "No such game.");
        var etag = ETag(snap.Rev);
        ctx.Response.Headers.ETag = etag;
        ctx.Response.Headers.CacheControl = "no-store";
        if (ctx.Request.Headers.IfNoneMatch.ToString().Contains(etag)) return Results.StatusCode(304);
        return Results.Text(StateJson(id, snap), "application/json", Encoding.UTF8);
    }

    private static async Task Events(string id, HttpContext ctx, IGameStore store, GameChanges changes, IConfiguration cfg,
        IHostApplicationLifetime life, TimeProvider clock)
    {
        if (!GameIdRx().IsMatch(id)) { await Errors.Of(400, "Bad game id.").ExecuteAsync(ctx); return; }
        var known = ctx.Request.Query["rev"].ToString() is { Length: > 0 } q ? q : ctx.Request.Headers["Last-Event-ID"].ToString();
        await GameStream.Run(ctx, id, long.TryParse(known, out var k) ? k : null, store, changes, cfg, life, clock);
    }

    private static async Task<IResult> CreateGame([FromBody] DocBody body, HttpContext ctx, IGameStore store, TimeProvider clock, CancellationToken ct)
    {
        var (doc, err) = ValidateDoc(body.Doc, clock);
        if (err != null) return err;
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var id = NewId(clock);
            var r = await store.WriteAsync(new GameWrite(id, null, doc!.Json, doc.Name, doc.CreatedAt, new TurnChange.None()), ct);
            if (r.Status == WriteStatus.Ok) return Written(ctx, id, r.Rev, 201);
        }
        return Errors.Of(409, "Couldn't pick a new game id. Try again.");
    }

    private static async Task<IResult> SaveGame(string id, [FromBody] DocBody body, HttpContext ctx, IGameStore store, GameChanges changes, TimeProvider clock, CancellationToken ct)
    {
        if (!GameIdRx().IsMatch(id)) return Errors.Of(400, "Bad game id.");
        if (IfMatch(ctx) is not { } rev) return PreconditionRequired();
        var (doc, err) = ValidateDoc(body.Doc, clock);
        if (err != null) return err;
        return Outcome(ctx, id, await store.WriteAsync(new GameWrite(id, rev, doc!.Json, doc.Name, doc.CreatedAt, new TurnChange.None()), ct), changes);
    }

    private static async Task<IResult> DeleteGame(string id, IGameStore store, GameChanges changes, CancellationToken ct)
    {
        if (!GameIdRx().IsMatch(id)) return Errors.Of(400, "Bad game id.");
        if (!await store.DeleteAsync(id, ct)) return Errors.Of(404, "No such game.");
        changes.Changed(id);
        return Results.Ok(new { ok = true });
    }

    private static async Task<IResult> SaveTurn(string id, string turnId, [FromBody] TurnBody body, HttpContext ctx, IGameStore store, GameChanges changes, TimeProvider clock, CancellationToken ct)
    {
        if (!GameIdRx().IsMatch(id)) return Errors.Of(400, "Bad game id.");
        var m = TurnIdRx().Match(turnId);
        if (!m.Success || int.Parse(m.Groups[2].Value) >= PowerCount) return Errors.Of(400, "Bad turn id: expected round-power, like 003-5.");
        if (IfMatch(ctx) is not { } rev) return PreconditionRequired();
        if (body.Turn == null) return Errors.Of(400, "Body needs a turn record.");
        if (Int(body.Turn["round"]) != int.Parse(m.Groups[1].Value) || Int(body.Turn["idx"]) != int.Parse(m.Groups[2].Value))
            return Errors.Of(400, "The turn record's round and idx don't match its id.");
        var turnJson = body.Turn.ToJsonString();
        if (turnJson.Length > MaxTurnBytes) return Errors.Of(413, "Turn record too large.");
        var (doc, err) = ValidateDoc(body.Doc, clock);
        if (err != null) return err;
        return Outcome(ctx, id, await store.WriteAsync(new GameWrite(id, rev, doc!.Json, doc.Name, doc.CreatedAt, new TurnChange.Put(turnId, turnJson)), ct), changes);
    }

    private static async Task<IResult> Undo(string id, [FromBody] UndoBody body, HttpContext ctx, IGameStore store, GameChanges changes, TimeProvider clock, CancellationToken ct)
    {
        if (!GameIdRx().IsMatch(id)) return Errors.Of(400, "Bad game id.");
        if (IfMatch(ctx) is not { } rev) return PreconditionRequired();
        if (string.IsNullOrEmpty(body.TurnId) || !TurnIdRx().IsMatch(body.TurnId)) return Errors.Of(400, "Body needs the turnId to undo.");
        var (doc, err) = ValidateDoc(body.Doc, clock);
        if (err != null) return err;
        var snap = await store.GetAsync(id, ct);
        if (snap == null) return Errors.Of(404, "No such game.");
        if (snap.Rev != rev) return Stale(ctx, snap.Rev);
        var last = snap.Turns.Keys.Order(StringComparer.Ordinal).LastOrDefault();
        if (last != body.TurnId) return Errors.Of(409, last == null ? "There are no saved turns to undo." : $"Only the last turn ({last}) can be undone.");
        return Outcome(ctx, id, await store.WriteAsync(new GameWrite(id, rev, doc!.Json, doc.Name, doc.CreatedAt, new TurnChange.Delete(body.TurnId)), ct), changes);
    }

    // ---------------- helpers ----------------

    private sealed record ValidDoc(string Json, string Name, long CreatedAt);

    /// <summary>Light checks on the game document. Its full shape is owned by the frontends (web/shared/src/types.ts).</summary>
    private static (ValidDoc?, IResult?) ValidateDoc(JsonObject? doc, TimeProvider clock)
    {
        if (doc == null) return (null, Errors.Of(400, "Body needs a doc object."));
        if (doc["name"] is not JsonValue nv || !nv.TryGetValue<string>(out var name)) return (null, Errors.Of(400, "The doc needs a name."));
        name = name.Trim();
        if (name.Length == 0) name = "Game";
        if (name.Length > 60) name = name[..60];
        doc["name"] = name;
        var created = doc["createdAt"] is JsonValue cv && cv.TryGetValue<long>(out var c) && c > 0 ? c : clock.GetUtcNow().ToUnixTimeMilliseconds();
        doc["createdAt"] = created;
        if (doc["cur"] is not JsonObject cur || Int(cur["round"]) is not (>= 1 and <= 999) || Int(cur["idx"]) is not (>= 0 and < PowerCount))
            return (null, Errors.Of(400, "The doc needs cur.round (1 or more) and cur.idx (0 to 8)."));
        if (doc["banks"] is not JsonObject || doc["settings"] is not JsonObject) return (null, Errors.Of(400, "The doc needs banks and settings."));
        var json = doc.ToJsonString();
        if (Encoding.UTF8.GetByteCount(json) > MaxDocBytes) return (null, Errors.Of(413, "Game document too large."));
        return (new ValidDoc(json, name, created), null);
    }

    private static int? Int(JsonNode? n) => n is JsonValue v && v.TryGetValue<double>(out var d) && d == Math.Floor(d) && Math.Abs(d) < int.MaxValue ? (int)d : null;

    private static string ETag(long rev) => $"\"{rev}\"";

    private static long? IfMatch(HttpContext ctx)
    {
        var v = ctx.Request.Headers.IfMatch.ToString().Replace("W/", "").Trim().Trim('"');
        return long.TryParse(v, out var r) && r >= 0 ? r : null;
    }

    private static IResult PreconditionRequired() =>
        Errors.Of(428, "Send If-Match with the revision you're changing (the ETag from GET).");

    private static IResult Stale(HttpContext ctx, long current)
    {
        if (current > 0) ctx.Response.Headers.ETag = ETag(current);
        return Errors.Of(412, "The game was changed by someone else. Reload it and try again.");
    }

    private static IResult Written(HttpContext ctx, string id, long rev, int status = 200)
    {
        ctx.Response.Headers.ETag = ETag(rev);
        return Results.Json(new { id, rev }, statusCode: status);
    }

    private static IResult Outcome(HttpContext ctx, string id, WriteResult r, GameChanges changes)
    {
        if (r.Status == WriteStatus.Ok) changes.Changed(id);
        return Outcome(ctx, id, r);
    }

    private static IResult Outcome(HttpContext ctx, string id, WriteResult r) => r.Status switch
    {
        WriteStatus.Ok => Written(ctx, id, r.Rev),
        WriteStatus.NotFound => Errors.Of(404, "No such game."),
        WriteStatus.AlreadyExists => Errors.Of(409, "That game already exists."),
        _ => Stale(ctx, r.Rev),
    };

    private static string NewId(TimeProvider clock)
    {
        const string abc = "0123456789abcdefghijklmnopqrstuvwxyz";
        var ms = clock.GetUtcNow().ToUnixTimeMilliseconds();
        var sb = new StringBuilder();
        do { sb.Insert(0, abc[(int)(ms % 36)]); ms /= 36; } while (ms > 0);
        return "g" + sb + "-" + RandomNumberGenerator.GetString(abc, 4);
    }

    /// <summary>Compose {id, rev, doc, turns} from the stored raw JSON without re-parsing it.</summary>
    internal static string StateJson(string id, GameSnapshot snap)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms))
        {
            w.WriteStartObject();
            w.WriteString("id", id);
            w.WriteNumber("rev", snap.Rev);
            w.WritePropertyName("doc");
            w.WriteRawValue(snap.Doc, skipInputValidation: false);
            w.WriteStartObject("turns");
            foreach (var (k, v) in snap.Turns.OrderBy(t => t.Key, StringComparer.Ordinal))
            {
                w.WritePropertyName(k);
                w.WriteRawValue(v, skipInputValidation: false);
            }
            w.WriteEndObject();
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(ms.ToArray());
    }
}
