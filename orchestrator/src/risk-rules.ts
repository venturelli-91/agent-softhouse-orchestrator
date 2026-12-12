import type { T } from "./ticket.ts";

// What each risk flag demands from the dev, the reviewer and QA. Triage and the planner get the whole map (RISK_GUIDE),
// because the flags do not exist yet when they run.
const RULES: Partial<Record<keyof T["flags"], { when: string; rule: string }>> = {
  touches_shared_write: {
    when: "writes data that several users, clients or processes share",
    rule: "Define what a repeated request does, also when the client sends no retry key, and what happens to a duplicate of an existing record. " +
      "Return a conflict when the data changed since the caller read it, instead of overwriting it in silence. Bound every wait for a lock.",
  },
  touches_multi_step: {
    when: "a flow that waits between steps (approval, payment, queue)",
    rule: "The final step checks again every rule that may have changed while the flow waited.",
  },
  touches_public_api: {
    when: "adds or changes an endpoint or its contract",
    rule: "Validate every text field at the edge: type, size and control characters. Bad input gets a clear client error and never a 500.",
  },
  touches_permissions: {
    when: "decides who may read or do something",
    rule: "Read the role and the link to the resource from the current source on each request, not from a token or session copy, " +
      "with the same rigor for every profile, admins included.",
  },
  touches_external_integration: {
    when: "calls or is called by an external system",
    rule: "Every external call has a time limit and a defined behavior when it fails or answers wrongly.",
  },
};

const entries = Object.entries(RULES) as [keyof T["flags"], { when: string; rule: string }][];

export const riskRules = (flags: T["flags"]): string[] => {
  const active = entries.filter(([flag]) => flags[flag]);
  return active.length
    ? ["Risk rules active for this ticket. Each one that applies to the change needs its protection and a test in the diff; " +
        `a protection left out on purpose needs its reason written down:\n${active.map(([flag, r]) => `- ${flag}: ${r.rule}`).join("\n")}`]
    : [];
};

export const RISK_GUIDE =
  "Risk flags with rules. Set a flag only when the request really does what it describes, and turn each rule that applies into a verifiable acceptance criterion:\n" +
  entries.map(([flag, r]) => `- ${flag} (${r.when}): ${r.rule}`).join("\n");
