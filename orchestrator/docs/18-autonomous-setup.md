# Setting up `orch auto`

Done once. You need a private repository for the ideas and two secrets that only you create.

## 1. Inbox repository

Create a **private** repository (here: `orch-inbox`), create the label `orch`, and copy `orchestrator/templates/inbox/` into its root. `ORCHESTRATOR_REPO` in `.github/workflows/orch.yml` points to the repository with the orchestrator.

Run the **probe** workflow (Actions tab). It uses no secret and must end with `isolation ok`.

## 2. Claude token

On a computer where you are logged in to Claude Code:

```bash
claude setup-token
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo <you>/orch-inbox
```

The first command prints a token valid for one year; the second asks for it and stores it. It uses your Claude plan, so the plan limit is shared with your own sessions.

## 3. GitHub token

GitHub > Settings > Developer settings > Personal access tokens > **Fine-grained tokens** > Generate. Works on a phone.

- Resource owner: you. Repository access: **All repositories** (it has to reach the ones it will create).
- Repository permissions, all **Read and write**: Administration, Contents, Pull requests, Workflows. **Read-only**: Actions, Commit statuses, Deployments.

Store it as `ORCH_GITHUB_TOKEN` in the inbox repo: Settings > Secrets and variables > Actions.

| Permission | Used for |
|---|---|
| Administration | creating a repository. It also allows deleting one; no code here does |
| Contents, Pull requests | push, PR, merge |
| Workflows | the CI file of a new app |
| Actions, Commit statuses | knowing that CI is green before the merge |
| Deployments | knowing whether an app is live |

To limit the reach, create a GitHub organization only for these apps and give the token access to that organization alone; that needs the inbox repository there too, because apps are created under the inbox owner.

## 4. Settings per app (optional)

`config.json` in the inbox repo takes the external settings of [11-reference.md](11-reference.md) by repository name:

```json
{
  "my-shop": {
    "deploy": {
      "command": "npx vercel deploy --prod --yes",
      "rollback": "npx vercel rollback --yes",
      "health_url": "https://my-shop.example.com/api/health",
      "env": ["VERCEL_TOKEN"],
      "environment": "production"
    }
  }
}
```

Each name in `env` must also be a secret of the inbox repo and a line under `env:` of the **Work** step in `orch.yml`. Without `deploy`, a delivery ends at the merge. An app already linked to a host that deploys on push to `main` needs nothing here, and it counts as live.

## Limits

- A job lasts at most 6 hours. No new ticket starts after 4, and the next run continues.
- Private repositories spend the free Actions minutes of your account (2,000 a month on the free plan when this was written). An idle check every 2 hours is billed as one minute, about 360 a month; while an idea waits for you, each check takes about two minutes.
- `TOKEN_BUDGET_TICKET` and `TOKEN_CAP_DAILY` come from `.env.example`; override them under `env:` of the **Work** step.
