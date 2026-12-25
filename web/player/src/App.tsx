import { useEffect, useMemo, useState } from "react";
import {
  ConvoyLog, DEFAULT_SETTINGS, ECON, ECON_IDS, HistoryTable, IncomeChart, SHIPYARD_COSTS, TECH, TT, TechList, UNITS, elapsedMs, fmt,
  hasTech, initOwn, limitSec, normalize, powerOfEcon, priceFor, publicApi, techOf, useNow, usePoll, POWERS,
  type EconId, type GameState, type GameSummary,
} from "@aa40/shared";
import { RulesAssistant } from "./Rules";

type Plan = Partial<Record<EconId, Record<string, number>>>;
const PLAN_KEY = "aa40-plan";
const loadPlan = (): Plan => { try { return JSON.parse(localStorage.getItem(PLAN_KEY) || "{}"); } catch { return {}; } };

export default function App() {
  const [games, setGames] = useState<GameSummary[]>([]);
  const [gid, setGid] = useState<string | null>(() => new URLSearchParams(location.search).get("game"));
  const [state, setState] = useState<GameState | null>(null);
  const [sync, setSync] = useState("Loading…");
  const [sel, setSel] = useState<EconId>("GER");
  const [tab, setTab] = useState<"plan" | "terr" | "hist" | "rules">("plan");
  const [question, setQuestion] = useState("");

  useEffect(() => {
    publicApi.listGames().then((list) => {
      setGames(list);
      setGid((cur) => (list.some((g) => g.id === cur) ? cur : list[0]?.id ?? null));
      if (!list.length) setSync("No games yet.");
    }).catch((e) => setSync("Can't load games: " + e.message));
  }, []);

  usePoll(async () => {
    if (!gid) return;
    try {
      const known = state?.id === gid ? state.rev : undefined;
      const next = await publicApi.getGame(gid, known);
      if (next) { normalize(next.doc); setState(next); }
      setSync("Live · updated " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" }));
    } catch (e) { setSync("Can't reach the game: " + (e as Error).message); }
  }, 3000, [gid]);

  const pick = (id: string) => { setGid(id); setState(null); history.replaceState(null, "", "?game=" + encodeURIComponent(id)); };

  return (
    <>
      <header><div className="wrap">
        <div><h1>Global 1940: player view</h1><div className="sync" role="status">{sync}</div></div>
        <div className="gm"><label htmlFor="gsel" className="sync">Game</label>
          <select id="gsel" value={gid ?? ""} onChange={(e) => pick(e.target.value)}>
            {games.map((g) => <option key={g.id} value={g.id}>{g.name || "Game"}</option>)}
          </select></div>
      </div></header>
      <main className="wrap">
        <div className="top">
          <ClockFace state={state} />
          <div className="card"><h3>Treasuries</h3>
            <div className="banks">
              {ECON_IDS.map((e) => (
                <button key={e} type="button" aria-pressed={e === sel} style={{ borderLeftColor: ECON[e].color }} onClick={() => setSel(e)}>
                  <b>{state?.doc.banks[e] ?? 0}</b><span>{ECON[e].name}</span>
                </button>
              ))}
            </div>
            <p className="note">Pick a power to plan its purchases, see its territories and history.</p>
          </div>
        </div>
        <nav className="views" aria-label="Views">
          {([["plan", "Purchase planner"], ["terr", "Territories"], ["hist", "History"], ["rules", "Rules & tech"]] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>
          ))}
        </nav>
        {tab === "plan" && <Planner state={state} sel={sel} />}
        {tab === "terr" && <Territories state={state} sel={sel} />}
        {tab === "hist" && (
          <section>
            <div className="card"><h3>Income per round, all powers</h3><IncomeChart turns={state?.turns ?? {}} highlight={sel} height={240} /></div>
            <div className="card" style={{ marginTop: 16 }}><h3>{ECON[sel].name}: turn history</h3><HistoryTable turns={state?.turns ?? {}} econ={sel} /></div>
            <div className="card" style={{ marginTop: 16 }}><h3>{ECON[sel].name}: convoy disruption</h3><ConvoyLog turns={state?.turns ?? {}} econ={sel} /></div>
          </section>
        )}
        {tab === "rules" && (
          <section className="rules">
            <div className="card"><h3>Rules assistant</h3><RulesAssistant question={question} setQuestion={setQuestion} /></div>
            <div className="card"><h3>Breakthroughs</h3>
              <TechList doc={state?.doc} onAsk={(t) => setQuestion(`What does the ${t} breakthrough do?`)} />
            </div>
          </section>
        )}
        <p className="note" style={{ margin: "24px 0" }}>Read-only view. The game is run from the admin panel.</p>
      </main>
    </>
  );
}

function ClockFace({ state }: { state: GameState | null }) {
  const now = useNow();
  if (!state) return <div className="face"><div className="who"><span>Round</span></div><h2>Waiting for the game</h2><div className="time">–</div></div>;
  const { doc } = state, c = doc.cur, p = POWERS[c.idx], s = doc.settings ?? DEFAULT_SETTINGS;
  const lim = limitSec(s, p.id, c.round, c.toBonus), used = elapsedMs(c, now) / 1000, left = lim - used, idle = c.status === "idle";
  return (
    <div className="face" style={{ ["--pc" as string]: ECON[p.econ[0]].color }}>
      <div className="who"><span>Round {c.round}</span><span>{ECON[p.econ[0]].side}</span></div>
      <h2>{p.name}</h2>
      <div className={"time" + (!idle && left < 0 ? " over" : "")}>{fmt(idle ? lim : left)}</div>
      <div className="track"><i style={{ width: (idle ? 0 : Math.min(100, (used / lim) * 100)) + "%" }} /></div>
      <div className="status">{idle ? "Turn not started yet." : c.status === "pause" ? "Paused for dice." : left >= 0 ? "Turn in progress." : "Over time."}</div>
      {techOf(doc, p.id).length > 0 && <div className="remind">{p.name}'s breakthroughs: {techOf(doc, p.id).map((b) => TECH[b.id].name).join(", ")}.</div>}
    </div>
  );
}

function Planner({ state, sel }: { state: GameState | null; sel: EconId }) {
  const [plan, setPlan] = useState<Plan>(loadPlan);
  const [extra, setExtra] = useState("0");
  useEffect(() => { try { localStorage.setItem(PLAN_KEY, JSON.stringify(plan)); } catch { /* private mode */ } }, [plan]);
  const doc = state?.doc, pid = powerOfEcon(sel).id, bank = doc?.banks[sel] ?? 0, cart = plan[sel] ?? {};
  const cost = (u: string) => priceFor(doc, pid, u), yards = hasTech(doc, pid, "shipyards");
  const total = UNITS.reduce((a, [u]) => a + (cart[u] || 0) * cost(u), 0), B = bank + (+extra || 0), left = B - total;
  const change = (u: string, d: number) => setPlan((p) => ({ ...p, [sel]: { ...(p[sel] ?? {}), [u]: Math.max(0, ((p[sel] ?? {})[u] || 0) + d) } }));
  return (
    <section className="plan">
      <div className="card"><h3>Try a purchase for {ECON[sel].name}</h3>
        <p className="note">Add units to see what this power can and can't afford. Nothing here changes the game.{yards ? " Ships are at Improved Shipyards prices." : ""}</p>
        <div className="units">
          {UNITS.map(([u]) => {
            const c = cost(u), n = cart[u] || 0, ok = c <= left, can = c > 0 ? Math.floor(Math.max(0, left) / c) : 99;
            return (
              <div key={u} className={"urow" + (ok ? "" : " no")}>
                <span className="nm">{u} <small>{c} IPC each{yards && SHIPYARD_COSTS[u] !== undefined ? " (shipyards)" : ""}</small></span>
                <small className="can">{ok ? `can add ${can} more` : n ? "can't add more" : "can't afford"}</small>
                <span className="st">
                  <button type="button" aria-label={`One fewer ${u}`} disabled={!n} onClick={() => change(u, -1)}>−</button>
                  <b>{n}</b>
                  <button type="button" aria-label={`One more ${u}`} disabled={!ok} onClick={() => change(u, 1)}>+</button>
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div className="card sum">
        <h3>Budget</h3>
        <label className="note field">Treasury<input type="number" value={bank} readOnly /></label>
        <label className="note field" style={{ marginTop: 8 }}>What if I had more (or fewer) IPCs?<input type="number" inputMode="numeric" value={extra} onChange={(e) => setExtra(e.target.value)} /></label>
        <div className="note" style={{ marginTop: 12 }}>Left after this purchase</div>
        <div className={"big" + (left < 0 ? " neg" : "")} data-testid="left">{left}</div>
        <div className={"meter" + (left < 0 ? " over" : "")}><i style={{ width: (B > 0 ? Math.min(100, (total / B) * 100) : 0) + "%" }} /></div>
        <div className="lines">
          {UNITS.filter(([u]) => cart[u]).map(([u]) => <div key={u}><span>{cart[u]} × {u}</span><span>{cart[u] * cost(u)}</span></div>)}
          {!UNITS.some(([u]) => cart[u]) && <div className="note">Nothing added yet.</div>}
          <div style={{ borderTop: "1px solid var(--line)", paddingTop: 4 }}><b>Total</b><b>{total} of {B}</b></div>
        </div>
        <button type="button" onClick={() => setPlan((p) => ({ ...p, [sel]: {} }))}>Clear</button>
      </div>
    </section>
  );
}

function Territories({ state, sel }: { state: GameState | null; sel: EconId }) {
  const own = state?.doc.own ?? initOwn();
  const list = useMemo(() => Object.keys(TT).filter((n) => own[n] === sel).sort((a, b) => TT[b][0] - TT[a][0] || (a < b ? -1 : 1)), [own, sel]);
  const total = list.reduce((a, n) => a + TT[n][0], 0);
  return (
    <section className="card"><h3>{ECON[sel].name}: territories</h3>
      <p className="note">{list.length} territories worth {total} IPC a turn, as of the last saved turn.</p>
      <div className="tl">{list.length ? list.map((n) => <div key={n}><span>{n}</span><span>{TT[n][0]}</span></div>) : <p className="note">None.</p>}</div>
    </section>
  );
}
