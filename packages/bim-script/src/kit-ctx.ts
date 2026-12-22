import { ScriptRunError } from "./context";
import { units } from "./define";
import { acoustics } from "./kit-acoustics";
import { anchorage } from "./kit-anchorage";
import { pullRequests } from "./kit-pull-requests";
import { branches } from "./kit-branches";
import { building, equipment } from "./kit-building";
import { checks } from "./kit-checks";
import { civil } from "./kit-civil";
import { controls } from "./kit-controls";
import { cost } from "./kit-cost";
import { documents } from "./kit-documents";
import { drafting } from "./kit-drafting";
import { electrical } from "./kit-electrical";
import { fireAlarm } from "./kit-fire-alarm";
import { ifc } from "./kit-ifc";
import { markups } from "./kit-markups";
import { mechanical } from "./kit-mechanical";
import { automation } from "./kit-automation";
import { parts } from "./kit-parts";
import { plumbing } from "./kit-plumbing";
import { rendering } from "./kit-rendering";
import { routes } from "./kit-routes";
import { schedule } from "./kit-schedule";
import { sequence } from "./kit-sequence";
import { sightlines } from "./kit-sightlines";
import { thermal } from "./kit-thermal";
import { KIT_ENTRIES } from "./reference";
import { mayBeScriptContext } from "./working";

/**
 * The script context as a kit call's first argument, in one place for every
 * namespace. A namespace function the reference declares as
 * `name(ctx: ScriptContext, ...)` takes the running script's `ctx` first;
 * the bound forms (`rendering(ctx).setSiteContext(spec)`) don't. A call that
 * leaves `ctx` out hands its spec to the ctx slot and used to stop with words
 * about the spec ("spec must be an object") or, for a read, to run quietly.
 * `lint.ts` says it from the source before a run; `guardKitNamespaces` says it
 * in the run, with the call written out.
 */

/** The kit's namespaces, as a script imports them from `@permitzip/bim-script`. */
export const KIT_NAMESPACES: Readonly<Record<string, object>> = {
  units,
  routes,
  parts,
  acoustics,
  anchorage,
  building,
  equipment,
  documents,
  markups,
  drafting,
  checks,
  cost,
  schedule,
  electrical,
  fireAlarm,
  plumbing,
  mechanical,
  automation,
  controls,
  sequence,
  thermal,
  civil,
  rendering,
  sightlines,
  ifc,
  branches,
  pullRequests,
};

/** One namespace function that takes the script context first, with its parameter names as the reference declares them. */
export interface CtxFirstKitCall {
  readonly namespace: string;
  readonly member: string;
  /** Parameter names in order, `ctx` first (`["ctx", "spec"]`). */
  readonly params: readonly string[];
}

/** The parameter names of a reference signature (`setSiteContext(ctx: ScriptContext, spec: SiteContextSpec): X` → ctx, spec). */
export function signatureParams(signature: string): readonly string[] {
  let i = signature.indexOf("(");
  if (i < 0) return [];
  const params: string[] = [];
  let depth = 0;
  let current = "";
  for (i += 1; i < signature.length; i++) {
    const c = signature[i]!;
    if (depth === 0 && (c === "," || c === ")")) {
      const name = /^\s*(?:\.\.\.)?([A-Za-z_$][\w$]*)/.exec(current)?.[1];
      if (name) params.push(name);
      current = "";
      if (c === ")") break;
      continue;
    }
    if (c === "(" || c === "[" || c === "{" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === "}" || (c === ">" && signature[i - 1] !== "=")) depth--;
    current += c;
  }
  return params;
}

const CTX_FIRST_RE = /^\s*[A-Za-z_$][\w$]*\s*(?:<[^(]*>)?\s*\(\s*ctx\s*:\s*ScriptContext\b/;
let ctxFirstCalls: ReadonlyMap<string, CtxFirstKitCall> | null = null;

/** Every namespace function whose reference signature takes `ctx: ScriptContext` first, by `namespace.member`. */
export function ctxFirstKitCalls(): ReadonlyMap<string, CtxFirstKitCall> {
  if (ctxFirstCalls) return ctxFirstCalls;
  const out = new Map<string, CtxFirstKitCall>();
  for (const entry of KIT_ENTRIES) {
    const m = /^([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)$/.exec(entry.name);
    if (!m || !(m[1]! in KIT_NAMESPACES) || out.has(entry.name) || !CTX_FIRST_RE.test(entry.signature)) continue;
    out.set(entry.name, { namespace: m[1]!, member: m[2]!, params: signatureParams(entry.signature) });
  }
  ctxFirstCalls = out;
  return out;
}

/** `rendering.setSiteContext(ctx, spec)`: the call as the namespace form writes it. */
export function ctxFirstCallWords(call: CtxFirstKitCall): string {
  return `${call.namespace}.${call.member}(${call.params.join(", ")})`;
}

/** What the call got instead of ctx, in a few words. */
function describeArg(value: unknown, argCount: number): string {
  if (argCount === 0) return "nothing";
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (Array.isArray(value)) return `a list of ${value.length}`;
  if (typeof value === "string") return `the text ${JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value)}`;
  if (typeof value === "number" || typeof value === "boolean") return `${typeof value} ${String(value)}`;
  if (typeof value === "function") return "a function";
  if (typeof value === "object") {
    const keys = Object.keys(value as object);
    return keys.length > 0 ? `an object { ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ", …" : ""} }` : "an object";
  }
  return typeof value;
}

/** The run's words for a namespace call whose first argument isn't the script context. */
export function missingCtxMessage(call: CtxFirstKitCall, got: unknown, argCount: number): string {
  const written = ctxFirstCallWords(call);
  return `${written}: the first argument must be the script context (ctx) your script's run was given, and this call got ${describeArg(got, argCount)}. Pass ctx first: ${written}.`;
}

const GUARDED = new WeakSet<object>();

/**
 * Wraps every ctx-first namespace function so a call without the script
 * context stops with words that say so (`missingCtxMessage`), before the
 * function reads its spec. In place, once; the kit's index calls it, so
 * every script (and the sealed runner, which imports the index) gets it.
 */
export function guardKitNamespaces(): void {
  for (const call of ctxFirstKitCalls().values()) {
    const ns = KIT_NAMESPACES[call.namespace] as Record<string, unknown>;
    const descriptor = Object.getOwnPropertyDescriptor(ns, call.member);
    const fn: unknown = descriptor?.value;
    if (typeof fn !== "function" || GUARDED.has(fn) || !descriptor?.writable) continue;
    const original = fn as (...args: unknown[]) => unknown;
    const guarded = function (this: unknown, ...args: unknown[]): unknown {
      if (!mayBeScriptContext(args[0])) throw new ScriptRunError(missingCtxMessage(call, args[0], args.length));
      return original.apply(this, args);
    };
    Object.defineProperty(guarded, "name", { value: original.name });
    Object.defineProperty(guarded, "length", { value: original.length });
    GUARDED.add(guarded);
    ns[call.member] = guarded;
  }
}
