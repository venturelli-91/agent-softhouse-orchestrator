// What the issue asks for. The form answers are read by code, so the model never chooses the repository or its visibility.
import type { Issue } from "./inbox.ts";

export type Idea = { text: string; repo: string; visibility: "private" | "public" };

const EMPTY = "_No response_";
const FIELDS = { text: "Ideia", repo: "Repositório", visibility: "Visibilidade" };

// GitHub renders a form as `### <label>\n\n<answer>`. A heading the owner types inside an answer is not one of ours, so it stays text.
function field(body: string, label: string): string {
  const others = Object.values(FIELDS).join("|");
  const m = new RegExp(`^### ${label}\\s*\\n([\\s\\S]*?)(?=^### (?:${others})\\s*$|(?![\\s\\S]))`, "m").exec(body.replace(/\r\n/g, "\n"));
  const v = m?.[1].trim() ?? "";
  return v === EMPTY ? "" : v;
}

export function parseIdea(issue: Pick<Issue, "title" | "body">, owner: string, extra: string[] = []): Idea {
  const text = field(issue.body, FIELDS.text) || (/^### /m.test(issue.body) ? "" : issue.body.trim());
  const raw = field(issue.body, FIELDS.repo).replace(/^https:\/\/github\.com\//i, "").replace(/(\.git)?\/?$/, "");
  const [first, second] = raw.split("/");
  if (second !== undefined && first.toLowerCase() !== owner.toLowerCase()) throw new Error(`the repository must belong to ${owner}`);
  const repo = second ?? first;
  if (repo && !/^[A-Za-z0-9][\w.-]*$/.test(repo)) throw new Error(`"${raw}" is not a repository name`);
  return { text: [issue.title.trim(), text, ...extra].filter(Boolean).join("\n\n"), repo, visibility: /^p[úu]blico$/i.test(field(issue.body, FIELDS.visibility)) ? "public" : "private" };
}
