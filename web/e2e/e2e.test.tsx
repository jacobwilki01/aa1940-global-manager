// @vitest-environment jsdom
// End to end: the real .NET API (file storage in a temp folder) driven through both React apps.
// Needs the .NET 10 SDK: run `npm test` from web/ (set DOTNET to the dotnet executable if it isn't on PATH).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PORT = 5099, BASE = `http://127.0.0.1:${PORT}`, PASSWORD = "sekret", CLAUDE_PORT = 5098;
let server: ChildProcess, dataDir: string, log = "", claude: Server;
const claudeCalls: { gate: boolean; question: string; hasRulebook: boolean }[] = [];

/** A stand-in for the Claude Messages API, so the rules assistant runs end to end without real calls. */
function fakeClaude() {
  const message = (content: unknown[]) => JSON.stringify({
    id: "msg_e2e", type: "message", role: "assistant", model: "claude-opus-5-6", content, stop_reason: "end_turn", stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  });
  return createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body), gate = !!j.output_config?.format, content = j.messages[0].content;
      const text: string = typeof content === "string" ? content : content.find((b: { type: string }) => b.type === "text").text;
      const question = text.replace(/<\/?question>/g, "").trim();
      claudeCalls.push({ gate, question, hasRulebook: body.includes("War Bonds: roll") });
      res.writeHead(200, { "Content-Type": "application/json" });
      if (gate) {
        const on = !/buy/i.test(question);
        res.end(message([{ type: "text", text: JSON.stringify({ on_topic: on, reason: on ? "Rules question." : "That is a strategy question." }) }]));
      } else {
        res.end(message([{ type: "text", text: "Roll one die at collect income.", citations: [{
          type: "content_block_location", cited_text: "War Bonds: roll one die.", document_index: 0, document_title: "rules",
          start_block_index: 1, end_block_index: 2 }] }]));
      }
    });
  }).listen(CLAUDE_PORT, "127.0.0.1");
}

// jsdom lacks these.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "aa40-e2e-"));
  claude = fakeClaude();
  server = spawn(process.env.DOTNET ?? "dotnet", ["run", "--project", resolve(__dirname, "../../server/Aa40.Api"), "--no-launch-profile"], {
    env: {
      ...process.env, PORT: String(PORT), ADMIN_PASSWORD: PASSWORD, DATA_DIR: dataDir, ASPNETCORE_ENVIRONMENT: "Development",
      ANTHROPIC_API_KEY: "e2e-fake-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${CLAUDE_PORT}`, ANTHROPIC_AUTH_TOKEN: "",
    },
  });
  server.stdout?.on("data", (d) => (log += d));
  server.stderr?.on("data", (d) => (log += d));
  for (let i = 0; i < 240; i++) {
    try { if ((await fetch(BASE + "/api/health")).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("API didn't start:\n" + log);
});

afterAll(() => {
  server?.kill();
  claude?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const api = async (path: string, init?: RequestInit) => fetch(BASE + path, init);

describe("admin panel", () => {
  it("signs in, creates a game, runs Germany's turn 1 and saves 3 tanks -> bank 47", async () => {
    const { default: AdminApp } = await import("../admin/src/App");
    render(<AdminApp />);
    fireEvent.change(await screen.findByLabelText("Password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Password needed or wrong."));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    // No games yet: the new-game sheet opens by itself.
    fireEvent.click(await screen.findByRole("button", { name: "Create" }));

    // Load the rulebook (a .txt here; a PDF is read the same way, page by page, in the browser).
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    await waitFor(() => expect(screen.getByTestId("rules-status").textContent).toMatch(/^Off: no rulebook loaded yet/));
    const file = new File(["Phase 1: Research & Development.\fWar Bonds: roll one die."], "rules.txt", { type: "text/plain" });
    fireEvent.change(screen.getByLabelText(/Rulebook file/), { target: { files: [file] } });
    await screen.findByText(/Read 2 pages/);
    fireEvent.click(screen.getByRole("button", { name: "Upload rulebook" }));
    await waitFor(() => expect(screen.getByTestId("rules-status").textContent).toMatch(/^On\./));
    fireEvent.click(screen.getByRole("button", { name: "Clock" }));

    // Germany made a breakthrough in Research & Development.
    fireEvent.change(await screen.findByLabelText("Technology"), { target: { value: "warBonds" } });
    fireEvent.click(screen.getByRole("button", { name: "Record breakthrough" }));
    expect((await screen.findByTestId("tech-remind")).textContent).toBe("Germany's breakthroughs: War Bonds.");

    const start = await screen.findByRole("button", { name: "Start turn" });
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    fireEvent.click(await screen.findByRole("button", { name: "End turn" }));

    const sheet = await screen.findByRole("dialog", { name: "Germany: collect income" });
    const s = within(sheet);
    fireEvent.click(s.getAllByRole("button", { name: "Yes" })[0]); // capital
    for (let i = 0; i < 3; i++) fireEvent.click(s.getByRole("button", { name: "One more Tank" }));
    const trade = s.getByText(/Germany is not at war with the Soviet Union/).closest(".q") as HTMLElement;
    fireEvent.click(within(trade).getByRole("button", { name: "Yes" }));
    const na = s.getAllByRole("button", { name: "Doesn't apply" });
    fireEvent.click(na[1]); fireEvent.click(na[2]);
    expect(s.getByTestId("after-GER").textContent).toBe("47");
    expect(s.getByTestId("collect-remind").textContent).toMatch(/Breakthroughs: War Bonds\..*Enter War Bonds IPCs under Other/);

    // A U-boat in sea zone 109 costs UK Europe 3 IPCs.
    fireEvent.click(s.getByRole("button", { name: "Add convoy disruption" }));
    fireEvent.click(s.getByRole("button", { name: "Save turn" }));
    expect(s.getByRole("alert").textContent).toMatch(/1 convoy row is not finished/);
    const row = within(s.getByTestId("convoy-row"));
    fireEvent.change(row.getByLabelText("Sea zone"), { target: { value: "109" } });
    fireEvent.change(row.getByLabelText("Who loses IPCs"), { target: { value: "UKE" } });
    fireEvent.change(row.getByLabelText("IPC lost"), { target: { value: "3" } });
    expect(row.getByText(/Touches Eire, Scotland, United Kingdom\. UK \(Europe\) holds 8 IPC of them\./)).toBeTruthy();
    expect(s.getByTestId("after-GER").textContent).toBe("47");
    fireEvent.click(s.getByRole("button", { name: "Save turn" }));

    await screen.findByRole("heading", { name: "Soviet Union" });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved."));
    expect(within(screen.getByTestId("banks")).getByText("Germany").previousSibling?.textContent).toBe("47");

    // The server has the turn and the document, saved together.
    const [g] = await (await api("/api/games")).json();
    const state = await (await api("/api/games/" + g.id)).json();
    expect(state.doc.banks.GER).toBe(47);
    expect(state.doc.banks.UKE).toBe(25);
    expect(state.doc.tech).toEqual({ GER: [{ id: "warBonds", round: 1 }] });
    expect(state.turns["001-0"].convoys).toEqual([{ zone: "109", victim: "UKE", ipc: 3 }]);
    expect(state.doc.cur.idx).toBe(1);
    expect(state.turns["001-0"].econ.GER).toMatchObject({ buy: { Tank: 3 }, after: 47, objectives: 5 });
    const rev = state.rev;

    // Another device changes the game; this tab's next write is refused instead of overwriting it.
    const other = await api("/api/games/" + g.id, {
      method: "PUT", headers: { "Content-Type": "application/json", "X-Admin-Key": PASSWORD, "If-Match": `"${rev}"` },
      body: JSON.stringify({ doc: { ...state.doc, name: "Renamed elsewhere" } }),
    });
    expect(other.status).toBe(200);
    fireEvent.click(screen.getByRole("button", { name: "Start turn" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/changed on another device/));
    const after = await (await api("/api/games/" + g.id)).json();
    expect(after.doc.name).toBe("Renamed elsewhere");
    expect(after.doc.cur.status).toBe("idle");
    cleanup();
  });
});

describe("player panel", () => {
  it("shows the treasury, plans purchases and lists territories and history", async () => {
    const { default: PlayerApp } = await import("../player/src/App");
    render(<PlayerApp />);
    const ger = await screen.findByRole("button", { name: /^47\s*Germany$/ });
    expect(ger.getAttribute("aria-pressed")).toBe("true");
    await screen.findByRole("heading", { name: "Soviet Union" });

    const more = screen.getByRole("button", { name: "One more Battleship" });
    fireEvent.click(more); fireEvent.click(more);
    expect(screen.getByTestId("left").textContent).toBe("7");
    expect(more.hasAttribute("disabled")).toBe(true);
    const carrier = screen.getByText("Carrier", { exact: false }).closest(".urow") as HTMLElement;
    expect(within(carrier).getByText("can't afford")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/What if I had more/), { target: { value: "10" } });
    expect(screen.getByTestId("left").textContent).toBe("17");

    fireEvent.click(screen.getByRole("button", { name: "Territories" }));
    expect(screen.getByText("9 territories worth 30 IPC a turn, as of the last saved turn.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText("3 Tank")).toBeTruthy();
    expect(screen.getByText("SZ 109")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^25\s*UK \(Europe\)$/ })).toBeTruthy();

    // Rules & tech: ask about Germany's breakthrough, then try a strategy question.
    fireEvent.click(screen.getByRole("button", { name: "Rules & tech" }));
    fireEvent.click(await screen.findByRole("button", { name: "What does it do?" }));
    const box = await screen.findByLabelText(/Ask about the rules/);
    expect((box as HTMLTextAreaElement).value).toBe("What does the War Bonds breakthrough do?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const answer = await screen.findByTestId("answer");
    expect(answer.textContent).toContain("Roll one die at collect income.p. 2");
    expect(answer.textContent).toContain("Page 2: “War Bonds: roll one die.”");

    fireEvent.change(box, { target: { value: "What should Germany buy on G2?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(screen.getAllByTestId("answer")).toHaveLength(2));
    expect(screen.getAllByTestId("answer")[0].textContent).toContain("I can only answer questions about the Global 1940 Second Edition rulebook. That is a strategy question.");
    // The strategy question stopped at the topic check: the rulebook was sent only for the rules question.
    expect(claudeCalls).toEqual([
      { gate: true, question: "What does the War Bonds breakthrough do?", hasRulebook: false },
      { gate: false, question: "What does the War Bonds breakthrough do?", hasRulebook: true },
      { gate: true, question: "What should Germany buy on G2?", hasRulebook: false },
    ]);
    cleanup();
  });
});
