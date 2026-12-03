# DeepSeek for read-only roles (off by default)

Status: wired and tested with a simulated environment. **No real call was made**: there was no credit when it was built.
Why it exists: the Claude plan limit stops tickets midway, and the read-only roles do not need the subscription.

DeepSeek has an Anthropic-compatible endpoint, so the executor runs the same `claude -p`. What changes in that process is
the model, the read permission and four variables (endpoint, key, attachments off, auto memory off). Code: `src/deepseek.ts`.

## Variables

| Variable | Meaning |
|---|---|
| `DEEPSEEK_ROLES` | Comma-separated roles. Empty = off. `dev` is refused (it has a shell and could read the key) and so is `knowledge` (it does not run inside the repo it writes about). |
| `DEEPSEEK_REPOS` | Absolute folders, separated by `;` on Windows and `:` on POSIX. A folder covers every repo inside it. Empty = no repo is sent. |
| `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL` | Required when `DEEPSEEK_ROLES` is set. |
| `DEEPSEEK_PRICE` | Required: `hit,miss,output` in US$ per 1M tokens. With the peak price, the reported cost is a ceiling. |

## Rules in code

- A call is routed only when the role **and** the repo are listed. The repo is the checkout the worktree came from, by real
  path. Anything uncertain (a cwd outside git) stays on Claude.
- A bad config fails in `preflight`, before a worktree exists, and again on every call.
- Of the agent and test processes of a ticket, only the `claude` of a routed role gets the key; `minimalEnv`, which also runs the
  repo's tests, never has it. The orchestrator itself loads `.env`, so the git, gh and gitleaks it starts inherit the variable.
- A routed call may read only its worktree (`Read(./**)`, which Read, Grep and Glob follow). With the bare tools, an agent read a
  file of another folder. With the rule, an absolute path, `../`, a junction and the main checkout were all denied
  (Claude Code 2.1.335, Windows, on the subscription). The roles that stay on Claude keep the bare tools.
- `CLAUDE_CODE_DISABLE_ATTACHMENTS=1`: the CLI expands any `@path` in the prompt by itself, with no tool call, so the rule above
  does not stop it. Against a local fake server, three fake files (one inside, two outside the worktree) were in the request
  without the variable and none with it. The text of the mention stays.
- `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` keeps the CLI's auto memory out. In the same probe no `CLAUDE.md` (user, parent or repo),
  memory, key, email or account id was in the body; without the variable it was not tried.
- Every role is denied `Read(//**/.env*)` and `Read(//proc/**)`. The older `Read(**/.env*)` covers only the cwd: an agent with
  that rule alone read a fake `.env` in another folder by absolute path (Claude Code 2.1.335, Windows). With the new rule,
  Read, Grep and Glob were all denied. The `/proc` rule was not exercised on Linux.
- `cost_usd` is recomputed from `DEEPSEEK_PRICE`, also for a failed attempt that reports usage.
- `TOKEN_CAP_DAILY` protects the subscription, so it neither counts nor stops a routed call. Starting a ticket still needs
  room under the cap, because the dev runs on Claude, and so do `orch approve`, `continue` and `request-changes`.
  `TOKEN_BUDGET_TICKET` counts routed calls too.
- No automatic fallback: if DeepSeek fails, the ticket escalates.
- `docs` is the exception to both: its usage is outside the ticket budget ([10-project-docs.md](10-project-docs.md)), so a routed
  `docs` call has no token cap at all, only `TURNS_DOCS` and the timeout; a failure is only a `docs!` warning, and its cost is lost.

## Known limits

- What goes to the third party: the worktree files the role reads, the diff, your request, the criteria, the dev's brief, the repo's
  `CLAUDE.md` and playbooks, the briefing, the previous summary and the discovery answers. The CLI adds the worktree path (it may
  hold your user name), the OS version, a device id and a session id. **Do not list client or company repos**, nor a repo with a client submodule.
- `.env` is a file of your user, and the repo's tests (code the dev wrote) run as your user. The deny rules stop the
  read tools, not a test that opens the file nor the dev's allowed git commands (`git diff --no-index`). Use a key with a small prepaid balance.
- With reviewer and qa both routed, one third-party model gives both model verdicts, and its comments reach the dev as
  instructions. The gates in code and your approval do not depend on it.
- In thinking mode DeepSeek answers 400 when a call forces a tool, which may break `--json-schema`. Only a real call will tell.

## Turn it on

1. Load credit, fill in the five variables in `.env` with `DEEPSEEK_ROLES=reviewer` and one repo of your own.
2. Make one real reviewer call. If it fails with a 400, try `MAX_THINKING_TOKENS=0` in the variables `src/deepseek.ts`
   injects (not verified).
3. Run `npm run eval:review -- --models <reviewer model> --reps 3` with `DEEPSEEK_ROLES` empty, then again with
   `DEEPSEEK_ROLES=reviewer,qa` and `DEEPSEEK_REPOS` pointing to the temp folder. In the second run `--models` is only a label.
   Remove the temp folder from `DEEPSEEK_REPOS` afterwards.
4. Keep it on only if the score matches the current model, with the CEO's ok.

## Turn it off

Empty `DEEPSEEK_ROLES`. If a ticket escalated because of DeepSeek, answer `orch approve <id> "retry"`; it runs on Claude.

Sources: [Anthropic API](https://api-docs.deepseek.com/guides/anthropic_api),
[Claude Code](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code),
[pricing](https://api-docs.deepseek.com/quick_start/pricing).
