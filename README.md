# SaaS landing page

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
  table is created on the first signup, so no migration step is needed. No mail
  is sent from the Worker; the list is there for you to import into your email
  provider.

## Signups

Emails are stored lowercase and deduplicated by the table's unique index. A
repeated address returns the same success response as a new one. If the `DB`
binding is missing the endpoint answers `503` instead of pretending to save.
Local signups live in `.wrangler/state`; inspect them with:

```sh
bunx wrangler d1 execute DB --local --command "select email, created_at from subscribers order by id desc"
```

## Deploy with Freebuff Sites

`deploy.json` already points at the build output. Add a D1 database named `DB`
to the environment (Sites → Storage), then after `bun run build` deploy with the
`sites_deploy` tool (or the Sites API) from this directory. The deploy attaches
the database binding; without it the form returns `503` while the rest of the
site keeps working.
