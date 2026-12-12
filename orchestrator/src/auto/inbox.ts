// The queue: open issues of the private inbox repo. Only what the repo owner wrote counts; anyone else's text is ignored.
import { execFileSync } from "node:child_process";
import { z } from "zod";

export const LABEL = "orch";
// Every comment of ours carries this, because with a personal token the author would be the owner too.
export const MARK = "<!-- orch -->";

const Author = z.object({ login: z.string() });
export const Issue = z.object({
  number: z.number(),
  title: z.string(),
  body: z.string(),
  author: Author,
  labels: z.array(z.object({ name: z.string() })),
  comments: z.array(z.object({ author: Author, body: z.string(), createdAt: z.string() })),
});
export type Issue = z.infer<typeof Issue>;
export type Gh = (...args: string[]) => string;

// GH_INBOX_TOKEN is the workflow's own token, which reaches only the inbox repo.
export const inboxGh: Gh = (...args) =>
  execFileSync("gh", args, { encoding: "utf8", env: { ...process.env, GH_TOKEN: process.env.GH_INBOX_TOKEN ?? process.env.GH_TOKEN } }).trim();

export const ownerOf = (inbox: string) => inbox.split("/")[0];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function queue(inbox: string, gh: Gh = inboxGh): Issue[] {
  const raw = gh("issue", "list", "--repo", inbox, "--state", "open", "--label", LABEL, "--limit", "100", "--json", "number,title,body,author,labels,comments");
  return z.array(Issue).parse(JSON.parse(raw)).filter((i) => same(i.author.login, ownerOf(inbox))).sort((a, b) => a.number - b.number);
}

// The owner's comments after our last one: the answer to what we asked.
export function replies(issue: Issue, owner: string): string[] {
  const last = issue.comments.findLastIndex((c) => c.body.includes(MARK));
  return issue.comments.slice(last + 1).filter((c) => same(c.author.login, owner)).map((c) => c.body.trim()).filter(Boolean);
}

export const say = (inbox: string, n: number, text: string, gh: Gh = inboxGh) => void gh("issue", "comment", String(n), "--repo", inbox, "--body", `${text}\n\n${MARK}`);
export const finish = (inbox: string, n: number, gh: Gh = inboxGh) => void gh("issue", "close", String(n), "--repo", inbox);
