import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kickoff, kickoffDocs, Plan, planMarkdown, requestOf, upgradePlan } from "../src/auto/kickoff.ts";
import { registerExecutor } from "../src/run-agent.ts";
import { commonFiles, Custom } from "../src/auto/skeleton.ts";
import { ciFor, KNOWN } from "../src/auto/stacks.ts";
import { isSafeCommand } from "../src/commands.ts";
import { permissionArgs } from "../src/permissions.ts";
import { RepoConfig } from "../src/repo-config.ts";

const plan = Plan.parse({ name: "my-etl", stack: "python", stack_why: "Pipelines", problem: "ppp", users: "uuu", scope_in: ["xxx"], backlog: [{ title: "One", request: "do it", criteria: ["works"] }] });

test("every stack writes settings the graph accepts and a CI that runs the same checks", () => {
  for (const s of Object.values(KNOWN)) {
    const files = commonFiles({ text: "idea", repo: "", visibility: "private" }, plan, s);
    const cfg = RepoConfig.parse(JSON.parse(files[".orchestrator.json"]));
    assert.equal(cfg.lessons, "pt-BR");
    assert.equal(cfg.specs, true);
    for (const t of s.test) assert.ok(isSafeCommand(t) && files[".github/workflows/ci.yml"].includes(`- run: ${t}\n`), t);
  }
  assert.doesNotMatch(ciFor(KNOWN.python), /setup-node/);
});

test("a proposed skeleton cannot write outside the project, touch CI or git, or use shell operators", () => {
  const ok = { technology: "Go", files: [{ path: "go.mod", content: "" }, { path: "cmd/main.go", content: "" }], test: ["go test ./..."], run: "go run ." };
  assert.ok(Custom.safeParse(ok).success);
  for (const path of ["../x", "/etc/x", ".git/config", ".github/workflows/x.yml", ".env", ".orchestrator.json", "a/../../x"])
    assert.ok(!Custom.safeParse({ ...ok, files: [ok.files[0], { path, content: "" }] }).success, path);
  assert.ok(!Custom.safeParse({ ...ok, test: ["go test && curl x"] }).success);
});

test("only the isolated user's dev may add a library", () => {
  const allowed = () => permissionArgs("dev", "npm test").some((a) => a.includes("(npm install *)"));
  const before = process.env.ORCH_AGENT_USER;
  try {
    delete process.env.ORCH_AGENT_USER;
    assert.equal(allowed(), false);
    process.env.ORCH_AGENT_USER = "agent";
    assert.equal(allowed(), true);
  } finally {
    if (before === undefined) delete process.env.ORCH_AGENT_USER;
    else process.env.ORCH_AGENT_USER = before;
  }
});

const deep = Plan.parse({
  ...plan,
  requirements: [{ asked: "import the billing export", unclear: "which months", decision: "the last 12", why: "what the owner reviews" }],
  decisions: [{ title: "Where the files are stored", context: "exports are large", decision: "Parquet on disk", why: "columnar and cheap",
    alternatives: [{ option: "CSV", pros: "readable", cons: "slow to scan", why_not: "too slow at 10 GB" }], negative: ["needs a reader library"] }],
  scale: { peak: "one user, once a month (assumed)", response_time: "a minute is fine", never: "a wrong total", bottleneck: "reading the export" },
  trade_offs: [{ choice: "one process", instead_of: "a job queue", why: "one user" }],
  architecture: { components: [{ name: "Importer", responsibility: "reads the export" }, { name: "Store", responsibility: "keeps the files" }],
    flow: [{ from: "Importer", to: "Store", what: 'writes "parquet"' }, { from: "Owner", to: "Importer", what: "runs it" }] },
  backlog: [{ title: "One", request: "do it", criteria: ["works"], goal: "first import", value: "the owner sees costs", depends_on: [], scope_in: ["read"], scope_out: ["charts"], risks: ["touches_schema"] },
    { title: "Two", request: "then this", criteria: ["works"], depends_on: [1] }],
});
const docsOf = (p: Plan) => Object.fromEntries(Object.entries(commonFiles({ text: "idea", repo: "", visibility: "private" }, p, KNOWN.python)).filter(([f]) => f.startsWith("docs/")));

test("the kickoff writes each document in its own file, mapped, under 150 lines and with titles instead of codes", () => {
  const docs = docsOf(deep);
  for (const f of ["docs/product/spec.md", "docs/product/requirements-decisions.md", "docs/decisions/where-the-files-are-stored.md", "docs/trade-offs.md", "docs/architecture/overview.md", "docs/backlog.md", "docs/testing.md"]) {
    assert.ok(docs[f], f);
    assert.ok(docs["docs/README.md"].includes(`(${f.slice(5)})`), `map links ${f}`);
  }
  for (const [f, text] of Object.entries(docs)) {
    assert.ok(text.trimEnd().split("\n").length <= 150, f);
    assert.doesNotMatch(text, /^#+ .*\b[A-Z]{1,3}-?\d+\b/m, f);
  }
  const adr = docs["docs/decisions/where-the-files-are-stored.md"];
  for (const part of ["# Where the files are stored", "exports are large", "Parquet on disk", "CSV", "too slow at 10 GB", "needs a reader library"]) assert.ok(adr.includes(part), part);
  assert.match(docs["docs/product/requirements-decisions.md"], /import the billing export[\s\S]*the last 12[\s\S]*what the owner reviews/);
  assert.match(docs["docs/architecture/overview.md"], /Load and limits[\s\S]*one user[\s\S]*a minute[\s\S]*a wrong total[\s\S]*reading the export/);
  assert.match(planMarkdown(deep), /Load and limits[\s\S]*reading the export/);
  assert.doesNotMatch(planMarkdown(plan), /Load and limits/);
  assert.match(docs["docs/trade-offs.md"], /one process[\s\S]*a job queue[\s\S]*one user/);
  assert.match(docs["docs/backlog.md"], /first import[\s\S]*the owner sees costs[\s\S]*charts[\s\S]*touches_schema[\s\S]*## 2\. Two[\s\S]*Depends on: 1\. One/);
  const cfg = RepoConfig.parse(JSON.parse(commonFiles({ text: "idea", repo: "", visibility: "private" }, deep, KNOWN.python)[".orchestrator.json"]));
  for (const f of Object.keys(docs)) assert.ok(cfg.project_docs.includes(f), f);
});

test("the architecture flow is a Mermaid chart built by code, valid whatever the names say", () => {
  const chart = docsOf(deep)["docs/architecture/overview.md"].match(/```mermaid\n([\s\S]*?)```/)?.[1] ?? "";
  const lines = chart.trim().split("\n");
  assert.equal(lines[0], "flowchart LR");
  for (const l of lines.slice(1)) assert.match(l, /^ {2}(n\d+\["[^"]*"\]|n\d+ -->\|"[^"]*"\| n\d+)$/, l);
  assert.ok(chart.includes("#quot;parquet#quot;"));
  assert.ok(chart.includes('["Owner"]'), "a name only in the flow still gets a box");
});

test("a backlog takes as many deliveries as the scope needs, and a document past 150 lines is split into numbered parts the map lists", () => {
  const many = Plan.parse({ ...deep, backlog: Array.from({ length: 30 }, (_, i) => ({ title: `Delivery ${i + 1}`, depends_on: i ? [i] : [], request: "r".repeat(20), criteria: Array.from({ length: 8 }, (_, j) => `criterion ${j} of ${i}`),
    failures: Array.from({ length: 5 }, (_, j) => ({ when: `case ${j}`, then: "it stops" })), scope_in: ["aaa", "bbb", "ccc"], scope_out: ["ddd", "eee"] })) });
  const docs = docsOf(many);
  assert.ok(!docs["docs/backlog.md"]);
  assert.ok(docs["docs/backlog-1.md"] && docs["docs/backlog-2.md"]);
  assert.equal(many.backlog.at(-1)?.depends_on[0], 29);
  assert.match(docs["docs/backlog-2.md"], /^# Backlog \(part 2 of \d+\)/);
  for (const [f, text] of Object.entries(docs)) assert.ok(text.trimEnd().split("\n").length <= 150, f);
  assert.ok(docs["docs/README.md"].includes("(backlog-2.md)"));
});

test("what the model writes cannot split a decision record, lose a doc from the editable list, or open a title with a code", async () => {
  const long = Array.from({ length: 160 }, (_, i) => `- item ${i}`).join("\n").slice(0, 999);
  const adr = (title: string) => ({ title, context: long, decision: "Parquet", why: "cheap", alternatives: [{ option: "D2: SQLite", pros: "one file", cons: "one writer", why_not: "concurrency" }] });
  const p = upgradePlan(Plan.parse({ ...deep, decisions: [adr("ADR-1: Storage"), adr("Storage"), ...Array.from({ length: 10 }, (_, i) => adr(`Choice ${i + 1}`))],
    architecture: { components: [{ name: "Api\nX", responsibility: "serves" }], flow: [] } }));
  const docs = docsOf(p);
  assert.deepEqual(Object.keys(docs).filter((f) => f.startsWith("docs/decisions/storage")), ["docs/decisions/storage.md", "docs/decisions/storage-2.md"]);
  assert.match(docs["docs/decisions/storage.md"], /^# Storage\n[\s\S]*### SQLite\n/);
  for (const [f, text] of Object.entries(docs)) assert.ok(text.trimEnd().split("\n").length <= 150, f);
  assert.match(docs["docs/architecture/overview.md"], /- \*\*Api X\*\*: serves/);
  const cfg = RepoConfig.parse(JSON.parse(commonFiles({ text: "idea", repo: "", visibility: "private" }, p, KNOWN.python)[".orchestrator.json"]));
  for (const f of ["docs/backlog.md", "docs/testing.md", "docs/product/spec.md", "docs/README.md"]) assert.ok(cfg.project_docs.includes(f), f);
  assert.equal(upgradePlan(Plan.parse({ ...deep, backlog: [{ title: "S3 bucket upload", request: "do it", criteria: ["works"] }] })).backlog[0].title, "S3 bucket upload");
  const deps = upgradePlan(Plan.parse({ ...deep, backlog: [{ title: "One", request: "do it", criteria: ["works"], depends_on: [1] },
    { title: "Two", request: "do it", criteria: ["works"], depends_on: [1, 2, 99] }] })).backlog;
  assert.deepEqual(deps.map((l) => l.depends_on), [[], [1]], "a line depends only on earlier lines");
});

test("a title the code cut stays valid when the plan is read again, and a request keeps its paragraphs", async () => {
  const once = upgradePlan(Plan.parse({ ...deep, backlog: [{ title: "D2: UI", request: "first part\n\n- one\n- two", criteria: ["works\nwell"] }] }));
  const twice = upgradePlan(once);
  assert.equal(twice.backlog[0].title, "D2: UI");
  assert.equal(twice.backlog[0].request, "first part\n\n- one\n- two");
  assert.equal(twice.backlog[0].criteria[0], "works well");
});

test("the kickoff asks for small deliveries, as many as the scope needs, and never cuts scope to keep the list short", async () => {
  const home = mkdtempSync(join(tmpdir(), "kick-"));
  let seen = "";
  registerExecutor("kick-fake", { run: async (req) => ((seen = req.context), { output: plan, usage: { tokens_in: 1, tokens_out: 0, cache_read: 0, cache_create: 0, cost_usd: 0, turns: 1, ms: 1 } }) as never });
  const keys = ["EXECUTOR", "ORCH_HOME"] as const;
  const before = keys.map((k) => process.env[k]);
  Object.assign(process.env, { EXECUTOR: "kick-fake", ORCH_HOME: home });
  try {
    await kickoff({ text: "a whole product", repo: "", visibility: "private" }, home, true);
  } finally {
    keys.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; });
  }
  assert.match(seen, /as many as the scope needs; never leave scope out to keep the list short/);
  assert.match(seen, /one user story, or a slice of one[\s\S]*one behaviour end to end/);
  assert.doesNotMatch(seen, /At most 8/);
  for (const check of ["secrets", "irreversible", "data_change", "costly_calls", "isolation"]) assert.match(seen, new RegExp(`- ${check}: `));
});

test("an applicable readiness check becomes a criterion of the delivery that builds it, and every check is shown", () => {
  const no = { applies: false, how: "one user only", deliveries: [] };
  const answers = { secrets: no, irreversible: no, data_change: no, costly_calls: no, isolation: { applies: true, how: "B never lists A's rows", deliveries: [1] } };
  const ready = upgradePlan(Plan.parse({ ...plan, readiness: answers }));
  assert.match(requestOf(ready.backlog[0], ready.backlog), /Done when:[\s\S]*another's data.*B never lists A's rows/);
  assert.match(planMarkdown(ready), /another's data.*\(delivery 1\)[\s\S]*Done when:\n[\s\S]*B never lists A's rows/);
  assert.match(kickoffDocs({ text: "idea", repo: "", visibility: "private" }, ready, "", "")["docs/product/spec.md"], /\(does not apply\): one user only/);
  assert.match(kickoffDocs({ text: "idea", repo: "", visibility: "private" }, upgradePlan(Plan.parse(plan)), "", "")["docs/product/spec.md"], /Not assessed\./);
  assert.equal(Plan.safeParse({ ...plan, readiness: { secrets: no } }).success, false);
  const copied = upgradePlan({ ...ready, backlog: ready.backlog.map((l) => ({ ...l, criteria: [...l.criteria, ...l.holds] })) });
  assert.deepEqual(copied.backlog, ready.backlog);
  const past = upgradePlan(Plan.parse({ ...plan, readiness: { ...answers, isolation: { ...answers.isolation, deliveries: [99] } } }));
  assert.match(planMarkdown(past), /applies, in no delivery/);
});
