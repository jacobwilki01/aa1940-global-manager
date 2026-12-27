// Live updates for a game: listens to the server's event stream (GET /api/games/{id}/events) so a change made on
// the admin panel shows up on every screen within a moment, and falls back to polling when the stream can't get
// through (an old proxy, a flaky connection).
//
// To keep the server from staying busy all day:
// - a hidden tab (phone locked, tab in the background) closes its stream and catches up the moment it's shown;
// - after an hour with no changes the stream stops and a slow poll takes over until the next change.
import { publicApi } from "./api";
import type { GameState } from "./types";

const BASE: string = import.meta.env.VITE_API_BASE ?? "";

export type LiveStatus = "connecting" | "live" | "polling" | "idle" | "offline" | "gone";

export interface WatchOptions {
  /** The revision this screen already has (so an unchanged game isn't sent again). */
  knownRev: () => number | undefined;
  /** A newer copy of the game. */
  onState: (s: GameState) => void;
  onStatus?: (s: LiveStatus, detail?: string) => void;
  /** Overridable for tests. */
  timing?: Partial<typeof TIMING>;
}

export const TIMING = {
  firstEventMs: 8000,      // no first event by then: the stream isn't getting through
  pollMs: 3000,            // polling when the stream doesn't work
  retryStreamMs: 60_000,   // how long to poll before trying the stream again
  idleAfterMs: 60 * 60_000,// stop streaming after this long without a change...
  idlePollMs: 10_000,      // ...and poll this often instead
};

/** Watch a game until the returned function is called. */
export function watchGame(id: string, opts: WatchOptions): () => void {
  const t = { ...TIMING, ...opts.timing };
  let stopped = false, abort: AbortController | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  let lastChange = Date.now(), runId = 0;
  const status = (s: LiveStatus, d?: string) => opts.onStatus?.(s, d);
  const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

  const take = (s: GameState) => {
    const known = opts.knownRev();
    if (known === undefined || s.rev > known) { lastChange = Date.now(); opts.onState(s); }
  };

  const pollOnce = async () => {
    try {
      const s = await publicApi.getGame(id, opts.knownRev());
      if (s) take(s);
      return true;
    } catch (e) {
      if ((e as { status?: number }).status === 404) { status("gone"); stopped = true; }
      else status("offline", (e as Error).message);
      return false;
    }
  };

  /** Runs the stream until it ends. Resolves true if it delivered its first event (so streaming works). */
  const stream = async (): Promise<boolean> => {
    abort = new AbortController();
    const ctl = abort;
    let gotFirst = false;
    const firstTimer = setTimeout(() => { if (!gotFirst) ctl.abort(); }, t.firstEventMs);
    try {
      const known = opts.knownRev();
      const r = await fetch(`${BASE}/api/games/${encodeURIComponent(id)}/events${known !== undefined ? "?rev=" + known : ""}`,
        { headers: { Accept: "text/event-stream" }, cache: "no-store", signal: ctl.signal });
      if (r.status === 404) { status("gone"); stopped = true; return true; }
      if (!r.ok || !r.body) return false;
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let end: number;
        while ((end = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, end); buf = buf.slice(end + 2);
          let evt = "message", data = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) evt = line.slice(6).trim();
            else if (line.startsWith("data:")) data += (data ? "\n" : "") + line.slice(line.startsWith("data: ") ? 6 : 5);
          }
          if (evt === "state" || evt === "hello") {
            if (!gotFirst) { gotFirst = true; status("live"); }
            if (evt === "state") take(JSON.parse(data) as GameState);
          } else if (evt === "gone") { status("gone"); stopped = true; return true; }
        }
        if (Date.now() - lastChange > t.idleAfterMs) break;
      }
      return gotFirst;
    } catch {
      return gotFirst;
    } finally {
      clearTimeout(firstTimer);
      if (abort === ctl) abort = null;
    }
  };

  let wake: () => void = () => {};
  const sleep = (ms: number) => new Promise<void>((res) => { timer = setTimeout(res, ms); wake = () => { clearTimeout(timer); res(); }; });

  const loop = async (run: number) => {
    let failures = 0;
    while (!stopped && run === runId) {
      if (!visible()) return; // resumes on visibilitychange
      if (Date.now() - lastChange > t.idleAfterMs) {
        status("idle");
        await pollOnce();
        if (Date.now() - lastChange > t.idleAfterMs) { await sleep(t.idlePollMs); continue; }
      }
      status("connecting");
      const worked = await stream();
      if (stopped || run !== runId) return;
      if (worked) { failures = 0; continue; } // the server closed it on schedule: reconnect at once
      // The stream doesn't work right now: poll for a while, then try it again.
      failures++;
      status("polling");
      const until = Date.now() + Math.min(t.retryStreamMs * failures, 5 * 60_000);
      while (!stopped && run === runId && visible() && Date.now() < until) {
        await pollOnce();
        await sleep(t.pollMs);
      }
    }
  };

  const restart = () => {
    runId++;
    abort?.abort();
    wake();
    if (!stopped && visible()) { void pollOnce(); void loop(runId); }
  };

  const onVis = () => {
    if (visible()) { lastChange = Math.max(lastChange, Date.now() - t.idleAfterMs / 2); restart(); }
    else { runId++; abort?.abort(); wake(); }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  // Load at once by plain GET too, so the first paint doesn't wait on the stream.
  void pollOnce();
  void loop(runId);

  return () => {
    stopped = true; runId++;
    abort?.abort(); wake();
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
  };
}
