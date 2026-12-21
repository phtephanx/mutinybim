import { referenceTopic, scriptAddOnReadTopic, searchReference, type ReferenceHit } from "./reference";

export const DISCOVERY_LIMIT = 6000;
export const KEPT_SCRIPT_HOURS = 36;

/** Reference hits returned whole; the rest come as a name and a line, read one at a time with `topic`. */
const FULL_HITS = 2;
/** Keep the complete guidance addressable even when an add-on or runner
 * diagnostic leaves room only for the provenance reminder in the index. */
export const SCRIPT_RULES = {
  kind: "topic",
  name: "BIMScript rules",
  rules: {
    levels: "ctx.model.levels()",
    parts: "parts.part+ctx.parts.define->equipment.place",
    reads: "spaces:walls, routes:segments/fittings/systems",
    provenance: "strictProvenance; blocking_decisions: ctx.decisions.supersede",
    native_first: "documents.diagram/schedule/formSchedule/placeLegend, cost.takeoff",
    see_values: "ctx.report:50/16KB; await",
    units: "Kit:units.*; ctx.edit:mm",
  },
} as const;

/** How a script is sent once and named by id afterwards: the reference's one topic about the tools themselves. */
export const SENDING_SCRIPTS = {
  kind: "topic",
  name: "Sending scripts",
  // A stale connector can search even when it cannot send topic or script.id.
  summary: "Reuse a returned script_id as script.id. If the connector lacks that field, refresh its tool definitions (tools/list). For approval, send apply_with.args unchanged.",
  forms: [
    "script: { source, reads }: the text you wrote. reads may be left out when the script declares them as plain values (reads: { levels: true }).",
    "script: { id }: a script this server already has, by the script_id an answer gave.",
    "script: { id, replace: [{ old, new }] }: that script with exact text replaced. old must be in the script exactly once (all: true changes every place). The answer carries the changed script's own script_id.",
    "script: { key, version }: a script saved in the library.",
    'Inspect kept or saved script source: bim_script_reference({ script_id, lines: { start, end } | grep, context }) (<=120 lines/read) or library: "read" with key.',
  ],
  example: [
    'bim_check_output({ script: { source: "<the whole script>", reads: { levels: true } } }) → { status: "ok", script_id: "scr_1a2b…" }',
    'bim_run_script({ model_id, script: { id: "scr_1a2b…" } }) → { status: "stopped", message: "The script stopped: Line 9: Step 1 (create_level) was refused: …", script_id: "scr_1a2b…", excerpt: "…" }',
    'bim_script_reference({ script_id: "scr_1a2b…", grep: "elevationMm", context: 2 }) → numbered matches around the line to patch',
    'bim_run_script({ model_id, script: { id: "scr_1a2b…", replace: [{ old: "elevationMm: 400 ", new: "elevationMm: 4000 " }] } }) → { status: "previewed", script_id: "scr_9f8e…", apply_with: { tool: "bim_apply_output", args: { model_id, base_revision, script: { id: "scr_9f8e…" }, output_hash, label, steps, changes, approval } } }',
    'bim_apply_output(apply_with.args, unchanged) → the person approves → { status: "saved", verification: { verdict: "verified" | "verified with new findings" | "mismatch", summary, evidence: { saved_revision, read_revision }, findings: { introduced } } }: report the verdict or verification_note if the read failed',
  ],
  rules: [
    `An id is yours alone and lasts ${KEPT_SCRIPT_HOURS} hours. After that the answer is "That preview has expired": send the script again.`,
    "Landing by id runs the script with exactly what its preview ran with (model, level or zone, values, selection). To change any of them, preview again.",
    "A replacement whose old text isn't in the script, or is there more than once, changes nothing and says which one (with a numbered excerpt).",
    "After an error change only what the message/excerpt names: inspect with bim_script_reference({ script_id, lines | grep }) if needed, then send one or two replacements — never the whole script again.",
    'A long apply answers { status: "pending", apply_id, waiting_for, approval_url? } (slow model server, or the person has not approved yet). Send the same apply_with.args again to read its result: it never lands twice. Do not split the script or preview again.',
  ],
} as const;

const SENDING_WORDS = ["script id", "script_id", "script.id", "apply_with.args", "tool schema", "tools/list", "replace", "replacement", "patch", "resend", "send a script", "sending", "fix a script", "apply by id", "inspect script", "read script", "script lines", "script grep", "apply pending", "pending apply", "apply timed out", "apply timeout", "outcome unknown"];

/** One kit function, recipe or tool topic by its exact name or topic tag (any case), whole; null when there is none. */
export function kitTopic(key: string) {
  if (key === SCRIPT_RULES.name.toLowerCase()) return SCRIPT_RULES;
  if (key === SENDING_SCRIPTS.name.toLowerCase()) return SENDING_SCRIPTS;
  return referenceTopic(key);
}

/**
 * A kit topic, else an add-on read of the model in scope, by its exact name.
 * A read's id is its add-on's choice (pack reads aren't namespaced), so it can
 * share a kit topic's name: the kit keeps the name and the answer names the
 * read too, so neither is hidden.
 */
export function discoveryTopic(name: string) {
  const key = name.trim().toLowerCase();
  const kit = kitTopic(key);
  const read = scriptAddOnReadTopic(key);
  if (kit && read) return { ...kit, addon_read: read, note: `The ${read.addOn} add-on also has a read named "${read.name}". This topic is the kit's ${kit.name}; call the read with ${read.signature}.` };
  return kit ?? read ?? null;
}

// Extract the call itself, including multiline arguments and nested calls.
// PartBuilder examples use a local receiver or chain off the previous call.
function usage(name: string, example: string) {
  const member = name.replace(/^PartBuilder/, "");
  const start = new RegExp(member.replaceAll(".", "\\.") + "(?!\\w)");
  const source = example.replace(/^\s*(?:import |\/\/).*$/gm, "");
  const pos = source.search(start);
  if (pos < 0) return;
  const call = source.slice(pos);
  const before = source.slice(0, pos).split("\n").at(-1) ?? "";
  const receiver = before.match(/\w+$/)?.[0] ?? before.split(" = ").at(-1)?.trim() ?? "";
  const prefix = member.startsWith(".") ? receiver : "";
  let depth = 0;
  for (const match of call.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|[()]/g)) {
    if (match[0] === "(") depth++;
    if (match[0] !== ")") continue;
    // Properties such as parts.faces appear in a for-of statement.
    if (!depth) {
      const line = (before + call.split("\n")[0]).trim();
      return line.length <= 1100 ? line : undefined;
    }
    if (--depth === 0) {
      const snippet = prefix + call.slice(0, match.index + 1).replace(/\s*\n\s*/g, " ");
      if (snippet.length <= 1100) return snippet;
      break;
    }
  }
  return;
}

function searchCard(hit: ReferenceHit) {
  if (hit.kind === "recipe") return { kind: hit.kind, name: hit.name, summary: hit.summary, read: `bim_script_reference({ topic: "${hit.name}" })` };
  if (hit.kind !== "function") return hit;
  const sentence = hit.summary.replace(/\s+/g, " ").split(/(?<=\.) /, 1)[0] ?? "";
  const summary = sentence.length <= 220 ? sentence : sentence.slice(0, 219).replace(/\s+\S*$/, "") + "…";
  const example = usage(hit.name, hit.example);
  return { ...hit, summary, example, ...(!example ? { read: `bim_script_reference({ topic: "${hit.name}" })` } : {}) };
}

/**
 * What a search returns: the best FULL_HITS functions and recipes whole
 * (each carries a complete example script), the rest by name and one line,
 * read whole one at a time with `topic`. Commands and example scripts are
 * already one line each.
 */
export function searchHits(query: string, cards: boolean, reservedChars = 0) {
  const ranked = searchReference(query);
  const q = query.toLowerCase();
  const sending = SENDING_WORDS.some((w) => q.includes(w)) ? [{ kind: "topic", name: SENDING_SCRIPTS.name, summary: SENDING_SCRIPTS.summary, read: `bim_script_reference({ topic: "${SENDING_SCRIPTS.name}" })` }] : [];
  if (cards) {
    const hits: (ReturnType<typeof searchCard> | typeof sending[number])[] = [...sending];
    let remaining = DISCOVERY_LIMIT - reservedChars - JSON.stringify({ search: query, hits }).length;
    for (const hit of ranked) {
      const card = searchCard(hit);
      remaining -= JSON.stringify(card).length + (hits.length ? 1 : 0);
      if (remaining < 0) break;
      hits.push(card);
    }
    return hits;
  }
  let whole = 0;
  const found = ranked.map((h) => {
    if (h.kind !== "function" && h.kind !== "recipe") return h;
    whole += 1;
    if (whole <= FULL_HITS) return h;
    const options = h.kind === "function" && h.options ? { options: h.options } : {};
    return { kind: h.kind, name: h.name, summary: h.summary, ...options, read: `bim_script_reference({ topic: "${h.name}" })` };
  });
  return [...sending, ...found];
}
