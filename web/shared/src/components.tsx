import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ECON, ECON_IDS, POWERS, TECH, fmt, techOf, type TechId } from "./rules";
import { watchGame, type LiveStatus } from "./live";
import type { EconId, GameDoc, GameState, PowerId, TurnRecord } from "./types";

/** Re-render on an interval (for the running clock). */
export function useNow(ms = 250) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** Run fn now and every ms while the component is mounted; fn sees the latest props via a ref. */
export function usePoll(fn: () => void | Promise<void>, ms: number, deps: unknown[]) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout>;
    const loop = async () => { try { await ref.current(); } finally { if (!stop) timer = setTimeout(loop, ms); } };
    loop();
    return () => { stop = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/**
 * Keeps a screen's copy of a game current through the server's event stream (see live.ts).
 * onState gets each newer copy; the returned status says whether updates are instant ("live") or polled.
 */
export function useGameFeed(gid: string | null, knownRev: () => number | undefined, onState: (s: GameState) => void) {
  const [status, setStatus] = useState<{ s: LiveStatus; detail?: string }>({ s: "connecting" });
  const rev = useRef(knownRev), apply = useRef(onState);
  rev.current = knownRev; apply.current = onState;
  useEffect(() => {
    if (!gid) return;
    setStatus({ s: "connecting" });
    return watchGame(gid, {
      knownRev: () => rev.current(),
      onState: (st) => apply.current(st),
      onStatus: (s, detail) => setStatus({ s, detail }),
    });
  }, [gid]);
  return status;
}

/** One line for a status bar. */
export const liveText = (st: { s: LiveStatus; detail?: string }) => ({
  connecting: "Connecting…",
  live: "Live: updates instantly",
  polling: "Live: checking every few seconds (instant updates aren't getting through)",
  idle: "Quiet for an hour: checking every 10 s",
  offline: "Can't reach the server" + (st.detail ? ": " + st.detail : ""),
  gone: "This game was deleted.",
})[st.s];

function useWidth<T extends Element>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width || 600));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Income per round (territories + objectives − penalties) for every economy. */
export function IncomeChart({ turns, highlight, height = 260 }: { turns: Record<string, TurnRecord>; highlight?: EconId; height?: number }) {
  const [ref, W] = useWidth<SVGSVGElement>();
  const H = height, m = { l: 34, r: 10, t: 10, b: 26 };
  const series: Partial<Record<EconId, [number, number][]>> = {};
  let maxR = 1, maxV = 10;
  for (const t of Object.values(turns)) for (const [e, v] of Object.entries(t.econ) as [EconId, NonNullable<TurnRecord["econ"][EconId]>][]) {
    if (!ECON[e]) continue;
    const y = v.income + v.objectives - v.penalty;
    (series[e] ??= []).push([t.round, y]);
    maxR = Math.max(maxR, t.round); maxV = Math.max(maxV, y);
  }
  const x = (r: number) => m.l + (maxR === 1 ? (W - m.l - m.r) / 2 : ((r - 1) / (maxR - 1)) * (W - m.l - m.r));
  const y = (v: number) => H - m.b - (v / maxV) * (H - m.t - m.b);
  const step = Math.max(10, Math.ceil(maxV / 4 / 10) * 10);
  const grid: number[] = []; for (let v = 0; v <= maxV; v += step) grid.push(v);
  const rounds = Array.from({ length: maxR }, (_, i) => i + 1);
  const keys = ECON_IDS.filter((e) => series[e]);
  return (
    <>
      <svg ref={ref} className="chart" style={{ height: H }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Income per round by economy">
        {grid.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke="currentColor" opacity=".12" />
            <text x={m.l - 6} y={y(v) + 4} fontSize="11" textAnchor="end" fill="currentColor" opacity=".6">{v}</text>
          </g>
        ))}
        {rounds.map((r) => <text key={r} x={x(r)} y={H - 8} fontSize="11" textAnchor="middle" fill="currentColor" opacity=".6">R{r}</text>)}
        {keys.map((e) => {
          const pts = series[e]!.sort((a, b) => a[0] - b[0]);
          return (
            <g key={e}>
              <polyline fill="none" stroke={ECON[e].color} strokeWidth={highlight ? (e === highlight ? 4 : 2) : 2.5} points={pts.map(([r, v]) => `${x(r)},${y(v)}`).join(" ")} />
              {pts.map(([r, v]) => <circle key={r} cx={x(r)} cy={y(v)} r={3.5} fill={ECON[e].color} />)}
            </g>
          );
        })}
      </svg>
      <div className="legend">{keys.map((e) => <span key={e} style={{ ["--c" as string]: ECON[e].color }}>{ECON[e].name}</span>)}</div>
    </>
  );
}

/** Turn history for one economy. The admin ledger adds time and note columns. */
export function HistoryTable({ turns, econ, detailed = false }: { turns: Record<string, TurnRecord>; econ: EconId; detailed?: boolean }) {
  const rows = Object.entries(turns).sort(([a], [b]) => (a < b ? -1 : 1)).filter(([, t]) => t.econ?.[econ]).map(([id, t]) => ({ id, t, r: t.econ[econ]! }));
  if (!rows.length) return <p className="note">No saved turns for this economy yet.</p>;
  return (
    <div className="scroll">
      <table>
        <thead><tr><th>Round</th><th>Bank before</th><th>Spent</th><th>Bought</th><th>Income</th><th>Territories</th><th>Objectives</th><th>Penalty</th><th>Convoys</th><th>Other</th><th>Bank after</th>{detailed && <><th>Time</th><th>Note</th></>}</tr></thead>
        <tbody>
          {rows.map(({ id, t, r }) => (
            <tr key={id}>
              <td>{t.round}{r.capital === false ? " (no capital)" : ""}</td>
              <td>{r.before}</td>
              <td>{r.spent}</td>
              <td className="wrapc">{Object.entries(r.buy || {}).map(([u, n]) => `${n} ${u}`).join(", ")}</td>
              <td>{r.income}</td>
              <td className="wrapc">{[...(r.captured || []).map((x) => "+" + x), ...(r.lost || []).map((x) => "−" + x)].join(", ")}</td>
              <td>{r.objectives}</td>
              <td className={r.penalty ? "neg" : ""}>{r.penalty ? "−" + r.penalty : 0}{t.penaltyOff ? " (waived)" : ""}</td>
              <td className={r.convoy ? "neg" : ""}>{r.convoy ? "−" + r.convoy : 0}</td>
              <td>{r.adj}</td>
              <td><b>{r.after}</b></td>
              {detailed && <><td>{fmt(t.used)} / {fmt(t.limit)}</td><td style={{ textAlign: "left" }}>{r.note || ""}</td></>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every convoy disruption recorded in the game, newest first; optionally only those involving one economy. */
export function ConvoyLog({ turns, econ }: { turns: Record<string, TurnRecord>; econ?: EconId }) {
  const rows = Object.keys(turns).sort().reverse().flatMap((k) => (turns[k].convoys ?? []).map((c, i) => ({ key: k + i, t: turns[k], c })))
    .filter(({ t, c }) => !econ || c.victim === econ || POWERS[t.idx].econ.includes(econ));
  if (!rows.length) return <p className="note">No convoy disruption recorded{econ ? ` involving ${ECON[econ].name}` : ""}.</p>;
  return (
    <div className="scroll">
      <table>
        <thead><tr><th>Round</th><th>Recorded on</th><th>Sea zone</th><th>Lost by</th><th>IPC</th></tr></thead>
        <tbody>
          {rows.map(({ key, t, c }) => (
            <tr key={key}><td>{t.round}</td><td>{POWERS[t.idx].name}'s turn</td><td>SZ {c.zone}</td><td>{ECON[c.victim].name}</td><td className="neg">−{c.ipc}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Breakthroughs per power; onRemove adds a remove button (admin). */
export function TechList({ doc, onRemove }: { doc: GameDoc | undefined; onRemove?: (pid: PowerId, id: TechId) => void }) {
  const any = POWERS.some((p) => techOf(doc, p.id).length);
  if (!any) return <p className="note">No breakthroughs yet.</p>;
  return (
    <div className="techs">
      {POWERS.filter((p) => techOf(doc, p.id).length).map((p) => (
        <div key={p.id} className="tech" style={{ borderLeftColor: ECON[p.econ[0]].color }}>
          <b>{p.name}</b>
          <ul>
            {techOf(doc, p.id).map((b) => (
              <li key={b.id}>
                <span>{TECH[b.id].name} <small className="note">{TECH[b.id].chart} · round {b.round}</small></span>
                {onRemove && <button type="button" className="mini" aria-label={`Remove ${TECH[b.id].name} from ${p.name}`} onClick={() => onRemove(p.id, b.id)}>Remove</button>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
