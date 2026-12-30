// Preloaded into `orch auto` and the `orch` commands it starts: the fake executor of the CLI tests plus a GitHub made of a bare repo and a JSON file.
// Only `gh` is replaced. git, the graph, the github publisher and the merge gates are the real ones.
import cp from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import "./cli-fake.ts";
import { commit, defaults, BRIEF, CRITERIA_TESTS, FLAGS, specLinks } from "./fakes.ts";

const root = process.env.FAKE_GITHUB!;
const bare = join(root, "remote.git");
const file = join(root, "github.json");
const url = "https://github.com/ana/shop";
type Pr = { url: string; headRefOid: string; state: string; body: string };
const db = (): { issue: object & { comments: object[]; state: string }; prs: Pr[] } => JSON.parse(readFileSync(file, "utf8"));
const real = cp.execFileSync;
const git = (...a: string[]) => real("git", ["-c", "safe.directory=*", "-c", "core.hooksPath=/dev/null", "-C", bare, ...a], { encoding: "utf8", stdio: "pipe" }).trim();

function gh(args: string[]): string {
  const d = db();
  const save = () => writeFileSync(file, JSON.stringify(d));
  const opt = (n: string) => args[args.indexOf(n) + 1];
  const pr = d.prs.find((p) => p.url === args[2]);
  switch (`${args[0]} ${args[1]}`) {
    case "issue list": return JSON.stringify(d.issue.state === "OPEN" ? [d.issue] : []);
    case "issue comment": d.issue.comments.push({ author: { login: "github-actions" }, body: opt("--body"), createdAt: String(d.issue.comments.length).padStart(3, "0") }); save(); return "";
    case "issue close": d.issue.state = "CLOSED"; save(); return "";
    case "repo view": return '{"name":"shop"}';
    case "pr list": return "[]";
    case "pr create": {
      const made = { url: `${url}/pull/${d.prs.length + 1}`, headRefOid: git("rev-parse", opt("--head").replace(/^[^:]*:/, "")), state: "OPEN", body: opt("--body") };
      d.prs.push(made); save(); return made.url;
    }
    case "pr view": return JSON.stringify(pr);
    case "pr checks": return '[{"bucket":"pass"}]';
    case "pr ready": return "";
    case "pr merge": git("update-ref", "refs/heads/main", opt("--match-head-commit")); pr!.state = "MERGED"; save(); return "";
  }
  if (args[0] === "api") return "[]";
  throw new Error(`fake gh: ${args.join(" ")}`);
}
cp.execFileSync = ((bin: string, args: string[], o: object) => (bin === "gh" ? gh(args) : real(bin, args, o as never))) as never;
syncBuiltinESMExports();

// The conversation: one question, then nothing left to ask. The PRD comes back as it went.
defaults.discovery = (req) => ({ understood: "The button must say what it does", ready: /The CEO answered/.test(req.context),
  questions: /The CEO answered/.test(req.context) ? [] : [{ question: "Which label?", why: "It is the change", default: "Submit order" }] });
const docs = defaults.docs;
defaults.docs = (req) => (/^Translate the document/.test(req.context) ? { markdown: /<document>\n([\s\S]*)\n<\/document>/.exec(req.context)![1] } : docs!(req));

const no = { applies: false, how: "a label change", deliveries: [] };
const NOT_APPLICABLE = { secrets: no, irreversible: no, data_change: no, costly_calls: no, isolation: no };
const n = () => db().prs.length + 1;
defaults.planner = (req) =>
  req.files.includes("demand-analyst")
    ? { readiness: NOT_APPLICABLE, scale: { peak: "one buyer at a time (assumed)", response_time: "a page load", never: "a lost order", bottleneck: "none at this size" }, name: "shop", problem: "The button is unclear", users: "Buyers", scope_in: ["label"], scope_out: [], stories: [], decisions: [{ title: "Which label", context: "The button is unclear", decision: "Submit order", why: "It names the action" }],
        backlog: [{ title: "First", request: "Change the label", criteria: ["button says Submit order"] }, { title: "Second", request: "Change it with a permission", criteria: ["button says Submit order"] }] }
    : defaults.triage!(req);
// The second delivery touches permissions, so it must wait for the owner.
defaults.triage = () => ({ title: "t", priority: "P2", specialty: "frontend", clear: true, flags: { ...FLAGS, touches_permissions: n() > 1 }, criteria: ["button says Submit order"], summary: "ok" });
defaults.dev = (req) => (commit(req.cwd, "agent-dev", "checkout.html", `<button>Submit order</button><!-- ${n()} -->\n`), { summary: "ok", brief: BRIEF, criteria_tests: [...CRITERIA_TESTS, ...specLinks(req)] });
