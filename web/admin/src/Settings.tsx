import { useState } from "react";
import { ECON, ECON_IDS, POWERS, UNITS, unitCost, type AdminApi, type GameDoc, type GameState, type Settings } from "@aa40/shared";
import { RulebookCard } from "./Rulebook";

type Mutate = (fn: (doc: GameDoc) => void, delayMs?: number) => void;

function Row({ label, sub, min, max, step, value, onChange }: { label: string; sub?: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <div className="srow">
      <label>{label}{sub && <small>{sub}</small>}</label>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => onChange(+e.target.value)} />
      <input type="number" min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => onChange(+e.target.value)} />
    </div>
  );
}

/** Settings save to the current game as they change (debounced). */
export function SettingsView({ state, mutate, onDelete, api }: { state: GameState; mutate: Mutate; onDelete: () => void; api: AdminApi }) {
  const s = state.doc.settings;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (fn: (s: Settings) => void) => mutate((d) => fn(d.settings), 500);
  const rule = (k: "grace" | "ppm" | "r1" | "lateFrom" | "late" | "tos" | "tolen") => (v: number) => set((x) => { x[k] = v; });
  return (
    <section>
      <div className="sets">
        <div className="card"><h3>Turn limits (minutes)</h3>
          <p className="note">Dice rolling doesn't count: press Pause for dice while you roll.</p>
          {POWERS.map((p) => (
            <div key={p.id}>
              <Row label={p.name} min={1} max={30} step={1} value={s.lim[p.id]} onChange={(v) => set((x) => { x.lim[p.id] = v; })} />
              <label className="note row" style={{ paddingBottom: 6 }}>
                <input type="checkbox" checked={!s.nopen[p.id]} onChange={(e) => mutate((d) => { d.settings.nopen[p.id] = !e.target.checked; })} /> Overtime penalties for {p.name}
              </label>
            </div>
          ))}
        </div>
        <div className="card"><h3>Clock rules</h3>
          <Row label="Grace before penalties" sub="seconds" min={0} max={300} step={15} value={s.grace} onChange={rule("grace")} />
          <Row label="Penalty" sub="IPC per started minute after grace" min={0} max={5} step={1} value={s.ppm} onChange={rule("ppm")} />
          <Row label="Round 1 allowance" sub="% of the normal limit" min={100} max={250} step={10} value={s.r1} onChange={rule("r1")} />
          <Row label="Faster from round" min={2} max={12} step={1} value={s.lateFrom} onChange={rule("lateFrom")} />
          <Row label="Later-round allowance" sub="% of the normal limit" min={40} max={100} step={5} value={s.late} onChange={rule("late")} />
          <Row label="Timeouts per side" sub="each round" min={0} max={3} step={1} value={s.tos} onChange={rule("tos")} />
          <Row label="Timeout length" sub="minutes added" min={1} max={10} step={1} value={s.tolen} onChange={rule("tolen")} />
        </div>
        <div className="card"><h3>Shop prices (IPC)</h3>
          <p className="note">Change these for house rules. Applies to this game. A power with Improved Shipyards pays the shipyard prices for ships instead.</p>
          {UNITS.map(([u]) => <Row key={u} label={u} min={0} max={40} step={1} value={unitCost(s, u)} onChange={(v) => set((x) => { x.costs[u] = v; })} />)}
        </div>
        <div className="card"><h3>Starting treasuries</h3>
          <p className="note">Out-of-box starting incomes; change for bids. Applies to new games.</p>
          {ECON_IDS.map((e) => <Row key={e} label={ECON[e].name} min={0} max={80} step={1} value={s.start[e]} onChange={(v) => set((x) => { x.start[e] = v; })} />)}
        </div>
      </div>
      <p className="note">Settings save to the current game as you change them.</p>
      <div style={{ marginBottom: 16 }}><RulebookCard api={api} /></div>
      <div className="card danger" style={{ marginBottom: 24 }}><h3>Delete this game</h3>
        <p className="note">Removes “{state.doc.name}” and all its saved turns for everyone. This can't be undone.</p>
        {confirmDelete
          ? <div className="foot" style={{ justifyContent: "flex-start" }}><button type="button" onClick={() => setConfirmDelete(false)}>Keep it</button><button type="button" className="del" onClick={onDelete}>Yes, delete “{state.doc.name}”</button></div>
          : <button type="button" onClick={() => setConfirmDelete(true)}>Delete game…</button>}
      </div>
    </section>
  );
}
