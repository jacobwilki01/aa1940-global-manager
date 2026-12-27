import { afterEach, describe, expect, it, vi } from "vitest";
import { watchGame, type LiveStatus } from "../src/live";
import type { GameState } from "../src/types";

const game = (rev: number) => ({ id: "g1", rev, doc: { name: "G" }, turns: {} }) as unknown as GameState;
const json = (body: unknown, status = 200, rev = 0) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ETag: `"${rev}"` } });
const sse = (text: string) => new Response(new ReadableStream({
  start(c) { c.enqueue(new TextEncoder().encode(text)); }, // stays open, like the server's stream
}), { headers: { "Content-Type": "text/event-stream" } });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => vi.unstubAllGlobals());

describe("live feed", () => {
  it("takes states from the stream, only when newer", async () => {
    const got: number[] = [], statuses: LiveStatus[] = [];
    let rev: number | undefined;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("/events")
      ? sse(`retry: 2000\n: pad\n\nid: 3\nevent: state\ndata: ${JSON.stringify(game(3))}\n\nevent: state\ndata: ${JSON.stringify(game(2))}\n\n`)
      : json(game(1), 200, 1)));
    const stop = watchGame("g1", { knownRev: () => rev, onState: (s) => { rev = s.rev; got.push(s.rev); }, onStatus: (s) => statuses.push(s) });
    await wait(50);
    stop();
    // Whichever of the plain GET (rev 1) and the stream answers first, revisions only move forward and 2 is ignored.
    expect(got.at(-1)).toBe(3);
    expect(got).not.toContain(2);
    expect([...got].sort()).toEqual(got);
    expect(statuses).toContain("live");
  });

  it("falls back to polling when the stream doesn't get through", async () => {
    let rev = 1, calls = 0;
    const statuses: LiveStatus[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/events")) return new Response("nope", { status: 502 });
      calls++;
      return calls >= 3 ? json(game(2), 200, 2) : new Response(null, { status: 304, headers: { ETag: `"${rev}"` } });
    }));
    const seen: number[] = [];
    const stop = watchGame("g1", { knownRev: () => rev, onState: (s) => { rev = s.rev; seen.push(s.rev); }, onStatus: (s) => statuses.push(s),
      timing: { pollMs: 10, retryStreamMs: 10_000 } });
    await wait(100);
    stop();
    expect(statuses).toContain("polling");
    expect(seen).toEqual([2]);
  });

  it("closes the stream while the tab is hidden and catches up when shown", async () => {
    let hidden = false;
    vi.stubGlobal("document", Object.assign(new EventTarget(), { get visibilityState() { return hidden ? "hidden" : "visible"; } }));
    const aborted: boolean[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/events")) { init?.signal?.addEventListener("abort", () => aborted.push(true)); return sse("event: hello\ndata: {}\n\n"); }
      return new Response(null, { status: 304 });
    }));
    const stop = watchGame("g1", { knownRev: () => 1, onState: () => {} });
    await wait(20);
    hidden = true; document.dispatchEvent(new Event("visibilitychange"));
    expect(aborted.length).toBe(1);
    const before = (fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    hidden = false; document.dispatchEvent(new Event("visibilitychange"));
    await wait(20);
    expect((fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThanOrEqual(before + 2); // a GET and a new stream
    stop();
  });
});
