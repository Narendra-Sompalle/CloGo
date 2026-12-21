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

## Cloudflare

Deploy the Python Worker first. Create a Hyperdrive configuration using a
**direct Neon endpoint** and a role with application access. Disable query caching
to preserve read-after-write behavior. Run `npx wrangler hyperdrive create clogo-db
--connection-string "$NEON_DIRECT_URL" --caching-disabled` with the URL supplied
privately in your shell. Add the returned ID as `HYPERDRIVE` in
`backend/wrangler.jsonc`. Set the Worker runtime secret `GEMINI_API_KEY`.
Hyperdrive holds the database credentials, so the Worker needs no separate
`DATABASE_URL` secret. Worker Builds provides Node and uv.

| Deployment | Root | Build | Deploy |
| --- | --- | --- | --- |
| Python Worker | `backend` | `uv sync --locked` | `uv run pywrangler deploy` |
| React on Workers | `frontend` | `npm ci && npm run build` | `npx wrangler deploy` |
| React on Pages | `frontend` | `npm ci && npm run build` | `npx wrangler pages deploy dist --config wrangler.pages.jsonc` |

For Python Worker Git Builds, set build variable `SKIP_DEPENDENCY_INSTALL=1`.
The Linux manifest is `backend/requirements-docker.txt`. Pywrangler installs
the base dependencies from `pyproject.toml` and locks the Worker wheels in
`backend/pylock.toml`. Wrangler's custom build copies
`worker.py` and `app/` into `.wrangler/worker-src` so the Worker bundle stays
separate from local virtual environments and Docker files.
From `backend/`, run `uv run pywrangler dev` for local Worker development.
Set the runtime secret with `uv run pywrangler secret put GEMINI_API_KEY`
or in the Cloudflare dashboard.

For the complete app on Cloudflare, set `API_ORIGIN` on the React Worker or
Pages project to the HTTPS origin of the Linux backend, with
`VITE_API_BASE_URL` empty. The `PYTHON_API` service binding handles health,
public catalog and preview, and Gemini routes. Other API requests go to
`API_ORIGIN`, including OAuth, checkout, and certificate/file routes.
The container also runs expiry and mail jobs. This keeps local files and
Cairo PDF/PNG rendering on Linux and keeps session cookies on the frontend
origin. If you want every request handled by one container, omit the
`PYTHON_API` binding and keep `API_ORIGIN`. For a Pages Git deployment, set
output directory `dist`, then configure `PYTHON_API` and `API_ORIGIN` in the
Pages dashboard. Use the alternate Wrangler file for Pages CLI deployment.

See [Python Workers packages](https://developers.cloudflare.com/workers/languages/python/packages/),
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
