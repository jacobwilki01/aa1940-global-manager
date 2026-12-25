using System.Security.Cryptography;
using System.Text;
using Aa40.Api.Api;
using Aa40.Api.Storage;
using Microsoft.AspNetCore.Mvc;

namespace Aa40.Api.Rules;

/// <summary>
/// The rules assistant API.
///   GET    /api/rules        public: is the assistant ready, and which rulebook is loaded
///   PUT    /api/rules        admin: upload the rulebook text (pages extracted from the admin's PDF in the browser)
///   DELETE /api/rules        admin: remove it
///   POST   /api/rules/ask    public: ask a question (rate limited per address and per day)
/// </summary>
public static class RulesEndpoints
{
    public const int MaxQuestion = 500;
    public const int MaxPages = 600;
    public const int MaxChars = 1_500_000;
    public const int MaxPageChars = 40_000;

    public sealed record PageBody(int Number, string? Text);
    public sealed record UploadBody(string? Title, List<PageBody>? Pages);
    public sealed record AskBody(string? Question);

    private static int Limit(IConfiguration cfg, string name, int fallback) =>
        int.TryParse(cfg[name], out var v) && v >= 0 ? v : fallback;

    public static int PerHour(IConfiguration cfg) => Limit(cfg, "RULES_PER_IP_PER_HOUR", 20);
    public static int PerDay(IConfiguration cfg) => Limit(cfg, "RULES_PER_DAY", 200);

    public static void MapRulesApi(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/rules", async (RulebookStore books, IRulesAssistant ai, IConfiguration cfg, CancellationToken ct) =>
        {
            var b = await books.GetAsync(ct);
            return Results.Json(new
            {
                ready = b != null && ai.Configured,
                configured = ai.Configured,
                book = b == null ? null : new { title = b.Title, pages = b.Pages.Count, chars = b.Chars, uploadedAt = b.UploadedAt },
                perHour = PerHour(cfg),
                perDay = PerDay(cfg),
                maxQuestion = MaxQuestion,
            });
        });

        var admin = app.MapGroup("/api/rules").AddEndpointFilter(AdminAuth.Filter);

        admin.MapPut("", async (UploadBody body, RulebookStore books, TimeProvider clock, CancellationToken ct) =>
        {
            var title = (body.Title ?? "").Trim();
            if (title.Length == 0) title = "Axis & Allies Global 1940 Second Edition rulebook";
            if (title.Length > 100) return Errors.Of(400, "Title is too long (100 characters at most).");
            var pages = (body.Pages ?? [])
                .Select(p => new RulebookPage(p.Number, Clean(p.Text ?? "")))
                .Where(p => p.Text.Length > 0).ToList();
            if (pages.Count == 0) return Errors.Of(400, "No text found. If the PDF is scanned images, it has no text to read.");
            if (pages.Count > MaxPages) return Errors.Of(413, $"Too many pages ({MaxPages} at most).");
            if (pages.Any(p => p.Text.Length > MaxPageChars)) return Errors.Of(413, $"A page has more than {MaxPageChars} characters.");
            var book = new Rulebook(title, pages, clock.GetUtcNow().ToUnixTimeMilliseconds());
            if (book.Chars > MaxChars) return Errors.Of(413, $"The text is too long ({MaxChars:N0} characters at most).");
            await books.SaveAsync(book, ct);
            return Results.Json(new { title = book.Title, pages = book.Pages.Count, chars = book.Chars, uploadedAt = book.UploadedAt });
        }).WithMetadata(new RequestSizeLimitAttribute(4_000_000)); // under Vercel's 4.5 MB request limit

        admin.MapDelete("", async (RulebookStore books, CancellationToken ct) =>
        {
            await books.DeleteAsync(ct);
            return Results.NoContent();
        });

        app.MapPost("/api/rules/ask", async (AskBody body, HttpContext http, RulebookStore books, IRulesAssistant ai,
            IKeyValueStore kv, IConfiguration cfg, TimeProvider clock, CancellationToken ct) =>
        {
            var q = Clean(body.Question ?? "");
            if (q.Length < 3) return Errors.Of(400, "Type a question about the rules.");
            if (q.Length > MaxQuestion) return Errors.Of(400, $"Keep the question under {MaxQuestion} characters.");
            if (!ai.Configured) return Errors.Of(503, "The rules assistant isn't set up yet (the server needs ANTHROPIC_API_KEY).");
            var book = await books.GetAsync(ct);
            if (book == null) return Errors.Of(409, "No rulebook has been uploaded yet. The admin can add one in Settings.");

            // Count the question before calling Claude, so a burst can't get past the limits.
            var now = clock.GetUtcNow();
            var who = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(http.Connection.RemoteIpAddress?.ToString() ?? "?")))[..16];
            var hourKey = $"rules:n:ip:{who}:{now:yyyyMMddHH}";
            var dayKey = $"rules:n:day:{now:yyyyMMdd}";
            if (await kv.IncrementAsync(hourKey, TimeSpan.FromHours(1), ct) > PerHour(cfg))
                return Errors.Of(429, "That's a lot of questions from this device. Try again in an hour.");
            if (await kv.IncrementAsync(dayKey, TimeSpan.FromDays(2), ct) > PerDay(cfg))
                return Errors.Of(429, "The rules assistant has reached today's question limit. Try again tomorrow.");

            try
            {
                var reply = await ai.AskAsync(q, book, ct);
                return Results.Json(new
                {
                    answered = reply.Answered,
                    segments = reply.Segments.Select(s => new { text = s.Text, citations = s.Citations.Select(c => new { page = c.Page, quote = c.Quote }) }),
                });
            }
            catch (RulesAssistantUnavailableException e)
            {
                return Errors.Of(503, e.Message);
            }
        });
    }

    /// <summary>Drop control characters (keeping line breaks and tabs) and trim.</summary>
    internal static string Clean(string s)
    {
        var sb = new StringBuilder(s.Length);
        foreach (var ch in s) if (!char.IsControl(ch) || ch is '\n' or '\t') sb.Append(ch);
        return sb.ToString().Trim();
    }
}
