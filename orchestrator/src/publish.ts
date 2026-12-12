import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { agentUser, guardRemote } from "./agent-user.ts";
import { orchHome } from "./daily-cap.ts";
import { safeGit, safeRemoteGit } from "./guardrails.ts";
import { NodeFailure } from "./run-agent.ts";

// `sha` is the commit the verification checked; the target ref is derived from the id, never from HEAD.
export type Pub = { cwd: string; id: string; sha: string; title: string; body: string; remote: string; baseRepo: string; disclosure: boolean };
// Returns the evidence (e.g. "pr:<url>"). Push and PR are done by the graph's code, never by the agent.
export interface Publisher {
  publish(p: Pub): string;
  // Squash-merge a PR already approved by the CEO. Throws unless the CI is green and the PR is still at `sha`.
  merge?(m: { cwd: string; pr: string; sha: string; baseRepo?: string }): Promise<string>;
}

// A folder with no repo. On the cloud runner the agent user can write to the temp folder, so a repo could be planted there.
const nowhere = () => (agentUser() ? orchHome() : tmpdir());
const gh = (cwd: string, ...args: string[]) => {
  if (cwd !== nowhere()) guardRemote(cwd);
  return execFileSync("gh", args, { cwd, encoding: "utf8" }).trim();
};

export const DISCLOSURE = "Produced with an agent orchestrator and approved by a human before publishing.";
export const DISCLOSURE_AUTO = "Produced by an agent orchestrator running unattended. Automated review, tests and CI gate the merge; only a ticket with a risk waits for a human.";
export const prBody = (body: string, disclosure: boolean, auto = process.env.ORCH_AUTO === "1") =>
  disclosure ? `${body}\n\n---\n${auto ? DISCLOSURE_AUTO : DISCLOSURE}` : body;
export const remoteOwner = (url: string) => url.replace(/\.git$/, "").split(/[/:]/).slice(-2)[0];
export function ghPrCreateArgs(p: Pub, owner: string): string[] {
  const branch = `ticket/${p.id}`;
  return [
    "pr", "create", "--draft", ...(p.baseRepo ? ["--repo", p.baseRepo] : []),
    "--head", p.baseRepo ? `${owner}:${branch}` : branch, "--title", p.title, "--body", prBody(p.body, p.disclosure),
  ];
}

// A private repo on a free plan refuses drafts: there the PR opens ready, and merging still goes through the same gates.
function createPr(p: Pub, owner: string): string {
  const args = ghPrCreateArgs(p, owner);
  try {
    return gh(p.cwd, ...args);
  } catch (e) {
    if (!/draft pull requests are not supported/i.test(String((e as { stderr?: unknown }).stderr ?? e))) throw e;
    return gh(p.cwd, ...args.filter((a) => a !== "--draft"));
  }
}

type PrInfo = { url: string; headRefOid: string; headRepositoryOwner?: { login: string } };
export const matchesPr = (pr: Omit<PrInfo, "url">, sha: string, owner: string) =>
  pr.headRefOid === sha && (!owner || !pr.headRepositoryOwner || pr.headRepositoryOwner.login === owner);

// The ticket/<id> branch goes to the ticket's push remote and the PR is always a draft: merging is up to the CEO.
const github: Publisher = {
  publish(p) {
    const branch = `ticket/${p.id}`;
    safeRemoteGit(p.cwd, "push", "--no-verify", "--", p.remote, `${p.sha}:refs/heads/${branch}`);
    const owner = remoteOwner(safeGit(p.cwd, "remote", "get-url", "--", p.remote).trim());
    const repo = p.baseRepo ? ["--repo", p.baseRepo] : [];
    const found: PrInfo[] = JSON.parse(gh(p.cwd, "pr", "list", ...repo, "--head", branch, "--state", "open", "--json", "url,headRefOid,headRepositoryOwner"));
    const checkOwner = p.baseRepo ? owner : "";
    const url = found.find((pr) => matchesPr(pr, p.sha, checkOwner))?.url ?? createPr(p, owner);
    return `pr:${url.split("\n").pop()}`;
  },
};

type Merge = { cwd: string; pr: string; sha: string; baseRepo?: string };
type Check = { bucket: string };

// CI verdict from two consecutive polls. Green needs at least one passing check, none failing or pending, and the
// same set of checks as the previous poll (a check that registers late would otherwise be missed).
export function ciVerdict(prev: number | null, checks: Check[]): "fail" | "wait" | "green" {
  if (checks.some((c) => c.bucket === "fail" || c.bucket === "cancel")) return "fail";
  const done = checks.length > 0 && checks.every((c) => c.bucket === "pass" || c.bucket === "skipping") && checks.some((c) => c.bucket === "pass");
  return done && prev === checks.length ? "green" : "wait";
}
export const runChecks = (runs: { status: string; conclusion: string }[]): Check[] =>
  runs.map((r) => ({ bucket: r.status !== "completed" ? "pending" : r.conclusion === "success" ? "pass" : ["skipped", "neutral"].includes(r.conclusion) ? "skipping" : "fail" }));
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// Waits for the CI (MERGE_WAIT_MS, default 10 min). No checks at all = no proof, so no automatic merge.
async function mergeGithub({ cwd, pr, sha, baseRepo }: Merge): Promise<string> {
  // A retry after a merge that went through but failed afterwards must not fail again.
  const repo = baseRepo ? ["--repo", baseRepo] : [];
  const merged = JSON.parse(gh(cwd, "pr", "view", pr, ...repo, "--json", "state,headRefOid")) as { state: string; headRefOid: string };
  if (merged.state === "MERGED" && merged.headRefOid === sha) return `merged:${pr}`;
  const head = merged.headRefOid;
  if (head !== sha) throw new Error(`PR head ${head.slice(0, 7)} is not the verified commit ${sha.slice(0, 7)}`);
  const deadline = Date.now() + (Number(process.env.MERGE_WAIT_MS) || 600_000);
  let prev: number | null = null;
  for (;;) {
    let checks: Check[] = [];
    try {
      checks = JSON.parse(gh(cwd, "pr", "checks", pr, ...repo, "--json", "bucket"));
    } catch (e) {
      // gh exits non-zero when there are no checks yet. A fine-grained token may not read checks at all; it can read the workflow runs.
      if (/not accessible by personal access token/i.test(String((e as { stderr?: unknown }).stderr ?? e)))
        checks = runChecks(JSON.parse(gh(cwd, "run", "list", ...repo, "--commit", sha, "--json", "status,conclusion")));
    }
    const verdict = ciVerdict(prev, checks);
    if (verdict === "fail") throw new Error("CI checks failed");
    if (verdict === "green") break;
    prev = checks.length;
    if (Date.now() > deadline) throw new Error(checks.length ? "CI checks still pending" : "no CI checks found, not merging automatically");
    await sleep(15_000);
  }
  // Outside any local repo: gh would otherwise try to check out the base branch here (and fail if another worktree has it).
  // No --admin and no --auto: branch protection on the remote still decides.
  // --repo keeps gh from touching a local branch at all.
  const at = repo.length ? repo : ["--repo", pr.split("/").slice(3, 5).join("/")];
  gh(nowhere(), "pr", "ready", pr, ...at);
  gh(nowhere(), "pr", "merge", pr, ...at, "--squash", "--delete-branch", "--match-head-commit", sha);
  return `merged:${pr}`;
}
github.merge = mergeGithub;

const publishers: Record<string, Publisher> = { github, none: { publish: () => "pr:none" } };
export const registerPublisher = (name: string, p: Publisher) => void (publishers[name] = p);

export function effectivePublisher(ticket: string, env: string | undefined): string {
  if (!env) throw new NodeFailure("missing env: PUBLISHER");
  if (!ticket || ticket === env || ticket === "none") return ticket || env;
  throw new NodeFailure(`publisher ${ticket} not allowed by PUBLISHER=${env}: raise the env ceiling, or set "publisher": "none" in the repo config for a dry run`);
}

export async function mergePr(m: Merge, publisher?: string): Promise<string> {
  const pub = publishers[effectivePublisher(publisher ?? "", process.env.PUBLISHER)];
  if (!pub?.merge) throw new NodeFailure("merge: the configured PUBLISHER cannot merge");
  try {
    return await pub.merge(m);
  } catch (e) {
    throw new NodeFailure(`merge: ${(e as Error).message.slice(0, 300)}`);
  }
}

// Missing PUBLISHER = failure (closed): nothing goes to the remote by default.
export function publish(p: Pub, publisher?: string): string {
  const name = effectivePublisher(publisher ?? "", process.env.PUBLISHER);
  const pub = publishers[name];
  if (!pub) throw new NodeFailure(`unknown PUBLISHER: ${name}`);
  try {
    return pub.publish(p);
  } catch (e) {
    throw new NodeFailure(`publish: ${(e as Error).message.slice(0, 300)}`);
  }
}
