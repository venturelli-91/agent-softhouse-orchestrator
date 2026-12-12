import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { RISK_GUIDE, riskRules } from "../src/risk-rules.ts";
import { FlagsSchema, Ticket } from "../src/ticket.ts";
import { FLAGS } from "./helpers/fakes.ts";

const RULED = ["touches_shared_write", "touches_multi_step", "touches_public_api", "touches_permissions", "touches_external_integration"] as const;
const none = FlagsSchema.parse(FLAGS);

test("no active flag adds nothing, and a flag without a rule adds nothing", () => {
  assert.deepEqual(riskRules(none), []);
  assert.deepEqual(riskRules({ ...none, touches_schema: true, touches_cost: true }), []);
});

test("each flag adds only its own rule", () => {
  for (const flag of RULED) {
    const [block, ...rest] = riskRules({ ...none, [flag]: true });
    assert.equal(rest.length, 0);
    assert.deepEqual(RULED.filter((f) => block.includes(`- ${f}:`)), [flag]);
  }
});

test("the guide for triage and planner lists every rule", () => {
  for (const flag of RULED) assert.ok(RISK_GUIDE.includes(`- ${flag} (`));
});

test("a ticket saved before the new flags loads with them off", () => {
  const { touches_shared_write: _w, touches_multi_step: _m, ...old } = none;
  const t = Ticket.parse({ id: "T-1", request: "r", worktree: "w", base: "b", flags: old });
  assert.equal(t.flags.touches_shared_write, false);
  assert.equal(t.flags.touches_multi_step, false);
});

test("the schema sent to the model still requires the new flags", () => {
  const required = z.toJSONSchema(FlagsSchema).required ?? [];
  assert.ok(required.includes("touches_shared_write") && required.includes("touches_multi_step"));
});
