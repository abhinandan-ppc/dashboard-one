# Dashboard One

Industrial planning, yard management and logistics dashboards for Jindal Steel Angul (Plate Mill).

## Environments and branches

| Environment | URL | Branch |
| --- | --- | --- |
| Production | [pmppc.vercel.app](https://pmppc.vercel.app) | `main` |
| Development | [pmppc-dev.vercel.app](https://pmppc-dev.vercel.app) | `dev` |

Commit day-to-day work to `dev`. Review the development deployment before promoting it to production. Promote changes by merging `dev` into `main`; do not force-push or rewrite shared history. Pushing a connected branch triggers its configured Vercel deployment.

## Dashboards

| Page | Purpose |
| --- | --- |
| `index.html` | Hub, authentication, shared theme controls and sheet synchronization |
| `PM-Yard.html` | Yard visualization, inventory summaries and management controls |
| `Rake-Planner.html` | Rake prediction, order details, planning and wagon loading |
| `Truck-Dashboard.html` | Truck logistics and order tracking |
| `Plate-Tracker.html` | Plate tracking and workbook-based stock views |
| `Plate-Tagging-Tool.html` | Plate tagging and order/grade matching |
| `Order-Status-Report.html` | Order status reporting |
| `Grade-Clubbing-Matrix.html` | Grade compatibility and clubbing |
| `SMS-Heat-Planner.html` | SMS heat planning |
| `SMS Heat Planner Daily.html` | Daily heat planning |
| `SMS Heat Planner Monthly.html` | Monthly heat planning |
| `VDO-Generator.html` | VDO generation |
| `admin.html` | Access administration |

## Latest interface updates

- Refreshing an open dashboard targets its configured sheet dependencies instead of refreshing every source.
- Shared edge overscroll stretches the scrollable content and returns it to rest.
- Rake Predictor separates regions into their own sections, with adaptive siding-card columns and larger rake names.
- Rake Planner's Simulator is a tab beside Actual plan and Rake predictor; its tab hides the Planner sidebar. It offers All rakes, non-export All, and per-rake views, with side-by-side dropdown multi-select filters for region/state (STO)/city/supply conditions above a full-width map that follows the application theme. The map shows city distances and forward/reverse routing for the selected rake, and lets users select customers whose orders appear in the results table. The table groups FG (FG UR Stock) and WIP (Plate Stock minus FG UR Stock) under Plate stock, followed by BTR, Slab stock, BTC, Issued and BTP. A selected rake shows only domestic items from the other listed rakes.
- Plan, AI, Map and Excel share one segmented pill with dividers.
- Order details uses an integrated card footer with a matching separator and visible keyboard focus.
- Classic and Neomorph use IBM Plex Sans with monospaced technical figures, quiet surfaces and consistent controls. Modern retains its product-sans styling.
- Dashboard labels use text instead of decorative emojis. Cursor glow, card tilt and the hub startup animation have been removed.
- PM Yard inventory readouts remain flat instead of receiving generic card glow/tilt. Classic and Neomorph menus use opaque surfaces and theme-specific controls.
- PM Yard's Modern (Glassmorphism) menus retain translucent backgrounds and backdrop blur; opaque overrides are scoped to Classic and Neomorph.

Theme styling is shared through `theme.css` and initialized by `theme-boot.js`. Edge overscroll lives in `edge-stretch.js`. See `DESIGN-CONTEXT.md` and the theme-specific design documents before changing presentation.

## Architecture

The frontend consists of standalone HTML pages and shared JavaScript/CSS. Some pages, including Rake Planner, use browser-loaded React and Babel; there is no frontend build step.

Server-side routes live in `api/`, with Google OAuth and session handling in `api/auth/` and `api/_session.js`. `middleware.js` protects routes, while the hub checks the session to show its sign-in/user menu. Access policies also depend on the configured domain and application permissions.

`package.json` requires Node.js 18 or newer and declares `@vercel/functions`. It currently defines no npm scripts.

## Configuration

Set secrets in the deployment environment or an ignored local environment file. Never commit credentials.

| Variable | Purpose |
| --- | --- |
| `SESSION_SECRET` | Session-cookie signing |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth |
| `ALLOWED_DOMAIN` | Allowed Google Workspace domains |
| `SHEETS_SA_CLIENT_EMAIL`, `SHEETS_SA_PRIVATE_KEY` | Google Sheets service-account access |
| `ADMIN_EMAILS` | Access administrators |
| `BLOB_READ_WRITE_TOKEN` | Access-registry storage |
| `GOOGLE_SA_CLIENT_EMAIL`, `GOOGLE_SA_PRIVATE_KEY`, `GOOGLE_SA_IMPERSONATE` | Directory integration, when enabled |
| `DATABASE_URL` | PostgreSQL connection used only by the local migration/gateway process |
| `PLATE_TRACKER_GATEWAY_TOKEN` | Shared bearer credential for loopback gateway requests and the relay database agent |
| `PLATE_TRACKER_GATEWAY_URL` | Loopback gateway URL, normally `http://127.0.0.1:3200` |
| `AUTOMATION_RELAY_URL` | Existing Cloudflare Worker relay URL, for example `https://relay.example.com` |
| `AUTOMATION_RELAY_SECRET` | Server-only relay control secret used by Vercel |
| `DATABASE_AGENT_SECRET` | Secret used to authenticate the on-prem relay database agent |

AI routes have additional `OMNIROUTE_*` settings; configure them only when using that integration. See the relevant files in `api/` for feature-specific settings.

## Local development

For a fresh checkout:

```sh
git clone https://github.com/abhinandan-ppc/dashboard-one.git
cd dashboard-one
npm install
npx vercel dev
```

Configure the required environment variables before testing authentication or live data. Static preview alone cannot serve API routes.

This working environment also supports VS Code Live Preview at `http://127.0.0.1:3000` with the local API helper on port `3100`. If the ignored helper and its credentials have been provisioned locally, start it with:

```sh
node local-auth.mjs
```

`dashboard-api-url.js` routes localhost API requests to `http://127.0.0.1:3100`, except Plate Tracker database endpoints, which use port `3200`. Verify data loading through the Live Preview page, not just the API endpoint. The helper is not included in a fresh clone; use Vercel local development or obtain the approved local tooling. There is no `npm run dev` script.

### Plate Tracker local database

### Plate Tracker database setup (local PC and on-prem)

One idempotent command creates the database, applies migrations, and writes a
git-ignored `.env.database` (connection string, random gateway token):

```powershell
$env:PGPASSWORD = '<postgres password>'   # optional: PGHOST, PGPORT, PGUSER, PGDATABASE
npm run db:setup
npm run db:local        # gateway on 127.0.0.1:3200; Plate Tracker's Database tab reads it directly
```

`db:local` enables `PLATE_TRACKER_LOCAL_PREVIEW=1` (from `.env.database`): the page,
served from `localhost`/`127.0.0.1:3000`, queries `/api/plate-tracker/local/*` with no
relay. Other origins: set `PLATE_TRACKER_ALLOWED_ORIGINS`.

On-prem move: install PostgreSQL and Node 22+, copy the repo, run the same
`npm run db:setup` with the on-prem `PG*` values, then delete the
`PLATE_TRACKER_LOCAL_PREVIEW` line from `.env.database`, add
`AUTOMATION_RELAY_URL` and `DATABASE_AGENT_SECRET`, and run `npm run db:gateway`
plus `npm run db:agent` (relay mode below). Use a dedicated least-privilege
database user instead of `postgres` in production. The schema is empty after
setup; no workbook importer exists yet.

The provisional PostgreSQL gateway is separate from the port-3100 helper and
listens on `127.0.0.1:3200`. It is loopback-only and currently exposes health, active
snapshot status, and a cursor-paginated order-line lookup. PostgreSQL must be
installed and running locally; it is not bundled with this repository. Set
`DATABASE_URL` in the shell, then apply migrations and start the gateway:

```powershell
$env:DATABASE_URL = 'postgresql://postgres:PASSWORD@127.0.0.1:5432/DatabaseOne'
$env:PLATE_TRACKER_GATEWAY_TOKEN = 'generate-a-long-random-secret'
npm run db:migrate
npm run db:gateway
```

To inspect or import the TCM casting workbook, run the schema-mapped dry-run
first, then run the same command without `--dry-run` to load it transactionally:

```powershell
npm run db:import:casting -- --dry-run   # db_upload/tcm-full.xlsx
npm run db:import:casting                # new snapshot, becomes active
npm run db:import:rolling -- --dry-run   # db_upload/roll-full.xlsx
npm run db:import:rolling                # skips rows dated after today (IST)
npm run db:import:fg -- --dry-run      # db_upload/fg-full.xlsx (streamed; ~450 MB sheet)
npm run db:import:fg                     # FG / finishing data
```

All three run `database/import-production.mjs <casting|rolling|finishing> [file] [--dry-run]
[--replace] [--through <date|today>]`. The npm scripts pass `--replace`, which
makes the new snapshot active and keeps the previous one as `superseded`.
`db:import:fg` also passes `--keep-unallocated`: rows with no SO + line item are
kept with a NULL order line and stay traceable by batch ID (add the flag to any
import to do the same).

The importer reads only the casting columns declared in
`plate-tracker-core.mjs`, keeps the mapped source cells for provenance, and
stores workbook-only columns nowhere. Without `--replace` it refuses to replace a different
active snapshot, and it skips the same workbook if already active.

For an on-prem host enrolled into the existing Cloudflare relay, start the
separate outbound database agent:

```powershell
$env:AUTOMATION_RELAY_URL = 'https://relay.example.com'
$env:DATABASE_AGENT_SECRET = 'generate-a-separate-long-random-secret'
$env:PLATE_TRACKER_GATEWAY_TOKEN = 'the-same-gateway-secret'
$env:PLATE_TRACKER_GATEWAY_URL = 'http://127.0.0.1:3200'
npm run db:agent
```

Configure the same Cloudflare relay URL and its control secret in Vercel:
`AUTOMATION_RELAY_URL`, `AUTOMATION_RELAY_SECRET`, and
`DATABASE_AGENT_SECRET`. The database agent connects outward to the relay, so
PostgreSQL and port 3200 remain private. Do not put database credentials or
relay secrets in `Plate-Tracker.js`, `dashboard-api-url.js`, or the HTML page.

For local page previews, `dashboard-api-url.js` routes only
`/api/plate-tracker/ticket` and `/api/plate-tracker/v1/*` requests to port 3200;
other API routes retain the port-3100 behavior. For Live Preview, configure
`AUTOMATION_RELAY_URL` and `AUTOMATION_RELAY_SECRET` in the same shell that
starts `npm run db:gateway`; configure `DATABASE_AGENT_SECRET` and the matching
`PLATE_TRACKER_GATEWAY_TOKEN` in the shell that starts `npm run db:agent`.
The gateway does not accept workbook data yet. Import filtering and loading will
be added after the source files and desired retention rules are supplied. Do
not bind this gateway to a network interface; network access needs an agreed
authentication and deployment model first.

### Database troubleshooting

The deployed site reaches PostgreSQL only through the relay agent running on the
database PC (`database/run-agent.cmd`, started by `run-gateway.cmd` at logon).

- Header says **Database host offline**: the agent is not connected. Read
  `database/agent.log`; a healthy start ends with "Relay accepted the agent".
  Only one agent may run per PC (a second exits with "Another relay agent is
  already running"); never start the agent by hand while the startup one runs.
- **Database relay unavailable**: check `AUTOMATION_RELAY_URL` and
  `AUTOMATION_RELAY_SECRET` in Vercel.
- On `localhost`, the page queries the gateway directly; `.env.database` needs
  `PLATE_TRACKER_LOCAL_PREVIEW=1`.
- Order pages are capped at about 240 KB so the relay never drops a response;
  a page can therefore hold fewer than the requested rows.

## Verification and repository scope

Before release, check all three themes in light and dark modes at mobile and desktop widths. Exercise sheet refresh, Rake Predictor region layout, details search/close, combine selection, keyboard focus and PM Yard menus.

Local diagnostics and fixtures are intentionally ignored and are not shipped with this repository. The current checkout has no tracked CI workflow or npm test script; do not assume an automated deployment gate exists. The latest local Rake Predictor run passed 12 theme/viewport combinations. The broader responsive suite passed 65 of 66 checks, with an unresolved PM Yard KPI styling assertion.

The repository tracks application runtime, API code, this README, the design-context documents and the skills lockfile. Keep `.env*`, service-account keys, production workbooks, local tools and screenshot artifacts out of commits. `skills-lock.json` records agent-skill sources; the installed `.agents/` directory remains local.
