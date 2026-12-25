using Aa40.Api.Storage;
using Microsoft.Extensions.Time.Testing;

namespace Aa40.Api.Tests;

/// <summary>The same contract, checked against the file store and the Upstash store (through the fake).</summary>
public sealed class StoreTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "aa40-tests-" + Guid.NewGuid().ToString("N"));
    public void Dispose() { if (Directory.Exists(_dir)) Directory.Delete(_dir, true); }

    public static TheoryData<string> Kinds => ["file", "upstash"];

    private (IGameStore Store, FakeUpstash? Fake) Make(string kind)
    {
        if (kind == "file") return (new FileGameStore(_dir), null);
        var fake = new FakeUpstash();
        var http = new HttpClient(fake);
        UpstashGameStore.Configure(http, "https://fake.upstash.io", FakeUpstash.Token);
        return (new UpstashGameStore(http), fake);
    }

    private static GameWrite Create(string id, string name = "Game 1") =>
        new(id, null, $$"""{"name":"{{name}}","createdAt":5}""", name, 5, new TurnChange.None());

    [Theory, MemberData(nameof(Kinds))]
    public async Task Create_read_list(string kind)
    {
        var (s, _) = Make(kind);
        Assert.Null(await s.GetAsync("g1", default));
        var r = await s.WriteAsync(Create("g1"), default);
        Assert.Equal(new WriteResult(WriteStatus.Ok, 1), r);
        var snap = await s.GetAsync("g1", default);
        Assert.Equal(1, snap!.Rev);
        Assert.Contains("\"Game 1\"", snap.Doc);
        Assert.Empty(snap.Turns);
        Assert.Equal([new GameSummary("g1", "Game 1", 5)], await s.ListAsync(default));
        Assert.Equal(WriteStatus.AlreadyExists, (await s.WriteAsync(Create("g1"), default)).Status);
    }

    [Theory, MemberData(nameof(Kinds))]
    public async Task Stale_revisions_are_rejected_and_nothing_changes(string kind)
    {
        var (s, _) = Make(kind);
        await s.WriteAsync(Create("g1"), default);
        var ok = await s.WriteAsync(new GameWrite("g1", 1, """{"name":"B"}""", "B", 5, new TurnChange.Put("001-0", """{"round":1}""")), default);
        Assert.Equal(new WriteResult(WriteStatus.Ok, 2), ok);
        var stale = await s.WriteAsync(new GameWrite("g1", 1, """{"name":"C"}""", "C", 5, new TurnChange.Put("001-1", "{}")), default);
        Assert.Equal(WriteStatus.Conflict, stale.Status);
        var snap = await s.GetAsync("g1", default);
        Assert.Equal(2, snap!.Rev);
        Assert.Contains("\"B\"", snap.Doc);
        Assert.Equal(["001-0"], snap.Turns.Keys);
        Assert.Equal(WriteStatus.NotFound, (await s.WriteAsync(new GameWrite("nope", 0, "{}", "x", 1, new TurnChange.None()), default)).Status);
    }

    [Theory, MemberData(nameof(Kinds))]
    public async Task Turns_put_and_delete_with_the_document(string kind)
    {
        var (s, _) = Make(kind);
        await s.WriteAsync(Create("g1"), default);
        await s.WriteAsync(new GameWrite("g1", 1, "{\"name\":\"a\"}", "a", 5, new TurnChange.Put("001-0", "{\"round\":1,\"idx\":0}")), default);
        await s.WriteAsync(new GameWrite("g1", 2, "{\"name\":\"a\"}", "a", 5, new TurnChange.Put("001-1", "{\"round\":1,\"idx\":1}")), default);
        var r = await s.WriteAsync(new GameWrite("g1", 3, "{\"name\":\"undone\"}", "a", 5, new TurnChange.Delete("001-1")), default);
        Assert.Equal(4, r.Rev);
        var snap = await s.GetAsync("g1", default);
        Assert.Equal(["001-0"], snap!.Turns.Keys);
        Assert.Contains("undone", snap.Doc);
    }

    [Theory, MemberData(nameof(Kinds))]
    public async Task Delete_removes_everything(string kind)
    {
        var (s, fake) = Make(kind);
        await s.WriteAsync(Create("g1"), default);
        await s.WriteAsync(new GameWrite("g1", 1, "{}", "a", 5, new TurnChange.Put("001-0", "{}")), default);
        Assert.True(await s.DeleteAsync("g1", default));
        Assert.False(await s.DeleteAsync("g1", default));
        Assert.Null(await s.GetAsync("g1", default));
        Assert.Empty(await s.ListAsync(default));
        if (fake != null) { Assert.Empty(fake.Strings); Assert.Empty(fake.Hashes); }
        // A new game with the same id starts again at revision 1.
        Assert.Equal(1, (await s.WriteAsync(Create("g1"), default)).Rev);
    }

    [Fact]
    public async Task Upstash_reads_games_written_by_the_old_Vercel_app()
    {
        var (s, fake) = Make("upstash");
        // The old app's keys: no rev:{id}, so the revision is 0.
        fake!.Strings["game:gold"] = """{"name":"Old game","createdAt":7,"cur":{"round":2,"idx":3}}""";
        fake.Hashes["turns:gold"] = new() { ["001-0"] = """{"round":1,"idx":0}""" };
        fake.Hashes["games"] = new() { ["gold"] = """{"name":"Old game","createdAt":7}""" };
        var snap = await s.GetAsync("gold", default);
        Assert.Equal(0, snap!.Rev);
        Assert.Equal(["001-0"], snap.Turns.Keys);
        Assert.Equal([new GameSummary("gold", "Old game", 7)], await s.ListAsync(default));
        Assert.Equal(new WriteResult(WriteStatus.Ok, 1), await s.WriteAsync(new GameWrite("gold", 0, "{}", "Old game", 7, new TurnChange.None()), default));
    }

    [Fact]
    public async Task Upstash_errors_become_StorageUnavailable()
    {
        var http = new HttpClient(new FakeUpstash());
        UpstashGameStore.Configure(http, "https://fake.upstash.io", "wrong-token");
        await Assert.ThrowsAsync<StorageUnavailableException>(() => new UpstashGameStore(http).ListAsync(default));
    }

    [Fact]
    public async Task Cache_serves_repeat_reads_and_refreshes_after_writes()
    {
        var (inner, fake) = Make("upstash");
        var clock = new FakeTimeProvider();
        var s = new CachingGameStore(inner, TimeSpan.FromSeconds(1), clock);
        await s.WriteAsync(Create("g1"), default);
        var before = fake!.Requests;
        for (var i = 0; i < 5; i++) await s.GetAsync("g1", default);
        Assert.Equal(before + 1, fake.Requests);
        await s.WriteAsync(new GameWrite("g1", 1, "{\"name\":\"new\"}", "new", 5, new TurnChange.None()), default);
        Assert.Contains("new", (await s.GetAsync("g1", default))!.Doc);
        clock.Advance(TimeSpan.FromSeconds(2));
        var n = fake.Requests;
        await s.GetAsync("g1", default);
        Assert.Equal(n + 1, fake.Requests);
    }

    [Theory, MemberData(nameof(Kinds))]
    public async Task Key_values_and_counters(string kind)
    {
        var (s, fake) = Make(kind);
        var kv = (IKeyValueStore)s;
        Assert.Null(await kv.GetAsync("rules:book", default));
        await kv.SetAsync("rules:book", "{\"title\":\"x\"}", default);
        Assert.Equal("{\"title\":\"x\"}", await kv.GetAsync("rules:book", default));
        Assert.Empty(await s.ListAsync(default)); // not mistaken for a game
        await kv.DeleteAsync("rules:book", default);
        Assert.Null(await kv.GetAsync("rules:book", default));

        Assert.Equal(1, await kv.IncrementAsync("n", TimeSpan.FromHours(1), default));
        Assert.Equal(2, await kv.IncrementAsync("n", TimeSpan.FromHours(1), default));
        if (fake != null) Assert.Equal(3600, fake.Expiries["n"]);
    }

    [Fact]
    public async Task File_counters_expire()
    {
        var clock = new FakeTimeProvider();
        IKeyValueStore kv = new FileGameStore(_dir, clock);
        await kv.IncrementAsync("n", TimeSpan.FromMinutes(1), default);
        Assert.Equal(2, await kv.IncrementAsync("n", TimeSpan.FromMinutes(1), default));
        clock.Advance(TimeSpan.FromMinutes(2));
        Assert.Equal(1, await kv.IncrementAsync("n", TimeSpan.FromMinutes(1), default));
    }
}
