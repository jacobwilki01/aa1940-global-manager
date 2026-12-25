namespace Aa40.Api.Storage;

/// <summary>One entry in the list of games.</summary>
public sealed record GameSummary(string Id, string Name, long CreatedAt);

/// <summary>A game as stored: its revision, the game document and every turn record, all as raw JSON.</summary>
public sealed record GameSnapshot(long Rev, string Doc, IReadOnlyDictionary<string, string> Turns);

/// <summary>What a write does to the turn records alongside replacing the document.</summary>
public abstract record TurnChange
{
    public sealed record None : TurnChange;
    public sealed record Put(string TurnId, string Json) : TurnChange;
    public sealed record Delete(string TurnId) : TurnChange;
}

/// <summary>
/// Replace a game's document (and optionally add or remove one turn record) in one atomic step.
/// <paramref name="ExpectedRev"/> null means "create: the game must not exist yet".
/// </summary>
public sealed record GameWrite(string Id, long? ExpectedRev, string DocJson, string Name, long CreatedAt, TurnChange Turn);

public enum WriteStatus { Ok, Conflict, NotFound, AlreadyExists }

public sealed record WriteResult(WriteStatus Status, long Rev);

/// <summary>The storage backend failed or couldn't be reached (the API answers 503).</summary>
public sealed class StorageUnavailableException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>
/// Game storage. Every write bumps the game's revision and is rejected if the caller's expected revision is
/// stale, so two admin devices can never silently overwrite each other.
/// </summary>
public interface IGameStore
{
    string Kind { get; }
    Task<IReadOnlyList<GameSummary>> ListAsync(CancellationToken ct);
    Task<GameSnapshot?> GetAsync(string id, CancellationToken ct);
    Task<WriteResult> WriteAsync(GameWrite write, CancellationToken ct);
    Task<bool> DeleteAsync(string id, CancellationToken ct);
}
