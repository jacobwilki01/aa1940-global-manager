using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Aa40.Api.Rules;
using Anthropic;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging.Abstractions;

namespace Aa40.Api.Tests;

/// <summary>Stands in for Claude in the endpoint tests.</summary>
public sealed class FakeAssistant : IRulesAssistant
{
    public bool Configured { get; set; } = true;
    public readonly List<string> Questions = [];
    public Task<RulesReply> AskAsync(string question, Rulebook book, CancellationToken ct)
    {
        Questions.Add(question);
        return Task.FromResult(new RulesReply(true, [new RulesSegment("Yes.", [new RulesCitation(book.Pages[0].Number, "quote")])]));
    }
}

public sealed class RulesEndpointTests : IDisposable
{
    private sealed class App(int perHour, int perDay) : WebApplicationFactory<Program>
    {
        public readonly string Dir = Path.Combine(Path.GetTempPath(), "aa40-rules-" + Guid.NewGuid().ToString("N"));
        public readonly FakeAssistant Ai = new();
        protected override void ConfigureWebHost(IWebHostBuilder b)
        {
            b.UseSetting("ADMIN_PASSWORD", "sekret");
            b.UseSetting("DATA_DIR", Dir);
            b.UseSetting("RULES_PER_IP_PER_HOUR", perHour.ToString());
            b.UseSetting("RULES_PER_DAY", perDay.ToString());
            b.UseEnvironment("Development");
            b.ConfigureServices(s => { s.RemoveAll<IRulesAssistant>(); s.AddSingleton<IRulesAssistant>(Ai); });
        }
        protected override void Dispose(bool disposing) { base.Dispose(disposing); if (Directory.Exists(Dir)) Directory.Delete(Dir, true); }
    }

    private readonly List<IDisposable> _apps = [];
    public void Dispose() { foreach (var a in _apps) a.Dispose(); }

    private App Make(int perHour = 20, int perDay = 200) { var a = new App(perHour, perDay); _apps.Add(a); return a; }

    private static HttpClient Admin(App a)
    {
        var c = a.CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Key", "sekret");
        return c;
    }

    private static object Book => new
    {
        title = "Rulebook",
        pages = new[] { new { number = 3, text = "Phase 1: Research & Development." }, new { number = 4, text = "Phase 2: Purchase." }, new { number = 5, text = "  " } },
    };

    [Fact]
    public async Task Upload_needs_the_admin_password_and_status_reports_it()
    {
        var a = Make();
        var c = a.CreateClient();
        var s = await c.GetFromJsonAsync<JsonElement>("/api/rules");
        Assert.False(s.GetProperty("ready").GetBoolean());
        Assert.Equal(JsonValueKind.Null, s.GetProperty("book").ValueKind);

        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PutAsJsonAsync("/api/rules", Book)).StatusCode);
        var r = await Admin(a).PutAsJsonAsync("/api/rules", Book);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(2, (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("pages").GetInt32()); // the blank page is dropped

        s = await c.GetFromJsonAsync<JsonElement>("/api/rules");
        Assert.True(s.GetProperty("ready").GetBoolean());
        Assert.Equal("Rulebook", s.GetProperty("book").GetProperty("title").GetString());

        Assert.Equal(HttpStatusCode.Unauthorized, (await c.DeleteAsync("/api/rules")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Admin(a).DeleteAsync("/api/rules")).StatusCode);
        Assert.Equal(JsonValueKind.Null, (await c.GetFromJsonAsync<JsonElement>("/api/rules")).GetProperty("book").ValueKind);
    }

    [Fact]
    public async Task Upload_rejects_empty_and_oversized_text()
    {
        var a = Make();
        var empty = await Admin(a).PutAsJsonAsync("/api/rules", new { pages = new[] { new { number = 1, text = " " } } });
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
        var big = new string('x', RulesEndpoints.MaxPageChars + 1);
        var r = await Admin(a).PutAsJsonAsync("/api/rules", new { pages = new[] { new { number = 1, text = big } } });
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, r.StatusCode);
    }

    [Fact]
    public async Task Ask_checks_the_question_the_rulebook_and_the_key()
    {
        var a = Make();
        var c = a.CreateClient();
        Assert.Equal(HttpStatusCode.Conflict, (await c.PostAsJsonAsync("/api/rules/ask", new { question = "Can subs block?" })).StatusCode);
        await Admin(a).PutAsJsonAsync("/api/rules", Book);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/rules/ask", new { question = "?" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/rules/ask", new { question = new string('a', 501) })).StatusCode);

        var r = await c.PostAsJsonAsync("/api/rules/ask", new { question = "  When is research?\u0007 " });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var j = await r.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(j.GetProperty("answered").GetBoolean());
        Assert.Equal(3, j.GetProperty("segments")[0].GetProperty("citations")[0].GetProperty("page").GetInt32());
        Assert.Equal(["When is research?"], a.Ai.Questions);

        a.Ai.Configured = false;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await c.PostAsJsonAsync("/api/rules/ask", new { question = "When is research?" })).StatusCode);
    }

    [Fact]
    public async Task Ask_is_rate_limited_per_address()
    {
        var a = Make(perHour: 2);
        await Admin(a).PutAsJsonAsync("/api/rules", Book);
        var c = a.CreateClient();
        for (var i = 0; i < 2; i++) Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/rules/ask", new { question = "Rule?" })).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await c.PostAsJsonAsync("/api/rules/ask", new { question = "Rule?" })).StatusCode);
        Assert.Equal(2, a.Ai.Questions.Count);
    }

    [Fact]
    public async Task Ask_has_a_daily_cap_for_everyone()
    {
        var a = Make(perDay: 1);
        await Admin(a).PutAsJsonAsync("/api/rules", Book);
        var c1 = a.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await c1.PostAsJsonAsync("/api/rules/ask", new { question = "Rule?" })).StatusCode);
        var c2 = a.CreateClient();
        c2.DefaultRequestHeaders.Add("X-Forwarded-For", "203.0.113.9"); // another player
        var r = await c2.PostAsJsonAsync("/api/rules/ask", new { question = "Rule?" });
        Assert.Equal(HttpStatusCode.TooManyRequests, r.StatusCode);
        Assert.Contains("today", (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
    }
}

/// <summary>The real Claude assistant against a stub of the Messages API: what it sends, and how it reads replies.</summary>
public sealed class ClaudeRulesAssistantTests
{
    private sealed class Stub(params string[] replies) : HttpMessageHandler
    {
        public readonly List<(string Url, string Body, Dictionary<string, string> Headers)> Seen = [];
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            Seen.Add((req.RequestUri!.ToString(), await req.Content!.ReadAsStringAsync(ct),
                req.Headers.ToDictionary(h => h.Key.ToLowerInvariant(), h => string.Join(",", h.Value))));
            var body = replies[Math.Min(Seen.Count - 1, replies.Length - 1)];
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
    }

    private static string Message(string stop, string contentJson) => $$$"""
        {"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5-6","content":{{{contentJson}}},
         "stop_reason":"{{{stop}}}","stop_sequence":null,
         "usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}
        """;

    private static string Gate(bool on, string reason) =>
        Message("end_turn", JsonSerializer.Serialize(new[] { new { type = "text", text = JsonSerializer.Serialize(new { on_topic = on, reason }) } }));

    private static readonly Rulebook Book = new("Rulebook", [new RulebookPage(12, "Submarines can't be hit by air units unless a destroyer is present."), new RulebookPage(13, "Other text.")], 0);

    private static (ClaudeRulesAssistant Ai, Stub Stub) Make(params string[] replies)
    {
        var stub = new Stub(replies);
        var client = new AnthropicClient { ApiKey = "test-key", BaseUrl = "https://claude.test", HttpClient = new HttpClient(stub), MaxRetries = 0 };
        return (new ClaudeRulesAssistant(client, null, NullLogger<ClaudeRulesAssistant>.Instance), stub);
    }

    [Fact]
    public async Task Off_topic_questions_stop_at_the_topic_check()
    {
        var (ai, stub) = Make(Gate(false, "That's a strategy question."));
        var r = await ai.AskAsync("What should Germany buy on G1?", Book, default);
        Assert.False(r.Answered);
        Assert.Contains("strategy question", r.Segments[0].Text);
        Assert.Single(stub.Seen); // the rulebook never went out

        var gate = JsonDocument.Parse(stub.Seen[0].Body).RootElement;
        Assert.Equal("claude-opus-5-6", gate.GetProperty("model").GetString());
        Assert.Equal("json_schema", gate.GetProperty("output_config").GetProperty("format").GetProperty("type").GetString());
        Assert.Equal("low", gate.GetProperty("output_config").GetProperty("effort").GetString());
        Assert.Equal("default", gate.GetProperty("fallbacks").GetString());
        Assert.Contains("server-side-fallback-2026-07-01", stub.Seen[0].Headers["anthropic-beta"]);
        Assert.Contains("<question>\nWhat should Germany buy on G1?\n</question>", gate.GetProperty("messages")[0].GetProperty("content").GetString());
        Assert.DoesNotContain("Submarines", stub.Seen[0].Body);
    }

    [Fact]
    public async Task A_refused_or_unreadable_topic_check_counts_as_off_topic()
    {
        var (ai, stub) = Make(Message("refusal", "[]"));
        Assert.False((await ai.AskAsync("Can subs be hit by planes?", Book, default)).Answered);
        var (ai2, stub2) = Make(Message("end_turn", """[{"type":"text","text":"not json"}]"""));
        Assert.False((await ai2.AskAsync("Can subs be hit by planes?", Book, default)).Answered);
        Assert.Single(stub.Seen);
        Assert.Single(stub2.Seen);
    }

    [Fact]
    public async Task Rules_questions_get_a_cited_answer_from_the_cached_rulebook()
    {
        var answer = Message("end_turn", """
            [{"type":"text","text":"Only with a destroyer: ","citations":null},
             {"type":"text","text":"air units can't hit submarines unless a destroyer is present.","citations":[
               {"type":"content_block_location","cited_text":"Submarines can't be hit by air units unless a destroyer is present.",
                "document_index":0,"document_title":"Rulebook","start_block_index":0,"end_block_index":1}]}]
            """);
        var (ai, stub) = Make(Gate(true, "Rules question."), answer);
        var r = await ai.AskAsync("Can planes hit subs?", Book, default);
        Assert.True(r.Answered);
        Assert.Equal(2, r.Segments.Count);
        Assert.Equal(new RulesCitation(12, "Submarines can't be hit by air units unless a destroyer is present."), r.Segments[1].Citations.Single());

        Assert.Equal(2, stub.Seen.Count);
        var body = JsonDocument.Parse(stub.Seen[1].Body).RootElement;
        var doc = body.GetProperty("messages")[0].GetProperty("content")[0];
        Assert.Equal("document", doc.GetProperty("type").GetString());
        Assert.Equal("content", doc.GetProperty("source").GetProperty("type").GetString());
        Assert.Equal(2, doc.GetProperty("source").GetProperty("content").GetArrayLength());
        Assert.True(doc.GetProperty("citations").GetProperty("enabled").GetBoolean());
        Assert.Equal("1h", doc.GetProperty("cache_control").GetProperty("ttl").GetString());
        Assert.Equal("adaptive", body.GetProperty("thinking").GetProperty("type").GetString());
        Assert.False(body.GetProperty("output_config").TryGetProperty("format", out _)); // citations and structured output don't mix
    }

    [Fact]
    public void Without_a_key_it_is_off()
    {
        var cfg = new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build();
        Assert.False(new ClaudeRulesAssistant(cfg, NullLogger<ClaudeRulesAssistant>.Instance).Configured);
    }
}
