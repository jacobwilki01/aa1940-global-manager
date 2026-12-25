import { useCallback, useEffect, useState } from "react";
import {
  AdminApi, ConvoyLog, DEFAULT_SETTINGS, HistoryTable, IncomeChart, ECON, ECON_IDS, freshGame, isAuth, penaltiesOff, publicApi,
  type Draft, type EconId, type GameState, type GameSummary,
} from "@aa40/shared";
import { useAdminGame } from "./useAdminGame";
import { Clock } from "./Clock";
import { Collect } from "./Collect";
import { SettingsView } from "./Settings";
import { Modal } from "./Modal";

const KEY_STORE = "aa40-admin";
const draftKey = (gid: string) => "aa40-draft:" + gid;

export default function App() {
  const [api, setApi] = useState<AdminApi | null>(null);
  const [login, setLogin] = useState<{ open: boolean; msg: string }>({ open: false, msg: "" });
  const [games, setGames] = useState<GameSummary[]>([]);
  const [gid, setGid] = useState<string | null>(null);
  const [tab, setTab] = useState<"clock" | "ledger" | "set">("clock");
  const [newOpen, setNewOpen] = useState(false);
  const [draft, setDraftRaw] = useState<Draft | null>(null);
  const [collectOpen, setCollectOpen] = useState(false);

  const authLost = useCallback(() => { setApi(null); setLogin({ open: true, msg: "Password needed or wrong." }); }, []);
  const game = useAdminGame(api, gid, authLost);

  // Sign in with the stored password, if any.
  useEffect(() => {
    let key = "";
    try { key = sessionStorage.getItem(KEY_STORE) || ""; } catch { /* storage blocked */ }
    if (!key) { setLogin({ open: true, msg: "" }); return; }
    tryKey(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function tryKey(key: string) {
    const a = new AdminApi(key);
    try {
      await a.check();
      try { sessionStorage.setItem(KEY_STORE, key); } catch { /* storage blocked */ }
      setApi(a); setLogin({ open: false, msg: "" });
      await loadGames();
    } catch (e) {
      setLogin({ open: true, msg: isAuth(e) ? "Password needed or wrong." : "Couldn't reach the server: " + (e as Error).message });
    }
  }

  async function loadGames(pick?: string) {
    const list = await publicApi.listGames();
    setGames(list);
    if (!list.length) { setNewOpen(true); return; }
    setGid((cur) => pick ?? (list.some((g) => g.id === cur) ? cur : list[0].id));
  }

  // The collect-income draft survives a reload: it's kept in this browser until the turn is saved.
  useEffect(() => {
    if (!gid) return;
    try { setDraftRaw(JSON.parse(localStorage.getItem(draftKey(gid)) || "null")); } catch { setDraftRaw(null); }
  }, [gid]);
  const setDraft = (d: Draft | null) => {
    setDraftRaw(d);
    if (!gid) return;
    try { if (d) localStorage.setItem(draftKey(gid), JSON.stringify(d)); else localStorage.removeItem(draftKey(gid)); } catch { /* storage blocked */ }
  };

  async function createGame(name: string) {
    if (!api) return;
    const doc = freshGame(name, game.state?.doc.settings ?? DEFAULT_SETTINGS);
    try {
      const r = await api.create(doc);
      await loadGames(r.id);
      game.setSync("Created " + name + ".");
    } catch (e) { if (isAuth(e)) authLost(); else game.setSync("Couldn't create the game: " + (e as Error).message); }
  }

  async function deleteGame() {
    if (!api || !gid) return;
    try { await api.remove(gid); setGid(null); await loadGames(); } catch (e) { game.setSync("Couldn't delete: " + (e as Error).message); }
  }

  const s = game.state && game.state.id === gid ? game.state : null;
  const playerUrl = location.origin + "/" + (gid ? "?game=" + encodeURIComponent(gid) : "");

  return (
    <>
      <header><div className="wrap">
        <div>
          <h1>Turn clock &amp; IPC ledger <small style={{ fontSize: ".55em", opacity: .8 }}>admin</small></h1>
          <a href={playerUrl}>Player view</a>{" · "}
          <a href={"/display" + (gid ? "?game=" + encodeURIComponent(gid) : "")} target="_blank" rel="noreferrer">Table display</a>
          <div className="sync" role="status">{api ? game.sync || "Players can follow along at " + playerUrl : "Signed out."}</div>
        </div>
        {api && (
          <div className="gm">
            <label htmlFor="gsel" className="sync">Game</label>
            <select id="gsel" value={gid ?? ""} onChange={(e) => setGid(e.target.value)}>
              {games.map((g) => <option key={g.id} value={g.id}>{g.name || "Game"}</option>)}
            </select>
            <button type="button" onClick={() => setNewOpen(true)}>New game</button>
          </div>
        )}
      </div></header>

      <main className="wrap">
        <nav className="views" aria-label="Views">
          {([["clock", "Clock"], ["ledger", "IPC ledger"], ["set", "Settings"]] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>
          ))}
        </nav>
        {!s && api && <p className="note">{games.length ? "Loading the game…" : "No games yet: create one to start."}</p>}
        {s && tab === "clock" && (
          <Clock state={s} game={game} onEnd={() => setCollectOpen(true)} draft={draft} setDraft={setDraft} />
        )}
        {s && tab === "ledger" && <Ledger turns={s.turns} />}
        {s && tab === "set" && <SettingsView state={s} mutate={game.mutate} onDelete={deleteGame} />}
      </main>

      {s && collectOpen && (
        <Collect state={s} draft={draft} setDraft={setDraft} mutate={game.mutate}
          onClose={() => setCollectOpen(false)}
          onSave={(d) => { game.saveTurn(d, penaltiesOff(s.doc)); setDraft(null); setCollectOpen(false); }} />
      )}

      <Modal open={login.open} title="Admin sign-in">
        <LoginForm msg={login.msg} onSubmit={tryKey} />
      </Modal>
      <Modal open={newOpen} title="New game" onClose={() => setNewOpen(false)}>
        <NewGameForm onCancel={() => setNewOpen(false)} onCreate={(n) => { setNewOpen(false); createGame(n); }} />
      </Modal>
    </>
  );
}

function Ledger({ turns }: { turns: GameState["turns"] }) {
  const [sel, setSel] = useState<EconId>("GER");
  return (
    <section>
      <div className="card"><h3>Income per round (territories + objectives − penalties)</h3><IncomeChart turns={turns} /></div>
      <div className="card" style={{ marginTop: 16 }}><h3>Turn history</h3>
        <div className="chips">{ECON_IDS.map((e) => <button key={e} type="button" aria-pressed={e === sel} onClick={() => setSel(e)}>{ECON[e].name}</button>)}</div>
        <HistoryTable turns={turns} econ={sel} detailed />
      </div>
      <div className="card" style={{ marginTop: 16 }}><h3>Convoy disruption</h3><ConvoyLog turns={turns} /></div>
    </section>
  );
}

function LoginForm({ msg, onSubmit }: { msg: string; onSubmit: (key: string) => void }) {
  const [pw, setPw] = useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(pw); }}>
      <p className="note">Enter the ADMIN_PASSWORD set on the server.</p>
      <div className="f2"><label>Password<input type="password" autoFocus autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label></div>
      <p className="warn" role="alert">{msg}</p>
      <div className="foot"><button type="submit" className="save">Sign in</button></div>
    </form>
  );
}

function NewGameForm({ onCancel, onCreate }: { onCancel: () => void; onCreate: (name: string) => void }) {
  const [name, setName] = useState("Game " + new Date().toLocaleDateString());
  return (
    <form onSubmit={(e) => { e.preventDefault(); onCreate(name.trim() || "Game"); }}>
      <div className="f2"><label>Name<input type="text" maxLength={60} autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label></div>
      <p className="note">Uses the current game's settings and starting treasuries.</p>
      <div className="foot"><button type="button" onClick={onCancel}>Cancel</button><button type="submit" className="save">Create</button></div>
    </form>
  );
}
