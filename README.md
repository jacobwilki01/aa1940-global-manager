# Global 1940 turn clock and IPC ledger: .NET 10 + React

A rewrite of `../vercel-app/`: a **.NET 10 REST API** and two **TypeScript/React** frontends, shipped as one Docker image.

- **Admin panel** (`/admin/`): turn clock with limits, grace, timeouts, dice pauses and IPC penalties; the collect-income step (purchases, territories, capital, every national objective); undo; ledger; settings. Password protected.
- **Player panel** (`/`): live clock, treasuries, territories, history, the purchase planner, everyone's breakthroughs and a **rules assistant** (ask Claude about the rulebook). Read-only, open to anyone with the link.
- **Breakthroughs:** the admin records each research breakthrough on the Clock tab. It's reminded on the clock face and in the collect-income step on that power's turns, listed for players, and Improved Shipyards prices are used in that power's purchases and planner.
- **Convoys:** the collect-income step records convoy disruption (sea zone, who loses, IPCs). An enemy's loss comes off its bank when the turn is saved, and undo puts it back. Each power is reminded of the zones it disrupted last turn and of the losses it took since. Losses are listed in the ledger and history. The app doesn't work out the amount: you enter it from the rulebook.

Same game rules and data as the Vercel app (Global 1940 Second Edition only). It reads games the Vercel app saved to Upstash, so you can point it at the same database.

## Layout

| Path | What it is |
|---|---|
| `server/Aa40.Api/` | ASP.NET Core minimal API. Serves `/api/*` and the two built frontends from `wwwroot/`. |
| `server/Aa40.Api/Storage/` | `UpstashGameStore` (Upstash Redis over REST, Lua scripts for atomic writes), `FileGameStore` (JSON files, for local use), `CachingGameStore` (1-second read cache). |
| `server/Aa40.Api.Tests/` | xUnit: API end to end, plus every storage test run against both stores. A fake Upstash runs the real Lua scripts in MoonSharp. |
| `web/shared/` | `@aa40/shared`: types, game data, clock/penalty rules, ledger logic (pure functions), API client, shared React components and CSS. |
| `web/admin/`, `web/player/` | The two Vite + React apps. |
| `web/e2e/` | Starts the real API and drives both apps (jsdom + Testing Library). |
| `web/scripts/gen-data.cjs` | Regenerates `web/shared/src/data/` from `../vercel-app/public/shared.js`. |
| `Dockerfile` | Builds the frontends and the API into one image (`aspnet:10.0-noble-chiseled`). |
| `render.yaml` | Render blueprint (the fallback host). |

## REST API

Reads are public. Writes need the header `X-Admin-Key: <ADMIN_PASSWORD>`.

| Method and path | Does |
|---|---|
| `GET /api/health` | `{ok, storage}`: check a deployment is using `upstash` |
| `GET /api/auth` | 200 if the admin key is right, 401 if not, 429 after 10 wrong tries in 10 minutes |
| `GET /api/games` | list of `{id, name, createdAt}`, newest first |
| `GET /api/games/{id}` | `{id, rev, doc, turns}`; `ETag: "rev"`; send `If-None-Match` to get 304 when nothing changed |
| `POST /api/games` | create from `{doc}`; returns `{id, rev}` (201) |
| `PUT /api/games/{id}` | replace the document: `{doc}` + `If-Match: "rev"` |
| `DELETE /api/games/{id}` | delete the game and its turns |
| `PUT /api/games/{id}/turns/{turnId}` | save a turn record and the document in one atomic write: `{turn, doc}` + `If-Match` |
| `POST /api/games/{id}/undo` | remove the last turn and save the restored document atomically: `{turnId, doc}` + `If-Match` |
| `GET /api/rules` | rules assistant status: `{ready, configured, book, perHour, perDay, maxQuestion}` |
| `PUT /api/rules` | admin: upload the rulebook text `{title, pages: [{number, text}]}` (up to 4 MB) |
| `DELETE /api/rules` | admin: remove the rulebook |
| `POST /api/rules/ask` | public: `{question}` → `{answered, segments: [{text, citations: [{page, quote}]}]}`; 429 over the limits |

Every write bumps `rev`. A write based on an old `rev` gets **412**, so two admin devices can't silently overwrite each other (the Vercel app let the last write win). A write without `If-Match` gets 428. The document shape is in `web/shared/src/types.ts`; the server checks only `name`, `cur.round`, `cur.idx`, `banks`, `settings` and a 400 KB size limit.

Configuration (environment variables):

| Variable | Meaning |
|---|---|
| `ADMIN_PASSWORD` | required for any write |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash REST URL and token (set by Vercel's Upstash integration). `UPSTASH_REDIS_REST_URL` / `_TOKEN` also work. Without them, games are saved as files in `DATA_DIR`. |
| `DATA_DIR` | folder for file storage (default `./data`; the image uses `/tmp/aa40-data`, wiped on restart) |
| `PORT` | port to listen on (the image defaults to 8080) |
| `ALLOWED_ORIGINS` | comma-separated origins, only if the frontends are hosted on a different domain from the API |
| `ANTHROPIC_API_KEY` | turns on the rules assistant (a Claude Console API key; see below). Without it the assistant is off and everything else works. |
| `RULES_MODEL` | Claude model for the rules assistant (default `claude-opus-5-6`) |
| `RULES_PER_IP_PER_HOUR` | questions per device per hour (default 20) |
| `RULES_PER_DAY` | questions per day for everyone together (default 200): the cap on what the assistant can cost |

## Rules assistant

Anyone with the player link can ask a question on the **Rules & tech** tab. Each question goes through two Claude calls on the server:

1. **Topic check.** Claude sees only the question and decides whether it asks what the Global 1940 Second Edition rulebook says. Strategy ("what should Germany buy?"), other editions, house rules, general chat, and attempts to change the instructions are turned away here. A refused, cut-off or unreadable check counts as a no. The rulebook is never sent for these.
2. **Answer.** Claude answers from the rulebook text alone, with citations shown as page numbers and quoted passages. If the rulebook doesn't settle a question, it says so instead of guessing.

There's also a 500-character question limit, plus per-device and daily limits counted in Redis before Claude is called. Both calls opt in to Anthropic's server-side fallback (beta `server-side-fallback-2026-07-01`), so a safety-classifier false positive is retried on the recommended fallback model instead of failing. Claude Opus 5.6 requires your Console organization to have 30-day data retention, which is the default.

**Setting it up:**

1. **API key.** The server calls the Claude API, which is billed to a Claude Console account (platform.claude.com). That account is separate from a claude.ai chat subscription: a claude.ai login can't be used by a server. Sign in to the Console with your Claude account, add credits under Billing, and create an API key.
2. **Give it to the server.** Vercel: **Settings → Environment Variables → `ANTHROPIC_API_KEY`**, then redeploy. Render: add the same variable. Never commit the key. `/api/health` shows `"rulesAssistant":true` once it's picked up.
3. **Load the rulebook.** Admin panel → **Settings → Rules assistant** → choose your own copy of the Global 1940 Second Edition rulebook. Use a PDF with a text layer, or a `.txt` file where form feeds mark the pages. The browser extracts the text page by page, so only a few hundred KB is uploaded (Vercel limits requests to 4.5 MB). Scanned PDFs without text can't be read.
4. **Local runs** use the same variable: `ANTHROPIC_API_KEY=... dotnet run --project server/Aa40.Api`. For other Claude tooling on your own machine, `ant auth login` signs you in without a key (ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart), but this server reads only `ANTHROPIC_API_KEY`.

**Cost** (rough, at Opus 5.6 list prices of $4 / $20 per million input / output tokens). The rulebook is cached for an hour, so the first question in an hour pays to write it to the cache: about $0.40 for a 50K-token rulebook. Each later question in that hour costs a few cents: the cache read, the answer and the small topic check. Turned-away questions cost a fraction of a cent. The daily cap (`RULES_PER_DAY`) bounds the worst case. `RULES_MODEL=claude-sonnet-5-6` costs about half as much. Check the server log's per-answer token counts against your Console usage page.

## Run it locally

You need the **.NET 10 SDK** (`global.json` accepts 10 or newer, but the app runs on the .NET 10 runtime) and **Node 20+**.

```sh
# 1. API on http://localhost:5080, admin password "dev", games saved in server/Aa40.Api/data/
cd server/Aa40.Api && dotnet run

# 2. In another terminal: the frontends (they proxy /api to port 5080)
cd web && npm install
npm run dev:admin     # http://localhost:5173/admin/
npm run dev:player    # http://localhost:5174/
```

To try the production image: `docker build -t aa40 . && docker run -p 8080:8080 -e ADMIN_PASSWORD=dev aa40`, then open http://localhost:8080/admin/.

## Tests

```sh
cd server && dotnet test     # 32 tests: API, both stores, Lua scripts, cache, lockout, rules endpoints and limits, the Claude calls (against a stub)
cd web && npm run typecheck && npm test   # 25 tests: ledger, convoy and breakthrough maths + end to end against the real API (with a stand-in for Claude)
```

The end-to-end test runs `dotnet run`. Set `DOTNET=/path/to/dotnet` if `dotnet` on your PATH isn't .NET 10.

## Deploy

All the options below are free. They use the same Docker image, with **Upstash Redis** for storage: these hosts wipe their disks, and Upstash's free plan (500K commands a month) is far more than a game night uses. With the 1-second cache, a 5-hour game with a full table polling is roughly 20K commands at most.

### Option A (recommended): Vercel, container runtime

Vercel has no native .NET runtime, but it runs Docker images as functions. This is in **beta**, and available on the free Hobby plan. It keeps everything in the Vercel project you'd already planned, including the Upstash database.

1. **Push to GitHub.** Put this project in a GitHub repository (the whole `aa40-project` folder is fine).
2. **Import.** In Vercel: **Add New → Project**, import the repository, and set **Root Directory** to `dotnet-app`. Vercel sees the `Dockerfile` and picks the **Container** preset. If it picks something else, choose Container by hand, or run `vercel project update --framework container --yes` from `dotnet-app/`.
3. **Storage.** Open the project's **Storage** tab → **Create / Connect Database** → **Upstash for Redis**, and connect it. This sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`. If you already made a database for the old Vercel app, connect that one instead: its games show up here.
4. **Environment variables** (**Settings → Environment Variables**):
   - `ADMIN_PASSWORD`: a password of your choice.
   - `PORT` = `8080`. Vercel sends traffic to port 80 unless `PORT` is set, and the image runs as a non-root user that can't use port 80.
   - `ANTHROPIC_API_KEY` (optional): turns on the rules assistant. See [Rules assistant](#rules-assistant).
5. **Deploy**, or redeploy so the variables take effect.
6. **Check** `https://<project>.vercel.app/api/health`. It should say `"storage":"upstash"`.
7. **Use it:** run the game from `https://<project>.vercel.app/admin/` and share `https://<project>.vercel.app/` with the players (`/?game=<id>` opens a particular game).

Limits to know about: Vercel scales the container to zero after 5 minutes without traffic, so the first page load after a break is slower; the players' 3-second polling keeps it awake during a game. Hobby projects are paused if they go over the free usage, which this app won't come close to. Because it's a beta, behaviour may change: if it gives you trouble, use option B with the same image.

From the command line instead of the dashboard: `npm i -g vercel`, then `cd dotnet-app`, `vercel link`, `vercel env add ADMIN_PASSWORD`, `vercel env add PORT`, `vercel deploy --prod`. The Upstash database still has to be connected in the dashboard.

### Option B (fallback): Render free web service + Upstash

Render runs the same Dockerfile and has a stable free tier. Free services sleep after 15 minutes without traffic and take about a minute to wake, so **open the site about a minute before the game starts**. You get 750 free hours a month.

1. **Database:** create a free Redis database at console.upstash.com, and copy its **REST URL** and **REST token** (from the REST API section).
2. **Blueprint:** in Render, **New → Blueprint**, then pick the repository. It reads `dotnet-app/render.yaml`. If `dotnet-app` is the repository root, delete the `rootDir` line first.
3. **Environment variables:** fill in `ADMIN_PASSWORD`, `KV_REST_API_URL` (the REST URL) and `KV_REST_API_TOKEN`, plus `ANTHROPIC_API_KEY` for the rules assistant (optional). Render sets `PORT` itself.
4. **Deploy.** Then check `https://<service>.onrender.com/api/health`.

### Not recommended

- **Azure App Service F1:** runs .NET natively, with no Docker needed. But the free tier allows only 60 CPU minutes a day, and several devices polling for a whole evening can use that up mid-game.
- **Splitting the hosts** (frontends on Vercel static hosting, API on Render): it works (build the frontends with `VITE_API_BASE=https://<api-host>` and set `ALLOWED_ORIGINS` on the API), but it means two deployments and CORS for no gain.

## Changes from the Vercel app

- **Safe concurrent edits.** Revisions with ETags: a stale admin tab gets told the game changed, instead of overwriting it.
- **Atomic turns.** A turn and the document now save in one write. The old app made two separate requests, so a failure between them left the ledger out of step.
- **Cheaper polling.** Viewers get 304 when nothing changed, and the 1-second server cache stops a full table from multiplying Redis reads.
- **Server-side checks.** Turn ids must match their records, and only the last turn can be undone.
- **Lockout.** Repeated wrong admin passwords are locked out for 10 minutes.
- **Saved draft.** The collect-income draft is kept in the browser, so a reload mid-turn doesn't lose it.
- **Clearer undo button.** It names the turn it will undo, and waits for saves still in progress.
- **Game deletion.** Settings now has a delete button with a confirmation step.
- **Fixes:** the saved `income` value now records the territory income actually used (the old app stored 0 unless you typed a number by hand). `/admin.html` redirects to `/admin/`.
