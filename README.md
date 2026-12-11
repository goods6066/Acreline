# SaaS landing page

Live at **https://www.acreline-ai.com** (custom domain; `acreline-ai.com`
redirects to it) and **https://acreline-ai.freebuff.site** (the Freebuff address,
kept as a working fallback until the custom domain resolves).

A dark, animated marketing page for a software product: hero with a product
mock, logo cloud, feature bento, how it works, a deal-feed preview, metrics,
pricing, FAQ, email capture and footer. Every section is its own component and
all copy lives in one file.

## Run it

```sh
bun install
bun run dev        # http://localhost:5173 (Vite + the Worker in workerd)
bun run build      # dist/client (assets) + dist/saas_landing/index.js (Worker)
```

## Edit it

- `src/content.ts` holds every string, price and link. Start there.
- `src/sections/*` are the page sections. `src/App.tsx` stacks them; delete or
  reorder lines there to remove or move a section.
- `src/styles.css` holds the design tokens (colours, radii, fonts, keyframes).
  Everything rounded is a squircle via `corner-shape`; true circles use `.round`.
  Bordered surfaces use the `depth` utility instead of a border: an inset edge
  plus a top highlight, the same treatment as the Freebuff desktop app. The
  element must be positioned; recolour the edge with `--depth-edge`.
- `src/worker/index.ts` is the Cloudflare Worker. `/api/subscribe` validates the
  address and writes it to the `subscribers` table in the `DB` D1 database. The
  table is created on the first signup, so no migration step is needed. A new
  address is also sent the invite email, through Resend (see below).

## Signups

Emails are stored lowercase and deduplicated by the table's unique index. A
repeated address returns the same success response as a new one. If the `DB`
binding is missing the endpoint answers `503` instead of pretending to save.
Local signups live in `.wrangler/state`; inspect them with:

```sh
bunx wrangler d1 execute DB --local --command "select email, created_at from subscribers order by id desc"
```

### The invite email

A new address is emailed the message the form promises — one email that
confirms the signup and says the invite follows when the market opens. It is
sent from `src/worker/mail.ts` with a plain `fetch` to Resend's HTTP API, so
there is no SDK and no SMTP. Two bindings switch it on:

| Binding | Value |
| --- | --- |
| `RESEND_API_KEY` | A Resend API key. Use a sending-only key restricted to the domain once the domain is verified. |
| `MAIL_FROM` | The sender, e.g. `Acreline AI <invites@mail.example.com>`. The domain must be verified in Resend. |
| `MAIL_REPLY_TO` | Optional reply-to address. |

Set them under Sites → Secrets → Production (this project has no plain
variables UI, and a binding set as a secret is just as readable from `env`).
`GET /api/health` reports `email: true` once both required bindings are
present. Until then signups still save and no mail is attempted; a Resend error
or outage is logged and never turns a saved signup into an error response.

Only a row that was actually inserted triggers a send, so submitting the same
address again sends nothing. The email links the opt-out to `/unsubscribe` on
the origin that served the request, and it repeats the site's promise that only
the address is stored.

### Inviting the list you already have

Signups from before the email existed have no `invited_at`, so the owner route
takes them in batches:

```sh
TOKEN=...   # the value saved under Sites → Secrets

# who would be mailed, and how many are left
curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"dryRun":true}' https://acreline-ai.freebuff.site/api/subscribers/invite

# mail the next batch (default 20, at most 100 per call)
curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"limit":50}' https://acreline-ai.freebuff.site/api/subscribers/invite
# {"ok":true,"sent":50,"failed":0,"failures":[],"remaining":0}
```

Each row is claimed before it is mailed, so two calls cannot mail the same
address, and a failed send is put back to be retried by the next call. The route
answers `503` until email is configured, so a batch never silently does nothing.

The batch is also clamped to what is left of a single global daily cap, which
`dryRun` reports as `dailyRemaining`. Repeat the call until `remaining` is `0`;
when the day's allowance is spent the route answers `429` with a `Retry-After`
countdown to the next midnight UTC.

### Keeping the form honest

Three guards sit in front of the public form, all cheap:

- **Honeypot.** The form carries a hidden `acrel_ref` field no person can
  reach: offscreen, out of the tab order, out of the accessibility tree, and
  marked with the ignore attributes autofill and password managers honour
  (`autocomplete="off"`, `data-1p-ignore`, `data-lpignore`, `data-form-type`).
  A submission with it filled is stored with `source = 'landing-honeypot'` and
  never mailed — so an autofill false positive cannot silently lose a real
  address, and a script cannot use the form to mail one. The backfill skips
  those rows; look at them in the export and either delete them or mail by hand.
  If the same address later arrives cleanly, the row is promoted to normal.
- **Per-connection limit.** `src/worker/limits.ts` allows 5 signups an hour per
  connection, counted in D1 (`signup_attempts`) so it survives isolates and
  deployments. The counter is keyed by a one-way SHA-256 digest of the
  connection's address, so no IP is stored. Over the limit answers `429` with
  `Retry-After`. It slows a single script; it is not a defence against many
  addresses.
- **Daily cap.** `src/worker/quota.ts` keeps one counter per UTC day in
  `mail_quota`, and every invite takes a slot from it before it is sent — the
  signup path and the owner backfill share that one budget. Taking a slot is a
  single atomic `INSERT … ON CONFLICT … WHERE sent + excluded.sent <= ?`, so
  concurrent isolates cannot overshoot `INVITE_DAILY_CAP` (100, the free Resend
  plan's daily allowance). A failed send gives its slot back, so the cap counts
  deliveries rather than attempts. When the day is full a signup still succeeds
  and simply gets no mail.

### Opting out

The page promises people can opt out any time, so every subscriber can do it
without an account or a secret:

- `/unsubscribe` is a small form (the Worker serves the document itself, since
  the site has no router). The footer links to it.
- `POST /api/unsubscribe` with `{"email": "..."}` deletes that one address and
  answers `{"ok": true}`.

```sh
curl -sS -X POST -H "Content-Type: application/json" \
  -d '{"email":"someone@example.com"}' \
  https://acreline-ai.freebuff.site/api/unsubscribe
# {"ok":true}
```

The address is trimmed and lowercased like a signup. The answer is the same
whether or not the row existed, so nobody can use the endpoint to check who is
on the list. The row is deleted rather than flagged, which matches the FAQ
("we store the email address you submit and nothing else"); a later signup from
the same address simply starts over. Only `/api/subscribers` needs
`SUBSCRIBERS_TOKEN`; opting out never does.

### Privacy and terms

The footer's Privacy and Terms links resolve to pages the Worker serves, not to
the single-page app: `/privacy` and `/terms` are documents in
`src/worker/legal.ts`, with the same no-router approach as `/unsubscribe`. The
privacy page repeats the promise the form and the invite email make — the signup
row holds the address, when it was submitted and whether the invite went out —
and it names the one other thing written, the hourly per-connection counter in
`signup_attempts` (keyed by a hash of the connection, never an address). If what
the code stores changes, that page changes with it.

### Reading the list

The Worker writes signups, and the owner-only route below serves them back.
Against a database in your own Cloudflare account
(`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exported, and the database
id passed instead of `DB`):

```sh
# every signup, newest first
npx wrangler d1 execute <database-id> --remote --command "select id, email, source, created_at from subscribers order by id desc"

# one email per line, for an email-provider import
npx wrangler d1 execute <database-id> --remote --json --command "select email from subscribers order by id" | jq -r '.[0].results[].email' > signups.csv

# remove a row, e.g. a test address
npx wrangler d1 execute <database-id> --remote --command "delete from subscribers where email = 'someone@example.com'"
```

Swap `--remote` for `--local` to run the same queries against the dev database.
A database Sites provisions lives in the hosting account, not in your own
Cloudflare account, so those `--remote` commands cannot reach it, and Sites
shows only the `DB` binding and its storage usage, with no table browser or
export. Use the route below for production.

### Exporting from production

The owner routes in `src/worker/index.ts` read and prune the list for whoever
holds the owner token. They are shut until you set a secret, so they are never
public by default:

1. Open Sites → Secrets → Production and add `SUBSCRIBERS_TOKEN` with a long
   random value, e.g. the output of `openssl rand -hex 32`. Until it exists the
   route answers `503`.
2. Send that value as a bearer token:

```sh
TOKEN=...   # the value you saved under Sites → Secrets

# JSON: { count, truncated, subscribers: [{ id, email, source, created_at }] }
curl -sS -H "Authorization: Bearer $TOKEN" https://acreline-ai.freebuff.site/api/subscribers

# CSV, ready for an email-provider import
curl -sS -H "Authorization: Bearer $TOKEN" "https://acreline-ai.freebuff.site/api/subscribers?format=csv" > signups.csv
```

A missing or wrong token gets a `401` with no rows, and every response is
`Cache-Control: no-store`. The route reads the table a thousand rows at a time
and stops at 20,000; the JSON says `"truncated": true` if that cap is reached.

To remove a single address, such as a test signup, send the same token with
`DELETE` and the address in the JSON body (never in the URL, so it stays out of
request logs):

```sh
curl -sS -X DELETE -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"email":"someone@example.com"}' \
  https://acreline-ai.freebuff.site/api/subscribers
# {"ok":true,"deleted":1}  ·  404 when the address is not on the list
```

The address is trimmed and lowercased first, matching how signups are stored,
and only that one row is deleted. For local development, put
`SUBSCRIBERS_TOKEN=...` in `.dev.vars` (ignored by git) and call the same paths
on the dev server.

## Deploy with Freebuff Sites

`deploy.json` already points at the build output. Add a D1 database named `DB`
to the environment (Sites → Storage), then after `bun run build` deploy with the
`sites_deploy` tool (or the Sites API) from this directory. The deploy attaches
the database binding; without it the form returns `503` while the rest of the
site keeps working.

## Custom domain

Served from `www.acreline-ai.com`, connected in Sites → Domains (Production) as
a Cloudflare-for-SaaS custom hostname. Freebuff Sites accepts a subdomain only,
not the apex, so `acreline-ai.com` redirects to `www` at Cloudflare.

DNS in the Cloudflare zone for `acreline-ai.com` (DNS → Records):

| Type | Name | Content | Proxy |
| --- | --- | --- | --- |
| CNAME | `www` | `4c8ce348e696ed4fadd0b0ae6ecfb7b52f84ca4c3e1c55f5.customers.freebuff.site` | Off |
| TXT | `_freebuff.www` | `freebuff-verify=4c8ce348e696ed4fadd0b0ae6ecfb7b52f84ca4c3e1c55f5` | — |
| AAAA | `@` | `100::` | On |

The AAAA record is a placeholder for the apex redirect (Rules → Redirect
Rules: `acreline-ai.com` → `https://www.acreline-ai.com`, keep the path).
The CNAME target and the TXT value are issued when the hostname is connected;
removing and reconnecting the domain produces new ones, and they must be
copied from the Domains panel when that happens.
