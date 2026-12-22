/**
 * One script run, in its own process (bundled with the kit into
 * `script-child.cjs`). Started by the supervisor with `childNodeArgs`: the
 * permission model lets it read only this file, so the kit and the script
 * live in this bundle and the request arrives on stdin.
 *
 * The script's source is evaluated in a fresh `vm` context that holds only the
 * kit's exports: no `require`, `process`, `fetch` or dynamic `import`. That is
 * a convenience layer, not the boundary; the boundary is this process's
 * permissions and caps and the sandbox's deny-all network.
 */
import { withPackSet } from "@permitzip/bim-kernel/packs";
import { discover } from "./discovery";
import { scriptDefaultExport } from "@permitzip/bim-library";
import * as kit from "@permitzip/bim-script";
import { stripTypeScriptTypes } from "node:module";
import { getHeapStatistics } from "node:v8";
import { runInNewContext } from "node:vm";
import { OPT_IN_ADDONS } from "./opt-in-packs";
import { NEVER_FINISHED_WORDS, UNAWAITED_WORDS, type ChildLine } from "./protocol";

const KIT_MODULE = "@permitzip/bim-script";

function say(line: ChildLine): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

/** A script module as a plain script: the kit import bound to the kit, `export default` to a slot. */
export function scriptAsPlainCode(source: string): string {
  const stripped = stripTypeScriptTypes(source, { mode: "strip" });
  const importRe = new RegExp(String.raw`^[ \t]*import\s+([^;]*?)\s+from\s+["']${KIT_MODULE.replace("/", "\\/")}["'];?`, "gm");
  const bound = stripped.replace(importRe, (all: string, clause: string) => `${bindKit(clause)}${"\n".repeat(all.split("\n").length - 1)}`);
  const binding = scriptDefaultExport(bound);
  const script = binding
    ? bound.slice(0, binding.exportAt) + "__exports.default" + bound.slice(binding.exportAt + "export".length, binding.defaultAt) + "=" + bound.slice(binding.defaultAt + "default".length)
    : bound;
  return script.replace(/^([ \t]*)export\s+(?=(?:const|let|var|function|class|async)\b)/gm, "$1");
}

/** One kit import as a binding to the kit (kept on one line, so the script's lines don't move). */
function bindKit(clause: string): string {
  const c = clause.trim();
  const star = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(c);
  if (star) return `const ${star[1]} = __kit;`;
  const named = /^\{([^}]*)\}$/.exec(c);
  if (!named) throw new Error(`The script imports ${KIT_MODULE} as "${c}"; import its names in braces (import { defineScript } from "@permitzip/bim-script").`);
  const names = (named[1] ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n.length > 0)
    .map((n) => n.replace(/\s+as\s+/, ": "));
  return `const { ${names.join(", ")} } = __kit;`;
}

function isDefinition(value: unknown): value is kit.ScriptDefinition {
  return typeof value === "object" && value !== null && "manifest" in value && "runWith" in value && typeof (value as { runWith: unknown }).runWith === "function";
}

async function runOnce(raw: string): Promise<ChildLine> {
  const request: unknown = JSON.parse(raw);
  if (typeof request !== "object" || request === null) throw new Error("The run request isn't an object.");
  if ("discover" in request) {
    const { discover: source, offset, addOns } = request as kit.DiscoveryRequest;
    if (typeof source !== "string" || !Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid discovery request.");
    const pins = kit.modelSliceSchema.shape.addOns.unwrap().parse(addOns);
    const packs = await (await import("./addons")).installRunAddOns(pins);
    const output = withPackSet(packs, () => discover(source, offset));
    return { ok: true, output, manifest: undefined };
  }
  const { source, scriptHash, values, slice } = request as { source?: unknown; scriptHash?: unknown; values?: unknown; slice?: unknown };
  if (typeof source !== "string" || typeof scriptHash !== "string") throw new Error("The run request needs source and scriptHash.");
  const parsedSlice = kit.modelSliceSchema.safeParse(slice);
  if (!parsedSlice.success) throw new Error(`The run request's slice isn't a model slice: ${parsedSlice.error.issues.map((i) => `${i.path.join(".") || "(top)"} ${i.message}`).join("; ")}.`);
  const addOns = parsedSlice.data.addOns;
  // The add-ons load only for a run whose slice names them: a run with none starts without their code in the heap the cap limits, and an opt-in add-on loads only when the slice pins it.
  const packs = addOns ? await (await import("./addons")).installRunAddOns(addOns) : undefined;
  const exportsSlot: { default?: unknown } = {};
  runInNewContext(scriptAsPlainCode(source), { __kit: kit, __exports: exportsSlot }, { filename: "script.ts" });
  const definition = exportsSlot.default;
  if (!isDefinition(definition)) throw new Error("The script's default export isn't defineScript(...).");
  // A part script makes no edits, so no add-on decides it; every other kind's edits are decided under the model's add-ons.
  if (!addOns && definition.manifest.kind !== "part") throw new Error("The run request doesn't say which add-ons the model uses, so the script's edits can't be decided as the model server would. The host sending it needs the current MutinyBIM version.");
  const given = typeof values === "object" && values !== null ? (values as Record<string, string | number | boolean>) : {};
  let resolved;
  try {
    resolved = kit.resolveValues(definition.manifest, given);
  } catch (err) {
    // A form needs the declared input fields even when a required value is missing.
    if (definition.manifest.kind !== "part") throw err;
    return { ok: false, message: scriptErrorWords(err), manifest: definition.manifest };
  }
  // What this machine carries (ids and versions only; nothing loads): a refused add-on switch says it can be switched on outside the script only for these.
  const carriedAddOns = OPT_IN_ADDONS.map(({ id, version }) => ({ id, version }));
  const output = await kit.runScript(definition, { slice: parsedSlice.data as kit.ModelSlice, values: resolved, scriptHash, ...(packs ? { packs } : {}), carriedAddOns });
  return { ok: true, output, manifest: definition.manifest };
}

/**
 * "Line 12: " for an error raised while the script's own code was on the
 * stack (type stripping keeps every line where it was), else "".
 */
export function scriptLineOf(err: unknown): string {
  const at = /\bscript\.ts:(\d+)(?::\d+)?/.exec(errorField(err, "stack"));
  return at ? `Line ${at[1]}: ` : "";
}

/** A field of an error from any realm: the script's errors come from its own context's Error. */
function errorField(err: unknown, field: "message" | "stack"): string {
  const value = typeof err === "object" && err !== null ? Reflect.get(err, field) : undefined;
  return typeof value === "string" ? value : "";
}

export function scriptErrorWords(err: unknown): string {
  return `${scriptLineOf(err)}${errorField(err, "message") || String(err)}`;
}

/** A stopped run's line, with the kernel's details when it refused an edit. */
export function stoppedLine(err: unknown, words = scriptErrorWords(err)): Extract<ChildLine, { ok: false }> {
  const { repair_hint, ...refusal } = kit.scriptRefusalOf(err, { repairHint: true }) ?? {};
  const ids = repair_hint?.element_ids.slice(0, 8);
  return { ok: false, message: words, ...refusal,
    ...(repair_hint && ids?.length ? { repair: { action: repair_hint.action, element_ids: ids } } : {}) };
}

async function main(): Promise<void> {
  if (process.argv[2] === "--discovery") {
    // Load the bundled catalog and index common option names before the
    // ready signal. Only the request can select and install opt-in packs.
    await import("./addons");
    kit.prepareDiscoveryCatalog();
  }
  say({ ready: true, heapLimitMb: getHeapStatistics().heap_size_limit / 1048576 });
  let raw = "";
  let answered = false;
  /** One answer per run: whichever comes first. */
  const answer = (line: ChildLine): void => {
    if (answered) return;
    answered = true;
    say(line);
  };
  // A promise the script made and didn't await was rejected: Node would end this process with no answer, and the host could only call that a machine fault.
  process.on("unhandledRejection", (err: unknown) => {
    answer(stoppedLine(err, `${scriptErrorWords(err)} ${UNAWAITED_WORDS}`));
  });
  // Nothing left to wait for and still no answer: say why instead of exiting silently.
  process.on("beforeExit", () => {
    answer({ ok: false, message: NEVER_FINISHED_WORDS });
  });
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    raw += chunk;
  });
  process.stdin.on("end", () => {
    runOnce(raw)
      .then(answer)
      .catch((err: unknown) => {
        answer(stoppedLine(err));
      });
  });
}

// Run as the bundled CommonJS entry only; an ES module import has no `require`.
if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) void main();
