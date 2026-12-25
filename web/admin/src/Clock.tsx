import { useEffect, useRef, useState } from "react";
import {
  ECON, ECON_IDS, POWERS, TECH, TECH_CHARTS, TechList, currentPower, elapsedMs, fmt, lastTurnId, limitSec, penaltiesOff, penaltyFor,
  techOf, turnId, useNow,
  type Draft, type GameState, type PowerId, type TechId,
} from "@aa40/shared";
import type { useAdminGame } from "./useAdminGame";

type Game = ReturnType<typeof useAdminGame>;

let audio: AudioContext | null = null;
function beep(n: number) {
  try {
    audio ??= new AudioContext();
    for (let i = 0; i < n; i++) {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.3;
      o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      o.start(t); o.stop(t + 0.26);
    }
  } catch { /* no audio */ }
  try { navigator.vibrate?.(300); } catch { /* no vibration */ }
}

export function Clock({ state, game, onEnd, draft, setDraft }: { state: GameState; game: Game; onEnd: () => void; draft: Draft | null; setDraft: (d: Draft | null) => void }) {
  const now = useNow();
  const { doc, turns } = state, c = doc.cur, s = doc.settings, p = currentPower(doc), side = ECON[p.econ[0]].side;
  const lim = limitSec(s, p.id, c.round, c.toBonus), used = elapsedMs(c, now) / 1000, left = lim - used, over = Math.max(0, -left);
  const off = penaltiesOff(doc), pen = penaltyFor(s, over, off), st = c.status;
  const toLeft = s.tos - (c.toRound === c.round ? c.tosUsed[side] : 0);
  const last = lastTurnId(turns), lastT = last ? turns[last] : null;

  // Beep once when the limit passes, twice when grace runs out and penalties start.
  const lastCross = useRef(0);
  const cross = st === "run" && left < 0 ? (over > s.grace && !off ? 2 : 1) : 0;
  useEffect(() => { if (cross > lastCross.current) beep(cross); lastCross.current = cross; }, [cross]);

  let msg = st === "idle" ? `Limit ${fmt(lim)}. Press Start when ${p.name} begins.` : st === "pause" ? "Paused for dice. The clock isn't running." : "";
  if (st === "run") msg = left >= 0 ? `${fmt(left)} left.` : off ? `Over time by ${fmt(over)}. Penalties are off for this turn.`
    : over <= s.grace ? `Over time: ${Math.ceil(s.grace - over)} s of grace left.` : `Over time: penalty ${pen} IPC so far.`;
  if (c.toBonus) msg += ` Includes a ${s.tolen}-minute timeout.`;

  const start = () => {
    try { audio ??= new AudioContext(); } catch { /* no audio */ }
    game.mutate((d) => { d.cur = { ...d.cur, status: "run", startedAt: Date.now(), acc: 0, toBonus: 0, penOff: false }; });
  };
  const pause = () => game.mutate((d) => {
    if (d.cur.status === "run") { d.cur.acc += Date.now() - d.cur.startedAt; d.cur.status = "pause"; }
    else if (d.cur.status === "pause") { d.cur.status = "run"; d.cur.startedAt = Date.now(); }
  });
  const timeout = () => game.mutate((d) => {
    if (d.cur.toRound !== d.cur.round) { d.cur.toRound = d.cur.round; d.cur.tosUsed = { Axis: 0, Allies: 0 }; }
    d.cur.tosUsed[side]++; d.cur.toBonus = d.settings.tolen * 60;
  });
  const togglePen = () => {
    game.mutate((d) => { d.cur.penOff = !d.cur.penOff; });
    if (draft) setDraft({ ...draft, pen: penaltyFor(s, Math.max(0, draft.used - draft.lim), !off) });
  };
  const end = () => {
    if (st === "run") game.mutate((d) => { d.cur.acc += Date.now() - d.cur.startedAt; d.cur.status = "pause"; });
    onEnd();
  };
  const neverPen = !!s.nopen[p.id];
  // Back to 0:00 and stopped, as if the turn hadn't started; a timeout taken this turn is given back.
  const [confirmReset, setConfirmReset] = useState(false);
  const canReset = st !== "idle" || c.acc > 0 || c.toBonus > 0;
  const reset = () => {
    game.mutate((d) => {
      if (d.cur.toBonus && d.cur.toRound === d.cur.round) d.cur.tosUsed[side] = Math.max(0, d.cur.tosUsed[side] - 1);
      d.cur = { ...d.cur, status: "idle", acc: 0, startedAt: 0, toBonus: 0 };
    });
    setConfirmReset(false);
  };

  return (
    <section className="clock">
      <div className="face" style={{ ["--pc" as string]: ECON[p.econ[0]].color }}>
        <div className="who"><span>Round {c.round}</span><span>{side}</span></div>
        <h2>{p.name}</h2>
        <div className={"time" + (left < 0 ? " over" : "")} data-testid="time">{fmt(left)}</div>
        <div className={"track" + (left < 0 ? " over" : "")}><i style={{ width: Math.min(100, (used / lim) * 100) + "%" }} /></div>
        <div className="status" aria-live="polite">{msg}</div>
        {techOf(doc, p.id).length > 0 && (
          <div className="remind" data-testid="tech-remind">
            {p.name}'s breakthroughs: {techOf(doc, p.id).map((b) => TECH[b.id].name).join(", ")}.
          </div>
        )}
        <div className="ctrl">
          <button className="main" type="button" disabled={st !== "idle"} onClick={start}>{st === "idle" ? "Start turn" : "Running"}</button>
          <button type="button" disabled={st === "idle"} onClick={pause}>{st === "pause" ? "Resume" : "Pause for dice"}</button>
          <button type="button" disabled={st === "idle" || toLeft <= 0 || c.toBonus > 0} onClick={timeout}>Timeout ({Math.max(0, toLeft)} left)</button>
          <button type="button" disabled={st === "idle"} onClick={end}>End turn</button>
          <button type="button" disabled={!lastT || st !== "idle" || game.saving} onClick={() => last && game.undo(last)}>
            {lastT ? `Undo ${POWERS[lastT.idx].name}, round ${lastT.round}` : "Undo last turn"}
          </button>
          {confirmReset ? (
            <>
              <button type="button" className="del" onClick={reset}>Yes, reset to {fmt(limitSec(s, p.id, c.round, 0))}</button>
              <button type="button" onClick={() => setConfirmReset(false)}>Keep the time</button>
            </>
          ) : <button type="button" disabled={!canReset} onClick={() => setConfirmReset(true)}>Reset timer</button>}
          <button type="button" role="switch" aria-checked={!off} disabled={neverPen} onClick={togglePen} className={off ? "penoff" : ""}>
            {neverPen ? "Penalties off for " + p.name : off ? "Penalties off this turn" : "Penalties on"}
          </button>
        </div>
      </div>
      <div className="side">
        <div className="card"><h3>This round</h3>
          <div className="order">
            {POWERS.map((pw, i) => {
              const t = turns[turnId(c.round, i)];
              return (
                <div key={pw.id} className={i === c.idx ? "now" : ""}>
                  <span className="dot" style={{ background: ECON[pw.econ[0]].color }} />
                  <span>{pw.name}</span>
                  <small>{t ? fmt(t.used) : fmt(limitSec(s, pw.id, c.round, 0))}</small>
                  <small>{t ? (t.penalty ? `−${t.penalty} IPC` : "done") : i === c.idx ? "now" : ""}</small>
                </div>
              );
            })}
          </div>
        </div>
        <Research state={state} game={game} />
        <div className="card"><h3>Treasuries</h3>
          <div className="banks" data-testid="banks">
            {ECON_IDS.map((e) => <div key={e} style={{ borderLeftColor: ECON[e].color }}><b>{doc.banks[e] ?? 0}</b><span>{ECON[e].name}</span></div>)}
          </div>
          <p className="note">IPCs in the bank after each economy's last saved turn.</p>
        </div>
      </div>
    </section>
  );
}

/** Record breakthroughs from the Research & Development phase, and take back a mistake. */
function Research({ state, game }: { state: GameState; game: Game }) {
  const { doc } = state, p = currentPower(doc);
  const [who, setWho] = useState<PowerId | "">("");
  const [pick, setPick] = useState<TechId | "">("");
  const pid = who || p.id, have = new Set(techOf(doc, pid).map((b) => b.id));
  const add = () => {
    if (!pick) return;
    game.mutate((d) => {
      d.tech ??= {};
      const list = d.tech[pid] ??= [];
      if (!list.some((b) => b.id === pick)) list.push({ id: pick, round: d.cur.round });
    });
    setPick("");
  };
  const remove = (owner: PowerId, id: TechId) => game.mutate((d) => {
    d.tech ??= {};
    d.tech[owner] = (d.tech[owner] ?? []).filter((b) => b.id !== id);
  });
  return (
    <div className="card"><h3>Breakthroughs</h3>
      <TechList doc={doc} onRemove={remove} />
      <div className="f2">
        <label>Power<select value={pid} onChange={(e) => { setWho(e.target.value as PowerId); setPick(""); }}>
          {POWERS.map((x) => <option key={x.id} value={x.id}>{x.name}{x.id === p.id ? " (now)" : ""}</option>)}
        </select></label>
        <label>Technology<select value={pick} onChange={(e) => setPick(e.target.value as TechId)} aria-label="Technology">
          <option value="">Choose…</option>
          {TECH_CHARTS.map((c) => (
            <optgroup key={c.name} label={c.name}>
              {c.techs.map((t) => <option key={t.id} value={t.id} disabled={have.has(t.id)}>{t.name}{have.has(t.id) ? " (has it)" : ""}</option>)}
            </optgroup>
          ))}
        </select></label>
      </div>
      <button type="button" disabled={!pick} onClick={add} style={{ marginTop: 8 }}>Record breakthrough</button>
      <p className="note">Shown to players, and reminded on that power's turn. Improved Shipyards prices are used in purchases.</p>
    </div>
  );
}
