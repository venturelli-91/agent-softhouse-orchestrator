# Setting up `orch auto`

Done once. You need a private repository for the ideas and two secrets that only you create.

## 1. Inbox repository

Create a **private** repository (here: `orch-inbox`), create the label `orch`, and copy `orchestrator/templates/inbox/` into its root. `ORCHESTRATOR_REPO` in `.github/workflows/orch.yml` points to the repository with the orchestrator.

Run the **probe** workflow (Actions tab). The `probe` job uses no secret and must end with `isolation ok`; after step 2, the `login` job must end with `login ok, token hidden`.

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

## 5. Your own computer (optional: no Actions minutes)

A self-hosted runner does the work on your machine: GitHub counts no minutes. On Windows it runs in a WSL distro used for nothing else.

1. In PowerShell: `wsl --install -d Ubuntu-24.04 --name orch-runner` (a distro of its own: step 2 cuts it off from Windows), and create a user. In `%UserProfile%\.wslconfig`, `[wsl2]` `vmIdleTimeout=-1` and `[general]`
   `instanceIdleTimeout=-1` keep it running; the PC must not sleep.
2. In Ubuntu, `/etc/wsl.conf` cuts it off from Windows (the job stops otherwise): agent code could read the Windows drives and run Windows programs as you.

   ```ini
   [boot]
   systemd=true
   [automount]
   enabled=false
   [interop]
   enabled=false
   appendWindowsPath=false
   ```

   Then `wsl --shutdown` in PowerShell, and open Ubuntu again.
3. In Ubuntu:

   ```bash
   echo "$USER ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/runner
   sudo curl -fsSL -o /etc/apt/keyrings/githubcli.gpg https://cli.github.com/packages/githubcli-archive-keyring.gpg
   echo "deb [signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list
   sudo apt-get update && sudo apt-get install -y git curl gh
   sudo mkdir -p /opt/hostedtoolcache && sudo chown "$USER" /opt/hostedtoolcache
   ```

   Node lives there, outside your home, which the agent user cannot enter. `gh` comes from GitHub: Ubuntu's own is too old to download the state.
4. Inbox repo > Settings > Actions > Runners > New self-hosted runner > Linux x64: run its commands, then
   `printf 'RUNNER_TOOL_CACHE=/opt/hostedtoolcache\nAGENT_TOOLSDIRECTORY=/opt/hostedtoolcache\n' >> .env` and
   `sudo ./svc.sh install && sudo ./svc.sh start`.
5. `gh variable set ORCH_RUNNER --body self-hosted --repo <you>/orch-inbox`, then run **probe**: it must end with `isolation ok`.
   Without the variable, the jobs go back to GitHub's runners. The probe runs the inbox's own `isolate.sh`: copy it again from the template after an update.
6. So it comes back after a restart, in PowerShell: `Register-ScheduledTask -TaskName orch-runner -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME) -Action (New-ScheduledTaskAction -Execute wsl.exe -Argument "-d orch-runner --exec /bin/true")`.
   It starts the distro when you sign in to Windows, and the runner service with it.

## Limits

- A job lasts at most 6 hours. After 4 it stops at the next step and, with work left, starts the next run at once:
  the work goes on with no gap until the plan's usage limit, and the schedule picks it up again after that.
- On GitHub's runners, private repositories spend the free Actions minutes of your account (2,000 a month on the free plan when this was written). Work with no pause runs back to back, so one long idea can use about 720 minutes a day, past the free minutes in 3 days. A check runs every 6 hours: one minute with no open idea, about four while an idea waits for you (about 480 a month if one always does).
- `TOKEN_BUDGET_TICKET` and `TOKEN_CAP_DAILY` come from `.env.example`, where both are off: the plan's usage limit is the only stop. To set one, add it under `env:` of the **Work** step.
- On your own PC, turning it off mid-run loses what that run did since it started; the next run redoes it.
