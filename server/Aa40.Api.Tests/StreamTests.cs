using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Aa40.Api.Storage;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Aa40.Api.Tests;

/// <summary>The live event stream: GET /api/games/{id}/events.</summary>
public sealed class StreamTests : IClassFixture<StreamTests.App>
{
    public sealed class App : WebApplicationFactory<Program>
    {
        public readonly string Dir = Path.Combine(Path.GetTempPath(), "aa40-sse-" + Guid.NewGuid().ToString("N"));
        protected override void ConfigureWebHost(IWebHostBuilder b)
        {
            b.UseSetting("ADMIN_PASSWORD", "sekret");
            b.UseSetting("DATA_DIR", Dir);
            b.UseSetting("STREAM_SECONDS", "4");
            b.UseSetting("STREAM_CHECK_MS", "300");
            b.UseEnvironment("Development");
        }
        protected override void Dispose(bool disposing) { base.Dispose(disposing); if (Directory.Exists(Dir)) Directory.Delete(Dir, true); }
    }

    private readonly App _app;
    public StreamTests(App app) => _app = app;

    private static JsonObject Doc(string name, int idx = 0, string status = "idle") => JsonNode.Parse($$$"""
        {"name":"{{{name}}}","createdAt":0,"settings":{"grace":60},"banks":{"GER":30},"income":{},"claimed":{},"own":{},
         "cur":{"round":1,"idx":{{{idx}}},"status":"{{{status}}}","acc":0,"startedAt":0,"toBonus":0,"tosUsed":{"Axis":0,"Allies":0},"toRound":1}}
        """)!.AsObject();

    private HttpClient Admin()
    {
        var c = _app.CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Key", "sekret");
        return c;
    }

    private static async Task<string> Create(HttpClient c, string name)
    {
        var r = await c.PostAsJsonAsync("/api/games", new { doc = Doc(name) });
        return (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    private static async Task Put(HttpClient c, string id, long rev, JsonObject doc)
    {
        var req = new HttpRequestMessage(HttpMethod.Put, $"/api/games/{id}") { Content = JsonContent.Create(new { doc }) };
        req.Headers.IfMatch.Add(new EntityTagHeaderValue($"\"{rev}\""));
        Assert.Equal(HttpStatusCode.OK, (await c.SendAsync(req)).StatusCode);
    }

    /// <summary>Reads server-sent events (comments skipped).</summary>
    private sealed class Sse(Stream s) : IDisposable
    {
        private readonly StreamReader _r = new(s);
        public async Task<(string Event, string? Id, string Data)?> Next(TimeSpan timeout)
        {
            using var cts = new CancellationTokenSource(timeout);
            string evt = "message", data = ""; string? id = null;
            while (true)
            {
                var line = await _r.ReadLineAsync(cts.Token);
                if (line == null) return null;
                if (line.Length == 0) { if (data.Length > 0 || evt != "message") return (evt, id, data); continue; }
                if (line.StartsWith(':') || line.StartsWith("retry:")) continue;
                if (line.StartsWith("event: ")) evt = line[7..];
                else if (line.StartsWith("id: ")) id = line[4..];
                else if (line.StartsWith("data: ")) data += (data.Length > 0 ? "\n" : "") + line[6..];
            }
        }
        public void Dispose() => _r.Dispose();
    }

    private async Task<(HttpResponseMessage, Sse)> Open(string url, string? lastEventId = null)
    {
        var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (lastEventId != null) req.Headers.Add("Last-Event-ID", lastEventId);
        var r = await _app.CreateClient().SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
        return (r, new Sse(await r.Content.ReadAsStreamAsync()));
    }

    [Fact]
    public async Task Sends_the_game_then_every_change_at_once()
    {
        var c = Admin();
        var id = await Create(c, "Streamed");
        var (r, sse) = await Open($"/api/games/{id}/events");
        using var _ = sse;
        Assert.Equal("text/event-stream", r.Content.Headers.ContentType!.MediaType);
        var first = await sse.Next(TimeSpan.FromSeconds(3));
        Assert.Equal("state", first!.Value.Event);
        Assert.Equal("1", first.Value.Id);
        Assert.Equal("Streamed", JsonNode.Parse(first.Value.Data)!["doc"]!["name"]!.GetValue<string>());

        // A save through the API wakes the stream straight away, well before the 300 ms storage check.
        var sw = Stopwatch.StartNew();
        await Put(c, id, 1, Doc("Streamed", status: "run"));
        var next = await sse.Next(TimeSpan.FromSeconds(3));
        Assert.Equal(("state", "2"), (next!.Value.Event, next.Value.Id));
        Assert.Equal("run", JsonNode.Parse(next.Value.Data)!["doc"]!["cur"]!["status"]!.GetValue<string>());
        Assert.True(sw.ElapsedMilliseconds < 1000, $"took {sw.ElapsedMilliseconds} ms");
    }

    [Fact]
    public async Task Sees_changes_saved_by_another_server_instance()
    {
        var c = Admin();
        var id = await Create(c, "Elsewhere");
        var (_, sse) = await Open($"/api/games/{id}/events?rev=1");
        using var __ = sse;
        Assert.Equal("hello", (await sse.Next(TimeSpan.FromSeconds(3)))!.Value.Event); // already up to date

        // Write to storage directly, as another instance would: no in-process signal, so the storage check finds it.
        var store = _app.Services.GetRequiredService<IGameStore>();
        var w = await store.WriteAsync(new GameWrite(id, 1, Doc("Elsewhere", idx: 3).ToJsonString(), "Elsewhere", 1, new TurnChange.None()), default);
        Assert.Equal(WriteStatus.Ok, w.Status);
        var next = await sse.Next(TimeSpan.FromSeconds(3));
        Assert.Equal(("state", "2"), (next!.Value.Event, next.Value.Id));
        Assert.Equal(3, JsonNode.Parse(next.Value.Data)!["doc"]!["cur"]!["idx"]!.GetValue<int>());
    }

    [Fact]
    public async Task Resumes_from_last_event_id_tells_of_deletion_and_ends_on_time()
    {
        var c = Admin();
        var id = await Create(c, "Doomed stream");
        var (_, sse) = await Open($"/api/games/{id}/events", lastEventId: "1");
        using var __ = sse;
        Assert.Equal("hello", (await sse.Next(TimeSpan.FromSeconds(3)))!.Value.Event);
        Assert.Equal(HttpStatusCode.OK, (await c.DeleteAsync($"/api/games/{id}")).StatusCode);
        Assert.Equal("gone", (await sse.Next(TimeSpan.FromSeconds(3)))!.Value.Event);
        Assert.Null(await sse.Next(TimeSpan.FromSeconds(3)));

        // A quiet stream closes after STREAM_SECONDS (4 here) so the client reconnects within the host's limit.
        var id2 = await Create(c, "Quiet");
        var (_, quiet) = await Open($"/api/games/{id2}/events?rev=1");
        using var ___ = quiet;
        var sw = Stopwatch.StartNew();
        Assert.Equal("hello", (await quiet.Next(TimeSpan.FromSeconds(3)))!.Value.Event);
        Assert.Null(await quiet.Next(TimeSpan.FromSeconds(8)));
        Assert.InRange(sw.Elapsed.TotalSeconds, 3, 7);
    }

    [Fact]
    public async Task Unknown_and_bad_games()
    {
        var (r, _) = await Open("/api/games/missing/events");
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        (r, _) = await Open("/api/games/bad%20id/events");
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
    }
}
