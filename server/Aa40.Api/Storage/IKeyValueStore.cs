namespace Aa40.Api.Storage;

/// <summary>
/// Small key-value storage next to the games: the uploaded rulebook text and the rules assistant's usage
/// counters. Same backend as the games (Upstash Redis or the data folder).
/// </summary>
public interface IKeyValueStore
{
    Task<string?> GetAsync(string key, CancellationToken ct);
    Task SetAsync(string key, string value, CancellationToken ct);
    Task DeleteAsync(string key, CancellationToken ct);
    /// <summary>Add one to a counter and return the new value. The counter expires ttl after it was first created.</summary>
    Task<long> IncrementAsync(string key, TimeSpan ttl, CancellationToken ct);
}
