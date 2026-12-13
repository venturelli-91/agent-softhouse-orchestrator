import { safeGit } from "./git-safe.ts";

export const LESSONS_DIR = "lessons";

// `path@blob` of what is committed under lessons/ now.
export const lessonFiles = (wt: string) =>
  safeGit(wt, "ls-tree", "-r", "-z", "HEAD", "--", LESSONS_DIR).split("\0").filter(Boolean).map((l) => l.split("\t")).map(([meta, path]) => `${path}@${meta.split(" ")[2]}`);
