# Deploy on Render

`render.yaml` defines two free services: `dhisai-traffic` (Docker API) and `dhisai-web` (static site).

1. Push this repo to GitHub.
2. Render > New > Blueprint > select the repo > Apply.
3. When `dhisai-traffic` is live, copy its public URL (e.g. `https://dhisai-traffic.onrender.com`).
4. On `dhisai-web` > Environment, set `VITE_API` to that URL (no trailing slash) and redeploy. It is baked in at build time.
5. Read `MONITOR_TOKEN` from `dhisai-traffic` > Environment. Open `https://<traffic-url>/monitor` and paste it.

## Log monitor
- Browser errors (`error`, `unhandledrejection`) post to `POST /traffic/log`; server errors are logged directly.
- Kept in memory only (last 500). A restart or redeploy clears them. Free instances also sleep after 15 min idle.
- No IPs or user ids are stored; page URLs lose their query string and hash.
- Without `MONITOR_TOKEN` the dashboard data endpoint returns 503.

## Not covered
- Reports (`/report`) need `DATABASE_URL` (e.g. Neon); without it they return 503.
- Real routing/search/tiles still use the public fallbacks flagged as DEV ONLY in `apps/web/src/api.ts`.
- `DEMO=1` serves simulated traffic. Remove it before presenting data as real.
