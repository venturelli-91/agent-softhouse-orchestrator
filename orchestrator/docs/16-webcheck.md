# Design and webcheck nodes

UI tickets (`frontend`, `fullstack`) pass through `design` (read-only agent, reports only; the dev fixes in the
revision loop) after the reviewer, and through `webcheck` after QA. `webcheck` is code, not an agent: zero tokens.
It starts the app from the ticket worktree with the `serve` command, opens each path in Chromium (Playwright, a
devDependency; run `npx playwright install chromium` once) and checks, in the network log and `dataLayer`, that the
expected GTM-/G-/AW- ids load from Google hosts, plus LCP/CLS budgets and the page's HTTP status.

Optionally, it also builds the app the way production runs it and calls its API. Other tickets (`backend`,
`integrations`, `data`, ...) go through `webcheck` only when `checks` is set, and never open a browser, so they do not
need Chromium.

## Config

External only, like `deploy`, under `repos["<abs path>"].webcheck` in `ORCH_HOME/config.json`. A `webcheck` block in
`.orchestrator.json` is refused.

| Key | Meaning |
|---|---|
| `serve` | Plain command that starts the app. |
| `base_url` | localhost or 127.0.0.1 only. |
| `paths` | Default `["/"]`. Each must answer below 400. |
| `gtm`, `ga4`, `ads` | Expected ids. |
| `lcp_ms`, `cls` | Budgets. |
| `build` | Optional plain command run before `serve`. With it, `build` and `serve` run with `NODE_ENV=production`. |
| `checks` | Optional, 1 to 10 HTTP calls `{ method, path, expect_status, body? }` against `base_url`, same format as `deploy.checks`. |
| `timeout_s`, `env` | As in `deploy`. `timeout_s` (default 60, max 600) caps the build and the wait for the app; raise it for `next build`. |

Example for a Next.js app with an API:

```json
"webcheck": {
  "build": "npm run build", "serve": "npm start", "base_url": "http://localhost:3000",
  "checks": [{ "method": "GET", "path": "/api/health", "expect_status": 200 }],
  "timeout_s": 300, "env": ["DATABASE_HOST"]
}
```

## What goes back to the dev

- The build fails. The finding carries the end of its output, with the `env` values masked.
- The build leaves files git does not ignore, such as a rewritten tracked file or output missing from `.gitignore`.
  The worktree is restored, and the dev commits them or fixes `.gitignore`. The tree is restored after a failed build too,
  and new ignored output (`dist/`, `.next/`) is removed after the run, so the next evidence check does not trip on it.
- The app does not start or a page does not load (serve exits, no answer, page timeout).
- A check gets another status, or a page answers 400 or more.
- The app exits while being checked (a crash on a request).
- A GTM/GA4/Ads id is missing, or a budget is exceeded.

Every finding about the app carries the last 20 lines of the server's output, masked. The raw log
(`ORCH_HOME/webcheck-<id>.log`, owner-only) is removed once that tail is read.

A port that already answers escalates to you. No `webcheck` configured, or Playwright or Chromium missing on a UI ticket,
skips with a warning. INP needs real interaction, so there is no INP budget. Ads, Analytics and GTM are checked only
through the browser: no account APIs or credentials.

## Production data

`base_url` must be local, but the app connects wherever its env says. Never list env names that point at production
data: `checks` may POST or DELETE against that database. A database or queue the app needs runs on your host, started
by you; `webcheck` only starts and stops `serve` (the same `killTree` as `load`: process group on Linux, `taskkill /t /f`
on Windows).
