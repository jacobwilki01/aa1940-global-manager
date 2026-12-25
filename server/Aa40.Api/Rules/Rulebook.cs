using System.Text.Json;
using Aa40.Api.Storage;

namespace Aa40.Api.Rules;

/// <summary>One page of rulebook text, numbered as in the PDF it came from.</summary>
public sealed record RulebookPage(int Number, string Text);

/// <summary>The rulebook text the admin uploaded (extracted from their own PDF in the browser).</summary>
public sealed record Rulebook(string Title, IReadOnlyList<RulebookPage> Pages, long UploadedAt)
{
    public int Chars => Pages.Sum(p => p.Text.Length);
}

/// <summary>Loads and saves the rulebook, keeping the last copy read in memory.</summary>
public sealed class RulebookStore(IKeyValueStore kv)
{
    public const string Key = "rules:book";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private Rulebook? _cached;
    private string? _cachedJson;

    public async Task<Rulebook?> GetAsync(CancellationToken ct)
    {
        var json = await kv.GetAsync(Key, ct);
        if (json == null) return null;
        if (json == _cachedJson) return _cached;
        var book = JsonSerializer.Deserialize<Rulebook>(json, Json);
        (_cached, _cachedJson) = (book, json);
        return book;
    }

    public Task SaveAsync(Rulebook book, CancellationToken ct) => kv.SetAsync(Key, JsonSerializer.Serialize(book, Json), ct);

    public Task DeleteAsync(CancellationToken ct) => kv.DeleteAsync(Key, ct);
}
