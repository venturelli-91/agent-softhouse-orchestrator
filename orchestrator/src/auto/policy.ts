// The answer `orch auto` gives to each pause of the graph, or why the ticket waits for the owner. Pure: no model, no I/O.
export type Pause = { type: string; reason?: string | null; manual_criteria?: string[]; test_alerts?: string[]; questions?: { question: string; default: string }[];
  decisions?: { title: string; decision: string; why: string; risky: boolean }[] };
export type Context = {
  risks: string[];
  live: boolean; // false only for an app this orchestrator created that has no deploy yet
};
export type Decision = { do: "answer"; answer: string } | { do: "hold"; why: string } | { do: "later"; why: string };

export const LIMIT = /daily token cap|usage limit|hit your .*limit/i;
// Tampering, changed settings, forbidden paths or a missing setup: a retry runs the same check and fails the same way,
// and only the owner can tell an attack from a mistake. A token budget the owner set is theirs to raise. Everything else is retried.
const OWNER = /\.git\/config changed|settings changed since|adopted content|forbidden path|invalid evidence|commit changed since|refusing to|missing env|not allowed by PUBLISHER|cannot merge|unknown (EXECUTOR|PUBLISHER)|pointer stubs|DEEPSEEK_|token budget exceeded|hidden from git|runs code on the host|changed during verification/;
const hold = (why: string): Decision => ({ do: "hold", why });
const approve: Decision = { do: "answer", answer: "approve" };

export function decide(p: Pause, c: Context): Decision {
  switch (p.type) {
    // Every default is recorded on the issue, so the owner can overturn it.
    case "discovery":
    case "no_change":
    // The runner is thrown away after the job, or wiped of the agent user's files when it is your own (isolate.sh); the same files still count as a risk at the approval.
    case "host_review":
      return approve;
    case "approval":
    case "promote": {
      const unproven = [...(p.manual_criteria ?? []), ...(p.test_alerts ?? [])];
      if (unproven.length) return hold(`not proven by a test: ${unproven.join("; ")}`);
      return c.live && c.risks.length ? hold(`risk: ${c.risks.join(", ")}`) : approve;
    }
    // Before any code: a risky choice in a live app waits; otherwise the spec goes on and its decisions are told on the issue.
    case "spec": {
      const why = [...c.risks, ...(p.decisions ?? []).filter((d) => d.risky).map((d) => d.title)];
      return c.live && why.length ? hold(`risky spec: ${why.join(", ")}`) : approve;
    }
    case "escalation":
      // First: a reason that also names a limit (an agent-written file name, say) must not skip the owner.
      if (OWNER.test(p.reason ?? "")) return hold(p.reason ?? "escalated");
      if (LIMIT.test(p.reason ?? "")) return { do: "later", why: "usage limit reached" };
      // No other stop: the owner wants work to go on until the plan's usage limit. `retry` reruns a failed node, and any
      // other escalation (a cap of revisions) resumes the dev.
      return { do: "answer", answer: "retry" };
    default:
      return hold(`unknown pause: ${p.type}`);
  }
}

// The owner's comment on a held ticket, in the words people type on a phone.
export function ownerAnswer(comment: string, type: string): string {
  const text = comment.trim();
  if (/^(ok|sim|yes|approve|aprovado|aprovo|pode|pode seguir|lgtm)[.!]*$/i.test(text)) return type === "escalation" ? "retry" : "approve";
  if (/^(fechar|fecha|cancelar|cancela|close|abort)[.!]*$/i.test(text)) return "abort";
  // `retry` and `abort` are commands of the graph: a longer sentence that starts with one is still an instruction for the dev.
  return /^abort:/i.test(text) ? `CEO: ${text}` : text;
}
