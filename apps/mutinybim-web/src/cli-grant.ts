import { parseBranchModelId } from "@permitzip/bim-kernel";

type CliGrant =
  | { readonly kind: "read"; readonly target?: string }
  | { readonly kind: "branch" | "member" | "files" | "links"; readonly target: string };

/** Member consent names one Main. A branch grant cannot target Main. */
export function cliGrant(scope: string): CliGrant | null {
  if (scope === "cli:read") return { kind: "read" };
  const match = /^cli:(read|branch|member|files|links):([a-z0-9-]{1,100}(?:~[A-Za-z0-9_-]{1,64})?)$/.exec(scope);
  const target = match?.[2];
  if (!target || target === "list") return null;
  const kind = match?.[1];
  if (kind === "branch") return parseBranchModelId(target) ? { kind, target } : null;
  if (kind === "member" || kind === "files" || kind === "links") return target.includes("~") ? null : { kind, target };
  return { kind: "read", target };
}

const reads = new Set(["bim_model_summary", "bim_query_elements", "bim_inspect_network", "bim_validation_issues"]);
const scripts = new Set(["bim_check_output", "bim_run_script", "bim_apply_output"]);

export function permitsTool(grant: CliGrant, name: string, args: Record<string, unknown>): boolean {
  if (typeof args.model_id !== "string" || args.model_id === "list") return false;
  if (grant.target && args.model_id !== grant.target) return false;
  // A preview pins Main so a later checkout cannot redirect the approved edit.
  // Only an apply to the exact Main already named in the write grant can echo that pin.
  if (args.branch !== undefined && (
    name !== "bim_apply_output" || args.branch !== "main" ||
    grant.kind === "read" || grant.kind === "branch" ||
    grant.target !== args.model_id || grant.target.includes("~")
  )) return false;
  if (reads.has(name)) return true;
  if (grant.kind === "read" || !scripts.has(name)) return false;
  return !!args.script && typeof args.script === "object" && "source" in args.script;
}
