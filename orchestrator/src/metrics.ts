import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Usage } from "./run-agent.ts";

type Entry = { node: string; time: string; result: string; ms: number; usage?: Pick<Usage, "tokens_in" | "tokens_out" | "cost_usd"> & Partial<Usage> };
type Summarised = { id: string; status: string; priority: string; specialty: string; revisions: number; tasks: string[]; history: Entry[] };

// One line per ticket, written before `orch clean` deletes its state: numbers only, never agent text.
// `tokens` is uncached input + output; with cache_read and cache_create it adds up to the TOTAL of `report`.
export function ticketMetrics(t: Summarised) {
  const nodes: Record<string, { runs: number; ms: number; tokens: number; cache_read: number; cache_create: number; usd: number; models: string[] }> = {};
  for (const h of t.history) {
    const n = (nodes[h.node] ??= { runs: 0, ms: 0, tokens: 0, cache_read: 0, cache_create: 0, usd: 0, models: [] });
    n.runs++;
    n.ms += h.ms;
    n.tokens += (h.usage?.tokens_in ?? 0) + (h.usage?.tokens_out ?? 0);
    n.cache_read += h.usage?.cache_read ?? 0;
    n.cache_create += h.usage?.cache_create ?? 0;
    n.usd += h.usage?.cost_usd ?? 0;
    if (h.usage?.model && !n.models.includes(h.usage.model)) n.models.push(h.usage.model);
  }
  const sum = (k: "ms" | "tokens" | "cache_read" | "cache_create" | "usd") => Object.values(nodes).reduce((a, n) => a + n[k], 0);
  return {
    id: t.id, status: t.status, priority: t.priority, specialty: t.specialty,
    route: t.history.some((h) => h.node === "planner" || h.node === "discovery") ? "ambiguous" : "clear",
    tasks: t.tasks.length || 1, revisions: t.revisions,
    escalations: t.history.filter((h) => h.result.startsWith("escalated")).length,
    first: t.history[0]?.time ?? "", last: t.history.at(-1)?.time ?? "",
    ms: sum("ms"), tokens: sum("tokens"), cache_read: sum("cache_read"), cache_create: sum("cache_create"), usd: Number(sum("usd").toFixed(4)), nodes,
  };
}

export function recordMetrics(home: string, t: Summarised): void {
  mkdirSync(home, { recursive: true });
  appendFileSync(join(home, "metrics.jsonl"), `${JSON.stringify(ticketMetrics(t))}\n`);
}
