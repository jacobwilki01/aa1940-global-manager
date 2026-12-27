import { useEffect, useRef, useState } from "react";
import {
  ECON, POWERS, TECH, elapsedMs, fmt, limitSec, normalize, penaltiesOff, penaltyFor, publicApi, liveText, techOf, turnId, useGameFeed, useNow,
  type GameState,
} from "@aa40/shared";

/**
 * /display: a full-screen clock for an external monitor or TV at the table.
 * Who is playing, the time left, and who is next. No controls: the admin panel runs the game.
 */
export default function Display() {
  const [gid, setGid] = useState<string | null>(() => new URLSearchParams(location.search).get("game"));
  const [state, setState] = useState<GameState | null>(null);
  const [err, setErr] = useState("");
  const now = useNow(200);

  useEffect(() => {
    if (gid) return;
    publicApi.listGames().then((l) => (l.length ? setGid(l[0].id) : setErr("No games yet."))).catch((e) => setErr(e.message));
  }, [gid]);

  const live = useGameFeed(gid, () => (state?.id === gid ? state.rev : undefined), (next) => { normalize(next.doc); setState(next); });
  // Only worth showing on the big screen when something is wrong.
  const warn = live.s === "offline" || live.s === "gone" ? liveText(live) : "";

  useWakeLock();
  const idleMouse = useIdleMouse();

  if (!state) return <div className="disp"><div className="d-wait">{err || "Loading…"}</div></div>;

  const { doc, turns } = state, c = doc.cur, s = doc.settings, p = POWERS[c.idx], color = ECON[p.econ[0]].color;
  const lim = limitSec(s, p.id, c.round, c.toBonus), used = elapsedMs(c, now) / 1000, left = lim - used, over = Math.max(0, -left);
  const idle = c.status === "idle", off = penaltiesOff(doc), pen = penaltyFor(s, over, off);
  const graceLeft = Math.ceil(s.grace - over);
  const status = idle ? "Waiting to start"
    : c.status === "pause" ? "Paused for dice"
    : left >= 0 ? (c.toBonus ? `Timeout taken: +${s.tolen} min` : "")
    : off ? "Over time · penalties off"
    : over <= s.grace ? `Over time · ${graceLeft} s grace` : `Over time · −${pen} IPC`;
  const nextIdx = (c.idx + 1) % POWERS.length, next = POWERS[nextIdx];
  const nextRound = c.idx + 1 >= POWERS.length ? c.round + 1 : c.round;
  const techs = techOf(doc, p.id);
  const level = idle || left > 60 ? "" : left > 0 ? " warn" : over > s.grace && !off ? " pen" : " over";

  return (
    <div className={"disp" + level + (idleMouse ? " hide-cursor" : "")} style={{ ["--pc" as string]: color }}>
      <div className="d-top">
        <span>Round {c.round}</span>
        <span>{doc.name}</span>
        <span>{ECON[p.econ[0]].side}</span>
      </div>
      <div className="d-main">
        <div className="d-label">Now playing</div>
        <h1 className="d-power" data-testid="d-power">{p.name}</h1>
        <div className="d-time" data-testid="d-time">{fmt(idle ? lim : left)}</div>
        <div className="d-track"><i style={{ width: (idle ? 0 : Math.min(100, (used / lim) * 100)) + "%" }} /></div>
        <div className="d-status" data-testid="d-status">{status || "\u00a0"}</div>
        {techs.length > 0 && <div className="d-tech">Breakthroughs: {techs.map((b) => TECH[b.id].name).join(" · ")}</div>}
      </div>
      <div className="d-next" style={{ ["--nc" as string]: ECON[next.econ[0]].color }}>
        <span className="d-label">Next{nextRound !== c.round ? ` (round ${nextRound})` : ""}</span>
        <b data-testid="d-next">{next.name}</b>
      </div>
      <div className="d-order">
        {POWERS.map((pw, i) => {
          const done = !!turns[turnId(c.round, i)];
          return (
            <span key={pw.id} className={(i === c.idx ? "now" : "") + (done ? " done" : "")} style={{ ["--oc" as string]: ECON[pw.econ[0]].color }}>
              {pw.name}
            </span>
          );
        })}
      </div>
      <button type="button" className="d-fs" onClick={toggleFullscreen}>Full screen</button>
      {(err || warn) && <div className="d-err">{err || warn}</div>}
      <div className={"d-live " + live.s} title={liveText(live)} aria-label={liveText(live)} data-testid="d-live" />
    </div>
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => { /* not allowed */ });
}

/** Keep the monitor from going to sleep while the page is showing. */
function useWakeLock() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const get = async () => {
      try { lock = await (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<typeof lock> } }).wakeLock?.request("screen") ?? null; }
      catch { /* not supported or not allowed */ }
    };
    const onVis = () => { if (document.visibilityState === "visible") get(); };
    get();
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); lock?.release().catch(() => {}); };
  }, []);
}

/** True after 3 s without mouse movement: hides the cursor and the full-screen button. */
function useIdleMouse() {
  const [idle, setIdle] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const move = () => { setIdle(false); clearTimeout(t.current); t.current = setTimeout(() => setIdle(true), 3000); };
    move();
    window.addEventListener("mousemove", move);
    return () => { window.removeEventListener("mousemove", move); clearTimeout(t.current); };
  }, []);
  return idle;
}
