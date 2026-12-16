import assert from "node:assert/strict";
import { test } from "node:test";
import { asAgent, oddConfigKeys } from "../src/agent-user.ts";
import { type Issue, MARK, RETRY_MARK, queue, replies } from "../src/auto/inbox.ts";
import { type Context, decide, ownerAnswer } from "../src/auto/policy.ts";
import { newDependencies, riskReasons } from "../src/auto/risk.ts";
import { FLAGS } from "./helpers/fakes.ts";
import { publishNew } from "../src/auto/repo.ts";

const ctx = (over: Partial<Context> = {}): Context => ({ risks: [], live: true, ...over });
const approve = { do: "answer", answer: "approve" };

test("a common ticket is approved and a risky one waits, unless the new app is not live yet", () => {
  assert.deepEqual(decide({ type: "approval" }, ctx()), approve);
  assert.equal(decide({ type: "approval" }, ctx({ risks: ["permissions"] })).do, "hold");
  assert.deepEqual(decide({ type: "approval" }, ctx({ risks: ["permissions"], live: false })), approve);
});

test("a criterion without an automated test waits even in an app that is not live", () => {
  assert.equal(decide({ type: "approval", manual_criteria: ["looks good"] }, ctx({ live: false })).do, "hold");
});

test("discovery takes the defaults, host files run, no change closes", () => {
  for (const type of ["discovery", "host_review", "no_change"]) assert.deepEqual(decide({ type }, ctx({ risks: ["cost"] })), approve);
});

test("every escalation is retried, with no cap; only a usage limit is left for later", () => {
  const retry = { do: "answer", answer: "retry" };
  for (const reason of ["qa: timeout", "cap of 2 attempts reached", "dev: the dev ran out of turns on a revision or on adopted code. x", "dev: error_max_turns (max_turns)"])
    assert.deepEqual(decide({ type: "escalation", reason }, ctx()), retry);
  assert.equal(decide({ type: "escalation", reason: "dev: daily token cap reached (9 >= 9)" }, ctx()).do, "later");
  assert.equal(decide({ type: "escalation", reason: "You've hit your usage limit" }, ctx()).do, "later");
  for (const reason of ["dev: .git/config changed since the ticket started; review it, then re-run the ticket", "reviewer: invalid evidence: diff touches forbidden path (.github/x)",
    "merge: commit changed since it was published", "webcheck: webcheck settings changed since the ticket started; re-run the ticket", "dev: the commits changed the adopted content: x", "dev: token budget exceeded (5 > 4)",
    "cap of 2 attempts reached: worktree has files hidden from git", "qa: invalid evidence: HEAD changed during verification (usage limit)"])
    assert.equal(decide({ type: "escalation", reason }, ctx()).do, "hold", reason);
  assert.equal(decide({ type: "something new" }, ctx()).do, "hold");
});

test("the owner's words become the graph's answer", () => {
  assert.equal(ownerAnswer("Ok!", "approval"), "approve");
  assert.equal(ownerAnswer("sim", "escalation"), "retry");
  assert.equal(ownerAnswer("cancelar", "approval"), "abort");
  assert.equal(ownerAnswer("ok, mas troque a cor", "approval"), "ok, mas troque a cor");
});

test("risk comes from a flag or from the diff", () => {
  const flags = { ...FLAGS, touches_shared_write: false, touches_multi_step: false };
  assert.deepEqual(riskReasons(flags, ["src/button.tsx"]), []);
  assert.deepEqual(riskReasons({ ...flags, touches_permissions: true }, []), ["permissions"]);
  assert.deepEqual(riskReasons({ ...flags, touches_schema: true }, ["supabase/migrations/1.sql"]), ["database schema"]);
  assert.deepEqual(riskReasons(flags, ["src/auth/session.ts"]), ["security"]);
  assert.deepEqual(riskReasons(flags, ["package.json"], ["left-pad"]), ["new dependency (left-pad)"]);
  for (const f of ["uv.lock", "go.mod", "api/Cargo.lock", "composer.json", "src/App.csproj", "requirements-dev.txt"]) assert.deepEqual(riskReasons(flags, [f]), [`new dependency (${f})`]);
});

test("only a dependency that was not there counts as new, and a broken manifest counts as a risk", () => {
  assert.deepEqual(newDependencies('{"dependencies":{"a":"1"}}', '{"dependencies":{"a":"2"},"devDependencies":{"b":"1"}}'), ["b"]);
  assert.deepEqual(newDependencies("{}", "{"), ["unreadable package.json"]);
});

const by = (login: string, body: string) => ({ author: { login }, body, createdAt: "2026-12-12T00:00:00Z" });
const issue = (over: Partial<Issue>): Issue => ({ number: 1, title: "t", body: "b", author: { login: "ana" }, labels: [{ name: "orch" }], comments: [], ...over });

test("the queue drops issues other people opened and starts with the oldest", () => {
  const found = queue("ana/inbox", () => JSON.stringify([issue({ number: 3 }), issue({ number: 2, author: { login: "eve" } }), issue({ number: 1, author: { login: "Ana" } })]));
  assert.deepEqual(found.map((i) => i.number), [1, 3]);
});

test("a reply is the owner's comment after our last one; a stranger's is ignored", () => {
  const comments = [by("ana", "old"), by("ana", `waiting ${MARK}`), by("eve", "ok"), by("ana", " ok ")].map((c, i) => ({ ...c, createdAt: `t${i}` }));
  assert.deepEqual(replies(issue({ comments }), "ana"), { answer: "ok", note: "old", noteAt: "t0", at: "t3" });
  assert.deepEqual(replies(issue({ comments: comments.slice(0, 3) }), "ana", "t0"), { answer: "", note: "", noteAt: "t0", at: "t0" });
  // Written while a run worked, before it asked something: kept, but never taken as the answer.
  const during = [by("ana", "ok"), by("bot", `waiting ${MARK}`)].map((c, i) => ({ ...c, createdAt: `t${i}` }));
  assert.deepEqual(replies(issue({ comments: during }), "ana"), { answer: "", note: "ok", noteAt: "t0", at: "t0" });
});

test("an answer still stands after a comment that only reports an error to retry", () => {
  const comments = [by("bot", `waiting ${MARK}`), by("ana", "ok"), by("ana", `network error ${RETRY_MARK}`)].map((c, i) => ({ ...c, createdAt: `t${i}` }));
  assert.equal(replies(issue({ comments }), "ana").answer, "ok");
});

test("without an agent user the call is unchanged; with one, no value reaches the command line", () => {
  const call = { bin: "claude", args: ["-p"], env: { PATH: "/bin", HOME: "/home/me", CLAUDE_CODE_OAUTH_TOKEN: "s3cret" } };
  assert.deepEqual(asAgent(call, {}), call);
  const run = asAgent(call, { ORCH_AGENT_USER: "agent" });
  assert.equal(run.bin, "sudo");
  assert.ok(!run.args.join(" ").includes("s3cret"));
  assert.deepEqual(run.args.slice(-4), ["PATH=/bin", "HOME=/home/agent", "claude", "-p"]);
  assert.throws(() => asAgent(call, { ORCH_AGENT_USER: "a b" }), /plain user name/);
});

test("only a plain git config is trusted with the network", () => {
  const plain = `[core]
\trepositoryformatversion = 0
\tfilemode = true
[remote "origin"]
\turl = https://github.com/ana/shop.git
\tfetch = +refs/heads/*:refs/remotes/origin/*
\tgh-resolved = base
[branch "main"]
\tremote = origin
\tmerge = refs/heads/main
`;
  assert.deepEqual(oddConfigKeys(plain, "ana/shop"), []);
  assert.deepEqual(oddConfigKeys(plain.replaceAll("\n", "\r\n"), "ana/shop"), []);
  for (const [extra, key] of [
    ['[core]\n\tsshCommand = evil', "core.sshcommand"], ['[filter "x"]\n\tclean = evil', "filter.x.clean"], ["[credential]\n\thelper = !evil", "credential.helper"],
    ["[include]\n\tpath = /tmp/evil", "include.path"], ['[remote "origin"]\n\turl = ext::sh -c evil', "remote.origin.url"], ["[core] sshCommand = evil", "[core] sshCommand = evil"],
    ['[remote "origin"]\n\turl = https://github.com/ana/live.git', "remote.origin.url"], ['[remote "origin"]\n\tfetch = +refs/heads/x:refs/remotes/origin/main', "remote.origin.fetch"],
    ['[remote "other"]\n\turl = https://github.com/ana/shop.git', "remote.other.url"],
  ])
    assert.ok(oddConfigKeys(`${plain}${extra}\n`, "ana/shop").includes(key), extra);
});

test("a new repository is private unless the owner asked for public", () => {
  const created = (v: "private" | "public") => {
    let call = "";
    assert.throws(() => publishNew("ana/shop", "unused", v, (...a) => { call = a.join(" "); throw new Error("stop"); }), /stop/);
    return call;
  };
  assert.equal(created("private"), "api -X POST user/repos -f name=shop -F private=true");
  assert.equal(created("public"), "api -X POST user/repos -f name=shop -F private=false");
});

test("a spec goes on by default and waits in a live app when a decision or the ticket is risky", () => {
  const risky = [{ title: "Drop the old table", decision: "drop it", why: "unused", risky: true }];
  assert.deepEqual(decide({ type: "spec", decisions: [{ ...risky[0], risky: false }] }, ctx()), approve);
  assert.match(JSON.stringify(decide({ type: "spec", decisions: risky }, ctx())), /hold.*Drop the old table/);
  assert.equal(decide({ type: "spec" }, ctx({ risks: ["permissions"] })).do, "hold");
  assert.deepEqual(decide({ type: "spec", decisions: risky }, ctx({ live: false })), approve);
});
