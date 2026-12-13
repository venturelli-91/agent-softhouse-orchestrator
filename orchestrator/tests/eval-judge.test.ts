import assert from "node:assert/strict";
import { test } from "node:test";
import { controls, ideaCases } from "../scripts/eval-discovery-cases.ts";
import { type Marks, score } from "../scripts/eval-judge.ts";

const c = ideaCases[0];
const marks = (over: Partial<Marks>): Marks => ({ decisions: [], failures: [], undelivered: [], vague: [], invented: [], ...over });

test("a mark counts only with a passage that is in the document", () => {
  const doc = "The **latest export** wins.\nCosts stay apart.";
  const r = score(c, doc, marks({
    decisions: [{ id: 1, mark: "respected", quote: "the latest export wins" }, { id: 2, mark: "open", quote: "currencies are separate" }],
    failures: [{ id: 1, covered: true, quote: "" }, { id: 2, covered: true, quote: "The latest ... stay apart." }],
  }));
  assert.deepEqual(r.decisions, ["respected", "missed", "missed"]);
  assert.deepEqual(r.failures, [false, true, false]);
  assert.equal(r.unproved, 2);
});

test("every case and control is complete, and some cases are held out", () => {
  for (const k of ideaCases) assert.equal(k.hidden.length, k.small ? 0 : 3, k.name);
  assert.ok(ideaCases.filter((k) => k.heldOut).length >= 2);
  for (const k of controls) {
    const of = ideaCases.find((x) => x.name === k.of);
    assert.deepEqual([k.decisions.length, k.failures.length], [of?.hidden.length, of?.failures.length]);
  }
});
