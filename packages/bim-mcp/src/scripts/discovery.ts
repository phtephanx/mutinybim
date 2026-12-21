import { DISCOVERY_CAPS, DISCOVERY_LIMIT, SCRIPT_RULES, kitDeclarations } from "@permitzip/bim-script";
import { MAX_GREP_CONTEXT } from "./source-inspect";

export const programmableDiscovery = () => process.env.MUTINYBIM_REFERENCE_INDEX === "programmable";

export const scriptExport = "export default defineScript({kind,reads,parameters,run(ctx,values)})";

export const discoveryGuide = {
  module: `import { defineScript } from "@permitzip/bim-script";\n${scriptExport}`,
  rules: SCRIPT_RULES.rules,
  discover: `Up to 16 reads in ${DISCOVERY_CAPS.wallMs / 1000} s and ${DISCOVERY_CAPS.memoryMb} MB of V8 old space. Use plain arrays, no binary buffers. For add-ons pass target_add_ons:[id]. Repeat with offset=next_offset (6000 chars/page). Mixed rows use {key,value} or {key,json_part}.`,
  kit: "kit.list returns up to 32 names. kit.signature and kit.example may return null. Use names from kit.examples. Open recipes with kit.topic(name).",
  sample: "kit => kit.recipes.map(r => [r.task, r.name])",
  workflow: "Copy the closest example. Check, preview and apply only with approval. Change only what was asked. Use system-wide setters or ctx.note only if requested.",
};

// Preserve declaration order and duplicates, merging overlapping context.
export function grepDeclarations(term: string, context = 0): string {
  const needle = term.trim().toLowerCase();
  const radius = Math.min(context, MAX_GREP_CONTEXT);
  const lines = kitDeclarations().split("\n");
  const result: string[] = [];
  let remaining = DISCOVERY_LIMIT - JSON.stringify({ result, truncated: false }).length;
  let end = 0;
  for (const [index, line] of lines.entries()) {
    if (!line.toLowerCase().includes(needle)) continue;
    const start = Math.max(end, index - radius);
    end = index + 1 + radius;
    for (const line of lines.slice(start, end)) {
      remaining -= JSON.stringify(line).length + (result.length ? 1 : 0);
      if (remaining < 0) return JSON.stringify({ result, truncated: true });
      result.push(line);
    }
  }
  return JSON.stringify({ result, truncated: false });
}
