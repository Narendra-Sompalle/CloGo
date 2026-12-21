# Deploy CloGo

The React build and FastAPI app can run on one origin or on separate hosts. Leave
`VITE_API_BASE_URL` empty when the frontend forwards `/api` to FastAPI. For separate
hosts, set it at build time to the API's public HTTPS origin and put the exact
frontend origin in `CORS_ORIGINS`. Use custom subdomains on the same site for
browser session cookies. Configure `OAUTH_FRONTEND_URL` with the public frontend
origin and `OAUTH_CALLBACK_BASE_URL` with the browser-visible callback origin.

## Database and runtime

Use Neon's pooled `DATABASE_URL` in Linux containers. Both `postgresql://` and
`postgresql+psycopg://` work. The image bundles a current libpq through
`psycopg[binary]` and retains `sslmode=require` and `channel_binding=require`
if present in the URL. Upgrade an older driver that rejects channel binding.
Set `MIGRATION_DATABASE_URL` to a direct Neon connection string with schema
permissions if the app uses a separate role. Run `alembic upgrade head` once
from `backend/` with the Linux dependencies before routing traffic to a release.

Supply `GEMINI_API_KEY` as a runtime secret. `AI_RUNTIME=auto` selects ADK when
installed and Gemini REST otherwise. Explicit overrides are `adk` and `rest`.
`GET /api/health` reports the selection. `GET /health/ready` checks PostgreSQL.
The Docker images use the injected `PORT` or default to 8080.

`APP_PROFILE=auto` selects `full` on standard Python and `edge` on Workers
and Pyodide. `full` registers all routers and starts the configured background
jobs. `edge` loads route groups as matching requests arrive and leaves
background jobs to the Linux service.

## Cloudflare

The Python Worker project is named `cloud-learn`, matching
`backend/wrangler.jsonc`. The React Worker and Pages configs refer to it
through the `PYTHON_API` service binding.

| Deployment | Root | Build | Deploy |
| --- | --- | --- | --- |
| Python Worker | `backend` | `uv sync --locked` | `uv run pywrangler deploy` |
| React on Workers | `frontend` | `npm ci && npm run build` | `npx wrangler deploy` |
| React on Pages | `frontend` | `npm ci && npm run build` | `npx wrangler pages deploy dist --config wrangler.pages.jsonc` |

For Python Worker Git Builds, set build variable `SKIP_DEPENDENCY_INSTALL=1`.
Pywrangler installs the Worker dependencies from `backend/pylock.toml`.
Wrangler stages the shared backend source with `worker.py`. The snapshot
loads the Workers SDK and liveness handler. FastAPI loads on the first
application request, and the ORM registry loads with the first
database-backed route group. From `backend/`, run `uv run pywrangler dev`
to start the Worker locally.

| Routes | Where they run |
| --- | --- |
| `/api/health`, `/health/live` | Python Worker. |
| `/health/ready` | Python Worker with Hyperdrive, or Linux when the request is routed to the origin. |
| Catalog, learning data, and other compatible routes | Shared FastAPI handlers on the Worker with Hyperdrive. |
| Auth and invitations, AI generation and guest previews, payment operations, exam dumps, PDF and image rendering, file-backed media, and API docs | Full-profile FastAPI service via `API_ORIGIN`. |

Set `API_ORIGIN` on `cloud-learn` to the HTTPS origin running the same
`backend/` in full mode. Configure CORS for the frontend on both services.
Leave `API_ORIGIN` unset on the React Worker or Pages project to route API
traffic through `PYTHON_API` and use edge route loading. If you set
`API_ORIGIN` on the frontend gateway, it sends application requests
straight to Linux. Leave `VITE_API_BASE_URL` empty when serving the React
app through this gateway. Configure `GEMINI_API_KEY`, `AI_RUNTIME`, and
`DATABASE_URL` on the Linux service. For Pages Git builds, set the output
directory to `dist` and configure `PYTHON_API` in the Pages dashboard.

To run database-backed routes on the Python Worker, create a Hyperdrive configuration
with a direct Neon endpoint and a role that can connect to the database.
Disable query caching and add the configuration ID as `HYPERDRIVE` in
`backend/wrangler.jsonc`. Hyperdrive manages the credentials. With
`API_ORIGIN` configured and no Hyperdrive binding, the Python Worker forwards
application requests and readiness to Linux.

See [Python startup snapshots](https://developers.cloudflare.com/workers/languages/python/how-python-workers-work/),
[Hyperdrive for Neon](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/),
and [Pages Functions configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/).

## Linux hosts

For API-only deployments, use the Dockerfile in `backend/`. The repository-root
Dockerfile also builds React and serves both frontend and API from one origin.
It uses the relative `/api` base. On an API-only deployment, point your frontend
gateway or Vite build to the API service.

### Google Cloud Run

From the repository root, with the project and region selected and Secret
Manager secrets created, deploy the API using:

```sh
gcloud run deploy clogo-api --source backend --region "$REGION" --allow-unauthenticated --port 8080 --set-env-vars "AI_RUNTIME=auto,CORS_ORIGINS=$FRONTEND_ORIGIN,OAUTH_FRONTEND_URL=$FRONTEND_ORIGIN,OAUTH_CALLBACK_BASE_URL=$CALLBACK_ORIGIN" --set-secrets DATABASE_URL=clogo-database-url:latest,GEMINI_API_KEY=clogo-gemini-api-key:latest
```

Use `--source .` for the combined image. The Cloud Run service identity needs
access to the listed secrets. For continuous expiry/mail processing on Cloud
Run, configure instance-based CPU and a minimum instance, or run the jobs on
another always-on instance using the same database. For durable certificate
files, mount persistent NFS storage at `/app/var/objects`. Cloud Run's default
container filesystem is temporary.
[Cloud Run source deployment](https://docs.cloud.google.com/run/docs/deploying-source-code) ·
[Billing and CPU settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings)

### Render, Railway, and VPS

| Host | Settings |
| --- | --- |
| Render | Docker Web Service, root `backend`, Dockerfile `./Dockerfile`, context `.`, no start override, health check `/api/health`. Use root `.` for combined hosting. |
| Railway | Service root `/backend`, auto-detected `Dockerfile`, no start override, health check `/api/health`. Use root `/` for combined hosting. |
| Docker or VPS | `docker build -t clogo . && docker run --env-file /path/to/runtime.env -p 8080:8080 -v clogo-objects:/app/var/objects clogo`. Build with context `backend` for API only. |

Set Linux runtime variables and secrets in the host dashboard or server env
file. Mount a Render disk or Railway volume at `/app/var/objects` when keeping
files on that service. Run the migration as a pre-deploy command if the host
supports it, or run `docker run --rm --env-file /path/to/runtime.env clogo alembic
upgrade head` once before starting the VPS container.
[Render monorepo settings](https://render.com/docs/monorepo-support) ·
[Railway Docker builds](https://docs.railway.com/builds/dockerfiles)

## Vercel and Netlify

Host the React build with root `frontend`, command `npm run build`, and output
`dist`. The included platform configurations enable React deep links. Set
`VITE_API_BASE_URL` to the separately hosted API, and configure the frontend
and API custom domains under the same site. For same-origin API access, add
host-side proxy rewrites for `/api/*`, `/health/*`, and `/media/*` before the
SPA fallback and leave `VITE_API_BASE_URL` empty. FastAPI runs on one of the
Linux targets above or behind the Cloudflare gateway.
[Vercel Vite settings](https://vercel.com/docs/frameworks/frontend/vite) ·
[Netlify configuration](https://docs.netlify.com/build/configure-builds/file-based-configuration/)
