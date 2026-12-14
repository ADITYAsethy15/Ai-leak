# List Pulse — X list news dashboard

A live dashboard for an X/Twitter list (currently **Aiiiiii**, 15 AI accounts).
It shows the last 24/48/72 hours of posts, an AI briefing, full repost cards,
thread posts, media, and a searchable feed. Auto-refreshes every 5 minutes.

No X API key is required. It reads X's official embed timeline feed — the same
data behind embedded list widgets — and merges in each member's public
FxTwitter profile timeline. That second source is usually fresher and includes
replies/threads that the list embed filters out. No RSS, no Nitter, no login.

The AI briefing is generated server-side with the **Kilo Gateway** anonymous
free router (`kilo-auto/free`, 200 requests/hour per IP). Results are cached
for 30 minutes. If a shared hosting IP hits the anonymous limit (HTTP 429),
the briefing card offers a browser-only key field: a visitor can paste their
own free Kilo key, which is stored only in their browser and sent only to
Kilo — never to this server.

---

## What's in the zip

```
index.html        the dashboard (static, no build step)
api/digest.js     serverless endpoint that fetches + parses the list
api/summary.js    endpoint that generates the AI briefing
lib/xlist.js      X data layer (embed parser + optional X API v2)
lib/summary.js    builds the briefing prompt and calls Kilo Gateway
server.js         tiny Node server for Render/local use
package.json      no dependencies
vercel.json       Vercel config
render.yaml       Render blueprint
START-HERE.txt    short non-coder instructions
```

---

## Option A — Render (recommended, free)

Render web services allow HTTP responses up to **100 minutes**, which fits the
AI briefing comfortably. Vercel's Hobby function limit is about a minute, so
the briefing can occasionally time out there.

1. Put this folder in a GitHub repo (github.com → New repository → upload the
   **contents** of `x-list-pulse`, including `api/` and `lib/` → Commit).
2. Render dashboard → **New → Web Service** → connect the repo.
3. Runtime: **Node**. Build: `npm install`. Start: `node server.js`.
4. Create the service. It serves the page and both APIs from one URL.

Or use the included `render.yaml` via **New → Blueprint**. The blueprint sets
`KILO_MAX_TOKENS=12000` and generous AI timeouts.

Notes:

- The first briefing can take 30–120 seconds (free model + slow X hydration).
  After that it is cached for 30 minutes.
- Render free instances sleep after ~15 idle minutes; the first visit after
  sleep can take ~30 seconds to wake.

## Option B — Vercel (free, feed works great)

1. Go to **https://vercel.com/new** and sign in with GitHub.
2. Put this folder in a GitHub repo (same upload as above).
3. In Vercel, **Import** that repo. Leave every build setting untouched.
4. Click **Deploy**. You get a URL like `https://your-app.vercel.app`.

No environment variables are required. `vercel.json` already allows the
summary function up to 60 seconds; on Render there is no such cap.

Command-line alternative:

```bash
cd x-list-pulse
npx vercel
```

## Local test (optional)

```bash
cd x-list-pulse
node server.js
# open http://localhost:3000
```

Requires Node 18 or newer.

---

## Optional settings

Set these as environment variables on Vercel/Render:

| name | purpose |
| --- | --- |
| `X_LIST_ID` | point it at a different list (default `2123123840767439066`) |
| `X_BEARER_TOKEN` | use the official X API v2 instead of the embed feed; gives guaranteed full-history pagination (needs a paid X API tier) |
| `HYDRATE_LIMIT` | how many long posts to expand per digest request (default 12) |
| `MERGE_PROFILES` | set to `0` to disable per-account FxTwitter profile merging (default on) |
| `KILO_MODEL` | briefing model (default `kilo-auto/free`) |
| `KILO_MAX_TOKENS` | completion budget for Auto Free (default `12000`) — free reasoning models spend a lot of tokens thinking, so this needs headroom |
| `KILO_TIMEOUT_MS` | primary briefing timeout in ms (Render default `180000`) |
| `KILO_FALLBACK_MODEL` | free fallback model, used only if Auto Free returns no text (default `reflection/beam-contributor`) |
| `KILO_FALLBACK_TIMEOUT_MS` | fallback timeout in ms (Render default `90000`) |

If Auto Free ever returns only internal reasoning with no visible text, the
server automatically retries once with the free fallback model. The briefing
card shows which model actually answered.

The member list used for the "quiet accounts" report lives in
`lib/xlist.js` (`MEMBERS`) and in `index.html` (`MEMBERS`). Change both if you
switch lists.

---

## The coverage detail

X's list embed alone exposes the ~60 newest posts and filters out many
replies/conversations. To get closer to the real list timeline, the server
also merges each member's public FxTwitter profile timeline (including
replies), dedupes by post ID, and sorts newest first. In testing this raised
coverage from ~32h to roughly 65–71h, caught posts the list embed missed
(e.g. member replies), and refreshed faster than the embed snapshot.

The page also keeps a local history in **your browser** (localStorage), so
after a few visits the 48h and 72h selectors fill up further.

The AI briefing asks the server for its full 72h window and includes every
post, thread reply, reply, and repost it can fetch (up to a safety cap of 600
items). Coverage still depends on what the public feeds return that hour.

If you need a guaranteed full window on the very first visit, add
`X_BEARER_TOKEN` (X API Basic plan or higher). The server then pages through
`/2/lists/:id/tweets` and ignores the embed limit.

## Features

- **AI briefing** — headline, 4–5 bullets, and a bottom line summarizing the
  whole window (posts, threads, replies, and reposts).
- **Full reposts** — each repost shows the original author, full text, media,
  and the original engagement counts, with a link to the original post.
- **Threads** — a member replying to themselves (`@self ...`) is kept in the
  feed and tagged **thread**. Replies to other people are hidden behind the
  **Replies** toggle so the feed stays readable.
- **Search + account filter**, 24h/48h/72h window switch, media thumbnails,
  quote posts, top accounts, and quiet-account report.

## Troubleshooting

- **"Could not refresh / API route not reachable"** — you deployed only
  `index.html` to a static host. The `api/` functions (or `server.js` on
  Render) must be deployed too.
- **Briefing says it could not generate / HTTP 429** — the server's anonymous
  free lane hit Kilo's limit (common on shared hosting IPs like Render). The
  briefing card shows a key field: paste your own free Kilo API key there.
  It is stored only in that browser and sent only to Kilo, never to this
  server, so one visitor's key is never shared with everyone else. Get a key
  at app.kilo.ai → Your Profile (personal account) → scroll to the bottom →
  copy API key. The feed itself keeps working without the briefing.
- **"timeline data missing"** — X changed the embed layout, or blocked the
  server's IP. The page keeps showing the last saved data; check the host logs.
- **Only ~32h on first load** — expected without an X token; see coverage above.
- **Old data** — press the refresh button, or wait 5 minutes.

## API

`GET /api/digest?hours=48` returns:

```json
{
  "ok": true,
  "source": "embed",
  "list": { "id": "...", "name": "Aiiiiii", "members": 15, "url": "..." },
  "generated_at": "2026-12-14T01:30:00.000Z",
  "coverage_hours": 31.8,
  "stats": { "posts": 52, "accounts": 10, "reposts": 11, "fetched": 63 },
  "quiet": ["icedritual", "Lentils80"],
  "posts": [ ... ],
  "reposts": [ ... ]
}
```

`GET /api/summary?hours=72` returns:

```json
{
  "ok": true,
  "source": "kilo",
  "model": "reflection/beam-contributor",
  "route": "fallback",
  "summary": {
    "headline": "...",
    "bullets": ["...", "..."],
    "bottom_line": "..."
  },
  "generated_at": "2026-12-14T02:30:00.000Z",
  "post_count": 64,
  "coverage_hours": 32.4,
  "cached": false
}
```

The endpoints allow cross-origin GET, so the static `index.html` can also be
hosted anywhere and pointed at a deployed API:

```
https://your-static-site/index.html?api=https://your-app.onrender.com/api/digest
```

Source data: X's official embed feed. Long posts are expanded through
FxTwitter's free status endpoint, falling back to X's own `tweet-result`
endpoint; everything else comes straight from X.

Privacy note: the briefing sends **public posts only** to Kilo's free router.
Free-model providers may log prompts, so don't feed private text into it.
