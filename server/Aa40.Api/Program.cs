using Aa40.Api.Api;
using Aa40.Api.Rules;
using Aa40.Api.Storage;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Net.Http.Headers;

var builder = WebApplication.CreateBuilder(args);

// Container hosts (Vercel, Render, Cloud Run...) say which port to listen on through PORT.
var port = Environment.GetEnvironmentVariable("PORT");
if (!string.IsNullOrEmpty(port)) builder.WebHost.UseUrls($"http://0.0.0.0:{port}");
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 1_000_000);

builder.Services.AddProblemDetails();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<AdminAuth>();
builder.Services.AddGameStore();
builder.Services.AddSingleton<RulebookStore>();
builder.Services.AddSingleton<IRulesAssistant, ClaudeRulesAssistant>();

// Behind the host's proxy: take the client address from X-Forwarded-For (used to rate-limit wrong passwords).
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownIPNetworks.Clear();
    o.KnownProxies.Clear();
});

// Only needed when the frontends are hosted on a different origin from the API.
var origins = (builder.Configuration["ALLOWED_ORIGINS"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
if (origins.Length > 0)
    builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(origins)
        .WithHeaders("Content-Type", AdminAuth.Header, "If-Match", "If-None-Match")
        .WithMethods("GET", "POST", "PUT", "DELETE").WithExposedHeaders("ETag")));

var app = builder.Build();

app.UseForwardedHeaders();
app.UseExceptionHandler(e => e.Run(async ctx =>
{
    var ex = ctx.Features.Get<IExceptionHandlerFeature>()?.Error; // already logged by the middleware
    var (status, msg) = ex switch
    {
        BadHttpRequestException b => (b.StatusCode, "Bad request: " + b.Message),
        StorageUnavailableException => (503, "Storage is unavailable right now. Try again in a moment."),
        _ => (500, "Something went wrong on the server."),
    };
    ctx.Response.StatusCode = status;
    await ctx.Response.WriteAsJsonAsync(new { error = msg });
}));

// The two React builds: the player panel at /, the admin panel at /admin/ (see the Dockerfile).
// Redirects run before routing so "/admin" never captures "/admin/".
app.Use(async (ctx, next) =>
{
    var path = ctx.Request.Path.Value;
    if (path is "/admin" or "/admin.html") { ctx.Response.Redirect("/admin/"); return; } // admin.html: the old Vercel app's link
    await next();
});
app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = c =>
    {
        // Vite fingerprints everything under assets/, so it can be cached forever; pages must always be fresh.
        c.Context.Response.Headers[HeaderNames.CacheControl] = c.Context.Request.Path.Value!.Contains("/assets/")
            ? "public, max-age=31536000, immutable" : "no-cache";
    },
});
app.UseRouting();
if (origins.Length > 0) app.UseCors();
app.MapRulesApi();
app.MapGameApi();
app.MapFallbackToFile("/admin/{*path:nonfile}", "admin/index.html");
app.MapFallbackToFile("index.html");

var store = app.Services.GetRequiredService<IGameStore>();
app.Logger.LogInformation("Storage: {Kind}. Admin password {State}.", store.Kind,
    app.Services.GetRequiredService<AdminAuth>().Configured ? "is set" : "is NOT set: writes are disabled until ADMIN_PASSWORD is set");
if (store.Kind == "file" && !app.Environment.IsDevelopment())
    app.Logger.LogWarning("Using file storage. On container hosts the disk is wiped on every deploy: set KV_REST_API_URL and KV_REST_API_TOKEN for Upstash Redis.");

app.Logger.LogInformation("Rules assistant: {State}.", app.Services.GetRequiredService<IRulesAssistant>().Configured
    ? "on" : "off (set ANTHROPIC_API_KEY to turn it on)");

app.Run();

/// <summary>Exposed for the integration tests.</summary>
public partial class Program;
