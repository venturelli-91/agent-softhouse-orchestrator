// Flow rules between nodes: limits, token budget and the no-self-approval rule.
import { NodeFailure } from "./node-failure.ts";
import type { Usage } from "./run-agent.ts";

export const MAX_REVISIONS = 2;
// Graph steps in one run until a pause. Tasks have no cap, so this only stops a runaway loop:
// revisions are capped by MAX_REVISIONS, and resplits only by the token caps when set.
export const RECURSION_LIMIT = 10_000;
export const MAX_ACTIVE_TICKETS = 5;
export const NODE_TIMEOUT_MS = 600_000;

export const tokens = (c: Usage) => c.tokens_in + c.tokens_out + c.cache_read + c.cache_create;

// Per-ticket token budget (TOKEN_BUDGET_TICKET). Missing = fail closed; 0 = no budget.
// The budget is per atomic task, granted by progress the code verified (one more cap per committed and verified task),
// never by the number of tasks a model declared. No ceiling, because tasks have no cap: a split into many tasks earns as many shares
// as it gets verified commits, so TOKEN_CAP_DAILY is the real ceiling.
export const validBudget = (v?: string) => !!v?.trim() && Number.isFinite(Number(v)) && Number(v) >= 0;

export function budgetExceeded(usages: (Usage | undefined)[], env: NodeJS.ProcessEnv = process.env, verifiedTasks = 0): string | null {
  if (!validBudget(env.TOKEN_BUDGET_TICKET)) throw new NodeFailure("missing env: TOKEN_BUDGET_TICKET");
  const cap = Number(env.TOKEN_BUDGET_TICKET) * (1 + Math.max(0, verifiedTasks));
  if (cap === 0) return null;
  const used = usages.reduce((a, c) => a + (c ? tokens(c) : 0), 0);
  return used > cap ? `token budget exceeded (${used} > ${cap})` : null;
}

// Nobody approves their own delivery: whoever reviews/tests cannot be the commit author.
export function selfApproval(author: string | null, who: string): string | null {
  if (!author) return "commit author unknown";
  return author === who ? `${who} cannot approve its own delivery` : null;
}
