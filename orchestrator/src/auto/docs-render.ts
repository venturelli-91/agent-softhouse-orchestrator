// Generated docs are rendered by code, so their shape holds whatever the model writes: at most 150 lines a file, a valid chart.
export const MAX_LINES = 150;
const count = (text: string) => text.trimEnd().split("\n").length;
const render = (title: string, sections: string[]) => `# ${title}\n\n${sections.join("\n\n")}\n`;

// ponytail: only a leading code with a hyphen or a separator ("ADR-1", "A39:") is cut; "S3 bucket" is a name, so a bare "A39 login" stays.
// A cut that leaves a title too short for a schema is not made.
const CODE = /^(?:[A-Z]{1,3}-\d+|[A-Z]{1,3}\d+[:.)])[:.)]?\s*/;
export const noCode = (title: string) => {
  const cut = title.replace(CODE, "");
  return cut.length >= 3 ? cut : title;
};

export const slug = (title: string) =>
  title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "untitled";

// One file while it fits; past 150 lines, `<name>-1.md`, `<name>-2.md` split between sections.
// ponytail: a single section longer than a page is cut by line, which can split a list or a code block; no generated section gets near that.
export function paged(path: string, title: string, sections: string[]): Record<string, string> {
  const pieces = sections.flatMap((s) => {
    const lines = s.split("\n");
    const out: string[] = [];
    for (let i = 0; i < lines.length; i += MAX_LINES - 4) out.push(lines.slice(i, i + MAX_LINES - 4).join("\n"));
    return out;
  });
  const pages: string[][] = [];
  for (const p of pieces) {
    const last = pages.at(-1);
    if (last && count(render(title, [...last, p])) <= MAX_LINES) last.push(p);
    else pages.push([p]);
  }
  if (pages.length <= 1) return { [path]: render(title, pages[0] ?? []) };
  return Object.fromEntries(pages.map((s, i) => [path.replace(/\.md$/, `-${i + 1}.md`), render(`${title} (part ${i + 1} of ${pages.length})`, s)]));
}

// Ids are generated and labels escaped, so no name can break the chart.
export function mermaid(names: string[], edges: { from: string; to: string; what: string }[]) {
  const all = [...new Set([...names, ...edges.flatMap((e) => [e.from, e.to])])];
  const id = (n: string) => `n${all.indexOf(n)}`;
  const label = (s: string) => `"${s.replace(/"/g, "#quot;").replace(/[\r\n]+/g, " ")}"`;
  return ["flowchart LR", ...all.map((n) => `  ${id(n)}[${label(n)}]`), ...edges.map((e) => `  ${id(e.from)} -->|${label(e.what)}| ${id(e.to)}`)].join("\n");
}
