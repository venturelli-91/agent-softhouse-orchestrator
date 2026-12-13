// Why a ticket must wait for the owner in `orch auto`. Triage guesses from the request; the diff is the evidence. Either one is enough.
import { pathFlags } from "../path-flags.ts";
import type { T } from "../ticket.ts";

const HOLD: Partial<Record<keyof T["flags"], string>> = {
  touches_security: "security",
  touches_schema: "database schema",
  touches_public_api: "public API",
  touches_permissions: "permissions",
  touches_external_integration: "external integration",
  touches_cost: "cost",
};
const SCHEMA = /(^|\/)(migrations?|prisma|drizzle|supabase)\/|\.sql$|(^|\/)schema\.(prisma|ts|js|rb)$/i;

// Manifests and lockfiles this code does not read: any change to one may bring new code in. package.json is compared name by name.
const MANIFEST = /(^|\/)(uv\.lock|poetry\.lock|pyproject\.toml|requirements[^/]*\.txt|go\.(mod|sum)|Cargo\.(toml|lock)|composer\.(json|lock)|Gemfile(\.lock)?|pom\.xml|build\.gradle(\.kts)?|packages\.lock\.json|Directory\.Packages\.props|[^/]+\.(cs|fs|vb)proj)$/i;

const deps = (manifest: string): Record<string, string> => {
  const p = JSON.parse(manifest || "{}") as Record<string, Record<string, string> | undefined>;
  return { ...p.dependencies, ...p.devDependencies, ...p.optionalDependencies, ...p.peerDependencies };
};

// A manifest that cannot be read counts as a risk: the check fails closed.
export function newDependencies(before: string, after: string): string[] {
  try {
    const old = deps(before);
    return Object.keys(deps(after)).filter((d) => !(d in old));
  } catch {
    return ["unreadable package.json"];
  }
}

export function riskReasons(flags: T["flags"], files: string[], added: string[] = []): string[] {
  const reasons = Object.entries(HOLD).filter(([f]) => flags[f as keyof T["flags"]]).map(([, why]) => why);
  if (files.some((f) => SCHEMA.test(f))) reasons.push("database schema");
  if (pathFlags(files).security) reasons.push("security");
  const brought = [...added, ...files.filter((f) => MANIFEST.test(f))];
  if (brought.length) reasons.push(`new dependency (${brought.join(", ")})`);
  return [...new Set(reasons)];
}
