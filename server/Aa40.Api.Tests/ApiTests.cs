using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Aa40.Api.Tests;

/// <summary>End-to-end tests of the REST API with file storage in a temp folder.</summary>
public sealed class ApiTests : IClassFixture<ApiTests.App>
{
    public sealed class App : WebApplicationFactory<Program>
    {
        public readonly string Dir = Path.Combine(Path.GetTempPath(), "aa40-api-" + Guid.NewGuid().ToString("N"));
        protected override void ConfigureWebHost(IWebHostBuilder b)
        {
            b.UseSetting("ADMIN_PASSWORD", "sekret");
            b.UseSetting("DATA_DIR", Dir);
            b.UseEnvironment("Development");
        }
        protected override void Dispose(bool disposing) { base.Dispose(disposing); if (Directory.Exists(Dir)) Directory.Delete(Dir, true); }
    }

    private readonly App _app;
    public ApiTests(App app) => _app = app;

    private HttpClient Admin(string key = "sekret")
    {
        var c = _app.CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Key", key);
        return c;
    }

    private static JsonObject Doc(string name = "Test game", int round = 1, int idx = 0) => JsonNode.Parse($$$"""
        {"name":"{{{name}}}","createdAt":0,"settings":{"grace":60},"banks":{"GER":30},"income":{},"claimed":{},"own":{},
         "cur":{"round":{{{round}}},"idx":{{{idx}}},"status":"idle","acc":0,"startedAt":0,"toBonus":0,"tosUsed":{"Axis":0,"Allies":0},"toRound":1}}
        """)!.AsObject();

    private static HttpRequestMessage Req(HttpMethod m, string url, object? body = null, long? ifMatch = null)
    {
        var r = new HttpRequestMessage(m, url);
        if (body != null) r.Content = JsonContent.Create(body);
        if (ifMatch != null) r.Headers.IfMatch.Add(new EntityTagHeaderValue($"\"{ifMatch}\""));
        return r;
    }

    private async Task<string> CreateGame(HttpClient c, string name = "Test game")
    {
        var r = await c.PostAsJsonAsync("/api/games", new { doc = Doc(name) });
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var j = await r.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, j.GetProperty("rev").GetInt64());
        return j.GetProperty("id").GetString()!;
    }

    [Fact]
    public async Task Health_and_auth()
    {
        var anon = _app.CreateClient();
        var h = await anon.GetFromJsonAsync<JsonElement>("/api/health");
        Assert.Equal("file", h.GetProperty("storage").GetString());
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/auth")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Admin().GetAsync("/api/auth")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync("/api/nope")).StatusCode);
    }

    [Fact]
    public async Task Anonymous_and_wrong_password_writes_are_refused()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await _app.CreateClient().PostAsJsonAsync("/api/games", new { doc = Doc() })).StatusCode);
        var wrong = Admin("nope");
        Assert.Equal(HttpStatusCode.Unauthorized, (await wrong.PostAsJsonAsync("/api/games", new { doc = Doc() })).StatusCode);
    }

    [Fact]
    public async Task Create_list_get_with_etag_and_304()
    {
        var c = Admin();
        var id = await CreateGame(c, "Listed game");
        var list = await c.GetFromJsonAsync<JsonElement[]>("/api/games");
        Assert.Contains(list!, g => g.GetProperty("id").GetString() == id && g.GetProperty("name").GetString() == "Listed game");

        var r = await c.GetAsync($"/api/games/{id}");
        Assert.Equal("\"1\"", r.Headers.ETag!.Tag);
        var j = await r.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, j.GetProperty("rev").GetInt64());
        Assert.Equal("Listed game", j.GetProperty("doc").GetProperty("name").GetString());
        Assert.True(j.GetProperty("doc").GetProperty("createdAt").GetInt64() > 0, "server stamps createdAt");

        var again = new HttpRequestMessage(HttpMethod.Get, $"/api/games/{id}");
        again.Headers.IfNoneMatch.Add(new EntityTagHeaderValue("\"1\""));
        Assert.Equal(HttpStatusCode.NotModified, (await c.SendAsync(again)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync("/api/games/missing")).StatusCode);
    }

    [Fact]
    public async Task Put_needs_if_match_and_rejects_stale_revisions()
    {
        var c = Admin();
        var id = await CreateGame(c);
        Assert.Equal((HttpStatusCode)428, (await c.SendAsync(Req(HttpMethod.Put, $"/api/games/{id}", new { doc = Doc() }))).StatusCode);
        var ok = await c.SendAsync(Req(HttpMethod.Put, $"/api/games/{id}", new { doc = Doc("Renamed") }, 1));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(2, (await ok.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("rev").GetInt64());
        // A second device still on revision 1 can't overwrite.
        var stale = await c.SendAsync(Req(HttpMethod.Put, $"/api/games/{id}", new { doc = Doc("Clobber") }, 1));
        Assert.Equal(HttpStatusCode.PreconditionFailed, stale.StatusCode);
        Assert.Equal("\"2\"", stale.Headers.ETag!.Tag);
        var j = await c.GetFromJsonAsync<JsonElement>($"/api/games/{id}");
        Assert.Equal("Renamed", j.GetProperty("doc").GetProperty("name").GetString());
        // The list shows the new name too.
        Assert.Contains(await c.GetFromJsonAsync<JsonElement[]>("/api/games") ?? [], g => g.GetProperty("name").GetString() == "Renamed");
    }

    [Fact]
    public async Task Bad_documents_are_rejected()
    {
        var c = Admin();
        var noCur = Doc(); noCur.Remove("cur");
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/games", new { doc = noCur })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/games", new { doc = Doc(idx: 9) })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/games", new { })).StatusCode);
        var big = Doc(); big["pad"] = new string('x', 500_000);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await c.PostAsJsonAsync("/api/games", new { doc = big })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.GetAsync("/api/games/bad%20id")).StatusCode);
    }

    [Fact]
    public async Task Turn_save_and_undo_are_atomic_and_only_the_last_turn_undoes()
    {
        var c = Admin();
        var id = await CreateGame(c);
        // Raw JSON: the serializer would camel-case anonymous property names (GER -> ger).
        var t0 = JsonNode.Parse("""{"round":1,"idx":0,"power":"GER","econ":{"GER":{"before":30,"after":47}}}""");
        var r1 = await c.SendAsync(Req(HttpMethod.Put, $"/api/games/{id}/turns/001-0", new { turn = t0, doc = Doc(idx: 1) }, 1));
        Assert.Equal(HttpStatusCode.OK, r1.StatusCode);
        // Mismatched id and record.
        Assert.Equal(HttpStatusCode.BadRequest, (await c.SendAsync(Req(HttpMethod.Put, $"/api/games/{id}/turns/001-2", new { turn = new { round = 1, idx = 1 }, doc = Doc(idx: 2) }, 2))).StatusCode);
        var r2 = await c.SendAsync(Req(HttpMethod.Put, $"/api/games/{id}/turns/001-1", new { turn = new { round = 1, idx = 1 }, doc = Doc(idx: 2) }, 2));
        Assert.Equal(HttpStatusCode.OK, r2.StatusCode);

        var state = await c.GetFromJsonAsync<JsonElement>($"/api/games/{id}");
        Assert.Equal(3, state.GetProperty("rev").GetInt64());
        Assert.Equal(2, state.GetProperty("doc").GetProperty("cur").GetProperty("idx").GetInt32());
        Assert.Equal(47, state.GetProperty("turns").GetProperty("001-0").GetProperty("econ").GetProperty("GER").GetProperty("after").GetInt32());

        Assert.Equal(HttpStatusCode.Conflict, (await c.SendAsync(Req(HttpMethod.Post, $"/api/games/{id}/undo", new { turnId = "001-0", doc = Doc(idx: 0) }, 3))).StatusCode);
        Assert.Equal(HttpStatusCode.PreconditionFailed, (await c.SendAsync(Req(HttpMethod.Post, $"/api/games/{id}/undo", new { turnId = "001-1", doc = Doc(idx: 1) }, 2))).StatusCode);
        var u = await c.SendAsync(Req(HttpMethod.Post, $"/api/games/{id}/undo", new { turnId = "001-1", doc = Doc(idx: 1) }, 3));
        Assert.Equal(HttpStatusCode.OK, u.StatusCode);
        state = await c.GetFromJsonAsync<JsonElement>($"/api/games/{id}");
        Assert.Equal(["001-0"], state.GetProperty("turns").EnumerateObject().Select(p => p.Name));
        Assert.Equal(1, state.GetProperty("doc").GetProperty("cur").GetProperty("idx").GetInt32());
    }

    [Fact]
    public async Task Delete_game()
    {
        var c = Admin();
        var id = await CreateGame(c, "Doomed");
        Assert.Equal(HttpStatusCode.OK, (await c.DeleteAsync($"/api/games/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync($"/api/games/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.DeleteAsync($"/api/games/{id}")).StatusCode);
    }

    [Fact]
    public async Task Old_admin_link_redirects()
    {
        var c = _app.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        var r = await c.GetAsync("/admin.html");
        Assert.Equal(HttpStatusCode.Redirect, r.StatusCode);
        Assert.Equal("/admin/", r.Headers.Location!.OriginalString);
    }
}

/// <summary>Separate app instance so the lockout doesn't affect the other tests.</summary>
public sealed class LockoutTests : IClassFixture<ApiTests.App>
{
    private readonly ApiTests.App _app;
    public LockoutTests(ApiTests.App app) => _app = app;

    [Fact]
    public async Task Ten_wrong_passwords_lock_the_address_out()
    {
        var wrong = _app.CreateClient();
        wrong.DefaultRequestHeaders.Add("X-Admin-Key", "guess");
        for (var i = 0; i < 10; i++) Assert.Equal(HttpStatusCode.Unauthorized, (await wrong.GetAsync("/api/auth")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await wrong.GetAsync("/api/auth")).StatusCode);
        var right = _app.CreateClient();
        right.DefaultRequestHeaders.Add("X-Admin-Key", "sekret");
        Assert.Equal(HttpStatusCode.TooManyRequests, (await right.GetAsync("/api/auth")).StatusCode);
    }
}
