# Global 1940 turn clock and IPC ledger: .NET 10 + React

A rewrite of `../vercel-app/`: a **.NET 10 REST API** and two **TypeScript/React** frontends, shipped as one Docker image.

- **Admin panel** (`/admin/`): turn clock with limits, grace, timeouts, dice pauses and IPC penalties; the collect-income step (purchases, territories, capital, every national objective); undo; ledger; settings. Password protected.
- **Player panel** (`/`): live clock, treasuries, territories, history, the purchase planner, and everyone's breakthroughs. Read-only, open to anyone with the link.
- **Table display** (`/display`, or `/display?game=<id>`): a full-screen clock for an external monitor or TV. It shows the power playing in its colour, a large countdown, dice pauses, grace and penalties, breakthroughs, who is next, and the round's turn order. The timer turns amber in the last minute and red when over time, and the background pulses once penalties start. Move the mouse to show the Full screen button; the cursor hides after 3 seconds, and the page asks the browser to keep the screen awake. Linked from both panels' headers.
- **Reset timer** (admin Clock tab): puts the current turn back to its full limit, stopped, after a second click to confirm. A timeout taken that turn is given back.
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
| `GET /api/games/{id}/events` | live stream (server-sent events): `event: state` with `{id, rev, doc, turns}` at once and after every change, `hello` if `?rev=` / `Last-Event-ID` is already current, `gone` when deleted. Closes after `STREAM_SECONDS`; clients reconnect |
| `POST /api/games` | create from `{doc}`; returns `{id, rev}` (201) |
| `PUT /api/games/{id}` | replace the document: `{doc}` + `If-Match: "rev"` |
| `DELETE /api/games/{id}` | delete the game and its turns |
| `PUT /api/games/{id}/turns/{turnId}` | save a turn record and the document in one atomic write: `{turn, doc}` + `If-Match` |
| `POST /api/games/{id}/undo` | remove the last turn and save the restored document atomically: `{turnId, doc}` + `If-Match` |

Every write bumps `rev`. A write based on an old `rev` gets **412**, so two admin devices can't silently overwrite each other (the Vercel app let the last write win). A write without `If-Match` gets 428. The document shape is in `web/shared/src/types.ts`; the server checks only `name`, `cur.round`, `cur.idx`, `banks`, `settings` and a 400 KB size limit.

Configuration (environment variables):

| Variable | Meaning |
|---|---|
| `ADMIN_PASSWORD` | required for any write |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash REST URL and token (set by Vercel's Upstash integration). `UPSTASH_REDIS_REST_URL` / `_TOKEN` also work. Without them, games are saved as files in `DATA_DIR`. |
| `DATA_DIR` | folder for file storage (default `./data`; the image uses `/tmp/aa40-data`, wiped on restart) |
| `PORT` | port to listen on (the image defaults to 8080) |
| `STREAM_SECONDS` | how long one live stream stays open before the client reconnects (default 240, under Vercel Hobby's 300 s request limit) |
| `STREAM_CHECK_MS` | how often a stream checks storage for changes saved by another server instance (default 1000) |
| `ALLOWED_ORIGINS` | comma-separated origins, only if the frontends are hosted on a different domain from the API |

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

## Live updates

Every screen (admin, player view, table display) listens to the game's event stream, so when the admin starts, pauses, resets or ends a turn, the others update within a moment instead of on their next poll.

- A save wakes the streams on the same server instance at once. If the host runs more than one instance, each stream also checks storage every second, so at worst it's about a second late (one shared read per game per instance, thanks to the storage cache).
- A hidden tab (phone locked, tab in the background) closes its stream and catches up the moment it's shown. Browsers throttle timers in background tabs, sometimes to once a minute, which is the most likely cause of the old delay.
- If the stream can't get through (a proxy that buffers responses, say), screens fall back to polling every 3 s and try the stream again later. The status line says which: "Live: updates instantly" or "checking every few seconds". On the table display, a small dot in the top-left corner is green when live, amber when polling and red when offline.
- After an hour with no changes, a screen stops streaming and checks every 10 s, so a display left on overnight doesn't keep the server busy. The next change turns streaming back on.

## Tests

```sh
cd server && dotnet test     # 24 tests: API, live stream, both stores, Lua scripts, cache, lockout
cd web && npm run typecheck && npm test   # 27 tests: ledger, convoy and breakthrough maths, live-feed fallbacks + end to end against the real API (admin, player, table display)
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
5. **Deploy**, or redeploy so the variables take effect.
6. **Check** `https://<project>.vercel.app/api/health`. It should say `"storage":"upstash"`.
7. **Use it:** run the game from `https://<project>.vercel.app/admin/` and share `https://<project>.vercel.app/` with the players (`/?game=<id>` opens a particular game).

Limits to know about: Vercel scales the container to zero after 5 minutes without traffic, so the first page load after a break is slower; open screens keep it awake during a game. Vercel bills memory while a request is open, so live streams count as time the instance is in use. That is why screens close their stream when hidden or after an hour without changes. A weekly game night stays well inside the free allowance. Vercel's docs don't say whether the container runtime streams responses; if it buffers them, screens show "checking every few seconds" and keep working by polling. Hobby projects are paused if they go over the free usage, which this app won't come close to. Because it's a beta, behaviour may change: if it gives you trouble, use option B with the same image.

From the command line instead of the dashboard: `npm i -g vercel`, then `cd dotnet-app`, `vercel link`, `vercel env add ADMIN_PASSWORD`, `vercel env add PORT`, `vercel deploy --prod`. The Upstash database still has to be connected in the dashboard.

### Option B (fallback): Render free web service + Upstash

Render runs the same Dockerfile and has a stable free tier. Free services sleep after 15 minutes without traffic and take about a minute to wake, so **open the site about a minute before the game starts**. You get 750 free hours a month.

1. **Database:** create a free Redis database at console.upstash.com, and copy its **REST URL** and **REST token** (from the REST API section).
2. **Blueprint:** in Render, **New → Blueprint**, then pick the repository. It reads `dotnet-app/render.yaml`. If `dotnet-app` is the repository root, delete the `rootDir` line first.
3. **Environment variables:** fill in `ADMIN_PASSWORD`, `KV_REST_API_URL` (the REST URL) and `KV_REST_API_TOKEN`. Render sets `PORT` itself.
4. **Deploy.** Then check `https://<service>.onrender.com/api/health`.

### Not recommended

- **Azure App Service F1:** runs .NET natively, with no Docker needed. But the free tier allows only 60 CPU minutes a day, and several devices polling for a whole evening can use that up mid-game.
- **Splitting the hosts** (frontends on Vercel static hosting, API on Render): it works (build the frontends with `VITE_API_BASE=https://<api-host>` and set `ALLOWED_ORIGINS` on the API), but it means two deployments and CORS for no gain.

## Changes from the Vercel app

- **Safe concurrent edits.** Revisions with ETags: a stale admin tab gets told the game changed, instead of overwriting it.
- **Atomic turns.** A turn and the document now save in one write. The old app made two separate requests, so a failure between them left the ledger out of step.
- **Live updates.** Changes are pushed to every screen over a server-sent event stream instead of waiting for a poll (see [Live updates](#live-updates)). The fallback poll gets 304 when nothing changed, and the 1-second server cache stops a full table from multiplying Redis reads.
- **Server-side checks.** Turn ids must match their records, and only the last turn can be undone.
- **Lockout.** Repeated wrong admin passwords are locked out for 10 minutes.
- **Saved draft.** The collect-income draft is kept in the browser, so a reload mid-turn doesn't lose it.
- **Clearer undo button.** It names the turn it will undo, and waits for saves still in progress.
- **Game deletion.** Settings now has a delete button with a confirmation step.
- **Fixes:** the saved `income` value now records the territory income actually used (the old app stored 0 unless you typed a number by hand). `/admin.html` redirects to `/admin/`.
