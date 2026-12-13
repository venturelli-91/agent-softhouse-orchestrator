import { readEnv, type Env, type Role } from "./agent-env.ts";
import { deepseekConfig } from "./deepseek.ts";
import { effectivePublisher } from "./publish.ts";
import { loadRepoConfig } from "./repo-config.ts";
import { NodeFailure } from "./node-failure.ts";

const GRAPH_ROLES: Role[] = ["triage", "discovery", "planner", "dev", "reviewer", "design", "qa", "docs"];

export function preflight(repo: string, env: Env = process.env, home?: string): void {
  const config = loadRepoConfig(repo, "HEAD", home);
  if (!Number(env.TOKEN_BUDGET_TICKET)) throw new NodeFailure("missing env: TOKEN_BUDGET_TICKET");
  if ((env.EXECUTOR ?? "claude-subscription") === "claude-subscription")
    for (const role of config.lessons ? [...GRAPH_ROLES, "lessons" as const] : GRAPH_ROLES) for (const name of ["MODEL", "EFFORT", "TURNS"] as const) readEnv(name, role, env);
  deepseekConfig(env);
  effectivePublisher(config.publisher ?? "", env.PUBLISHER);
}
