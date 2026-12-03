# DeepSeek for read-only roles (off by default)

Status: wired and tested with a simulated environment. **No real call was made**: there was no credit when it was built.
Why it exists: the Claude plan limit stops tickets midway, and the read-only roles do not need the subscription.

DeepSeek has an Anthropic-compatible endpoint, so the executor runs the same `claude -p`. Only the model and two variables
of that process change (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`). Code: `src/deepseek.ts`.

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
- The key goes only into the `claude` process of a routed role, never into `minimalEnv`, which also runs the repo's tests.
- Every role is denied `Read(//**/.env*)` and `Read(//proc/**)`. The older `Read(**/.env*)` covers only the cwd: an agent with
  that rule alone read a fake `.env` in another folder by absolute path (Claude Code 2.1.335, Windows). With the new rule,
  Read, Grep and Glob were all denied. The `/proc` rule was not exercised on Linux.
- `cost_usd` is recomputed from `DEEPSEEK_PRICE`, also for a failed attempt that reports usage.
- `TOKEN_CAP_DAILY` protects the subscription, so it neither counts nor stops a routed call. Starting a ticket still needs
  room under the cap, because the dev runs on Claude. `TOKEN_BUDGET_TICKET` counts every call.
- No automatic fallback: if DeepSeek fails, the ticket escalates.

## Known limits

- The code and the diff of the listed repos go to a third party. **Do not list client or company repos.**
- `.env` is a file of your user, and the repo's tests (code the dev wrote) run as your user. The deny rules stop the agent's
  tools, not a test that opens the file. Use a key with a small prepaid balance.
- In thinking mode DeepSeek answers 400 when a call forces a tool, which may break `--json-schema`. Only a real call will tell.

## Turn it on

1. Load credit, fill in the five variables in `.env` with `DEEPSEEK_ROLES=reviewer` and one repo of your own.
2. Make one real reviewer call. If it fails with a 400, try `MAX_THINKING_TOKENS=0` in the variables `src/deepseek.ts`
   injects (not verified).
3. Run `npm run eval:review -- --models <reviewer model> --reps 3` with `DEEPSEEK_ROLES` empty, then again with
   `DEEPSEEK_ROLES=reviewer,qa` and `DEEPSEEK_REPOS` pointing to the temp folder. In the second run `--models` is only a label.
4. Keep it on only if the score matches the current model, with the CEO's ok.

## Turn it off

Empty `DEEPSEEK_ROLES`. If a ticket escalated because of DeepSeek, answer `orch approve <id> "retry"`; it runs on Claude.

Sources: [Anthropic API](https://api-docs.deepseek.com/guides/anthropic_api),
[Claude Code](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code),
[pricing](https://api-docs.deepseek.com/quick_start/pricing).
