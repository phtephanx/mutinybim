// SPDX-License-Identifier: Apache-2.0
//
// Shapes a request to what a profile's model takes, and checks it. `shapeRequest` repairs what can be repaired (a
// level the model does not take, sampling it refuses, a forced tool choice, too many output tokens, a tool schema in
// a dialect the model refuses, reasoning data from another model); `conversationProblems` and `profileProblems` list
// what is still wrong. The client sends nothing that has a problem, so a 400 can only come from the conversation's
// content, never from our own parameters.

import type { EffortLevel, LlmProfile } from "./profiles";
import type { LlmMessage, Part, Effort, LlmRequest, ToolSpec, ToolChoice, WarningCode } from "./types";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Output tokens never asked for below this, even when the window looks full (the vendor then says so). */
export const MIN_OUTPUT_TOKENS = 1024;
/** Tokens kept free between the prompt estimate and the window. */
export const CONTEXT_MARGIN_TOKENS = 2048;

// ---------------------------------------------------------------- effort

/**
 * The level sent for a requested one, or undefined when the model takes no level (nothing is sent). An unknown level
 * becomes the highest; "none" without an alias becomes the lowest (thinking is never switched off silently upward).
 */
export function effortFor(profile: LlmProfile, requested: string | undefined): EffortLevel | undefined {
  const { effort } = profile;
  if (!effort.param || !effort.highest) return undefined;
  const want = (requested ?? effort.default ?? effort.highest).toLowerCase() as Effort;
  if ((effort.allowed as readonly string[]).includes(want)) return want as EffortLevel;
  const alias = effort.aliases[want];
  if (alias && effort.allowed.includes(alias)) return alias;
  if (want === "none" && effort.allowed[0]) return effort.allowed[0];
  return effort.highest;
}

// ---------------------------------------------------------------- output tokens

/** A deliberate over-estimate of a request's prompt tokens: three characters per token. */
export function estimatePromptTokens(request: Pick<LlmRequest, "system" | "messages" | "tools">): number {
  const chars = (request.system ?? "").length + JSON.stringify(request.messages ?? []).length + JSON.stringify(request.tools ?? []).length;
  return Math.ceil(chars / 3);
}

/** The output limit to ask for: the wish, within the profile's maximum and the room the window has left. */
export function outputLimit(profile: LlmProfile, wanted: number | undefined, promptTokens: number): number {
  const room = profile.contextWindow - promptTokens - CONTEXT_MARGIN_TOKENS;
  const w = Number(wanted);
  const cap = Math.min(Number.isFinite(w) && w > 0 ? Math.floor(w) : profile.maxOutputTokens, profile.maxOutputTokens);
  return Math.max(Math.min(cap, room), Math.min(MIN_OUTPUT_TOKENS, cap));
}

// ---------------------------------------------------------------- tool schemas

export const GEMINI_KEYS = new Set(["type", "format", "title", "description", "nullable", "items", "minItems", "maxItems", "enum",
  "properties", "required", "minProperties", "maxProperties", "minimum", "maximum", "minLength", "maxLength", "pattern",
  "anyOf", "propertyOrdering"]);
export const GEMINI_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object"]);
const DROP_ALWAYS = new Set(["$schema", "$id", "$comment", "$anchor", "strict"]);

/** Resolves `#/$defs/x` and `#/definitions/x` against the root, or undefined. */
function lookupRef(ref: string, defs: Json): Json | undefined {
  const m = /^#\/(?:\$defs|definitions)\/(.+)$/.exec(ref);
  if (!m?.[1]) return undefined;
  const found = defs[m[1].replace(/~1/g, "/").replace(/~0/g, "~")];
  return isObject(found) ? found : undefined;
}

/** A placeholder for a subtree that cannot be sent as is (too deep, cyclic, or an unresolvable $ref). */
function opaqueSchema(dialect: LlmProfile["tools"]["schemaDialect"], why: string): Json {
  return dialect === "gemini-openapi" ? { type: "object", description: `any JSON object (${why})` } : { description: `any JSON value (${why})` };
}

function toGemini(input: Json): Json {
  const out: Json = {};
  let node: Json = { ...input };
  // anyOf/oneOf with a null branch -> nullable; a single remaining branch is merged in.
  const union = (Array.isArray(node.anyOf) ? node.anyOf : Array.isArray(node.oneOf) ? node.oneOf : undefined) as unknown[] | undefined;
  if (union) {
    const branches = union.filter(isObject);
    const real = branches.filter((b) => b.type !== "null");
    if (real.length !== branches.length) out.nullable = true;
    const { anyOf: _a, oneOf: _o, ...rest } = node;
    if (real.length === 1) node = { ...real[0], ...rest };
    else { node = rest; if (real.length) out.anyOf = real; }
  }
  let type = node.type;
  // type: ["string", "null"] -> string + nullable; several types -> anyOf.
  if (Array.isArray(type)) {
    const real = type.filter((t) => t !== "null");
    if (real.length !== type.length) out.nullable = true;
    if (real.length === 1) type = real[0];
    else { type = undefined; out.anyOf = real.filter((t) => GEMINI_TYPES.has(String(t))).map((t) => ({ type: t })); }
  }
  if (Array.isArray(node.allOf)) {
    const parts = node.allOf.filter(isObject);
    if (parts.length && parts.every((p) => p.type === "object" || isObject(p.properties))) {
      type ??= "object";
      node.properties = Object.assign({}, ...parts.map((p) => p.properties ?? {}), node.properties ?? {});
      node.required = [...new Set([...parts.flatMap((p) => (Array.isArray(p.required) ? p.required : [])),
        ...(Array.isArray(node.required) ? node.required : [])])];
    } else if (parts[0]) Object.assign(node, { ...parts[0], ...node });
  }
  if (node.const !== undefined && typeof node.const === "string") { node.enum = [node.const]; type ??= "string"; }
  if (type === undefined && !out.anyOf) {
    type = isObject(node.properties) ? "object" : node.items !== undefined ? "array"
      : Array.isArray(node.enum) && node.enum.every((v) => typeof v === "string") ? "string" : undefined;
  }
  if (type !== undefined) out.type = GEMINI_TYPES.has(String(type)) ? type : "string";
  for (const [key, value] of Object.entries(node)) {
    if (!GEMINI_KEYS.has(key) || key === "type" || key === "anyOf" || (key === "nullable" && out.nullable)) continue;
    out[key] = value;
  }
  if (out.format !== undefined && out.format !== "enum" && out.format !== "date-time") delete out.format;
  // Gemini takes enums on strings only, and no empty strings in them.
  if (Array.isArray(out.enum)) {
    const values = out.enum.filter((v) => typeof v === "string" && v !== "");
    if (out.type === "string" && values.length) out.enum = values;
    else delete out.enum;
  }
  for (const key of ["minItems", "maxItems", "minProperties", "maxProperties", "minLength", "maxLength"]) {
    if (out[key] !== undefined && !(Number.isInteger(out[key]) && Number(out[key]) >= 0)) delete out[key];
  }
  for (const key of ["minimum", "maximum"]) if (out[key] !== undefined && typeof out[key] !== "number") delete out[key];
  if (out.pattern !== undefined && typeof out.pattern !== "string") delete out.pattern;
  return out;
}

/**
 * A copy of a tool's parameter schema the profile's model takes: local $refs inlined, unsupported keywords dropped
 * (Gemini: only its OpenAPI subset), subtrees deeper than the profile allows replaced, and an object at the root.
 */
export function sanitizeSchema(schema: unknown, profile: LlmProfile): Json {
  const dialect = profile.tools.schemaDialect;
  const root = isObject(schema) ? schema : {};
  const defs: Json = { ...(isObject(root.definitions) ? root.definitions : {}), ...(isObject(root.$defs) ? root.$defs : {}) };
  const walk = (raw: unknown, depth: number, seen: string[]): unknown => {
    if (!isObject(raw)) return dialect === "gemini-openapi" ? { type: "string" } : (typeof raw === "boolean" ? {} : raw);
    if (depth > profile.tools.maxSchemaDepth) return opaqueSchema(dialect, "schema too deep");
    let node: Json = { ...raw };
    if (typeof node.$ref === "string") {
      const ref = node.$ref;
      const target = lookupRef(ref, defs);
      if (!target || seen.includes(ref) || seen.length >= 8) return opaqueSchema(dialect, target ? "recursive schema" : "unresolved reference");
      const { $ref: _drop, ...rest } = node;
      return walk({ ...target, ...rest }, depth, [...seen, ref]);
    }
    for (const key of Object.keys(node)) if (DROP_ALWAYS.has(key) || key === "$defs" || key === "definitions") delete node[key];
    if (isObject(node.properties)) {
      node.properties = Object.fromEntries(Object.entries(node.properties).map(([k, v]) => [k, walk(v, depth + 1, seen)]));
    }
    if (node.items !== undefined) {
      node.items = Array.isArray(node.items) ? walk(node.items[0] ?? {}, depth + 1, seen) : walk(node.items, depth + 1, seen);
    }
    for (const key of ["anyOf", "oneOf", "allOf"]) {
      // A {type: "null"} branch is kept as is: toGemini turns it into nullable.
      if (Array.isArray(node[key])) {
        node[key] = (node[key] as unknown[]).map((b) => (isObject(b) && b.type === "null" ? b : walk(b, depth + 1, seen)));
      }
    }
    if (isObject(node.additionalProperties)) node.additionalProperties = walk(node.additionalProperties, depth + 1, seen);
    if (dialect === "gemini-openapi") {
      node = toGemini(node);
      if (node.type === "array" && !isObject(node.items)) node.items = { type: "string" };
      if (isObject(node.properties) && !Object.keys(node.properties).length) delete node.properties;
    }
    if (Array.isArray(node.required)) {
      const props = isObject(node.properties) ? node.properties : {};
      const required = node.required.filter((r, i, all) => typeof r === "string" && r in props && all.indexOf(r) === i);
      if (required.length) node.required = required; else delete node.required;
    }
    return node;
  };
  const out = walk(root, 1, []) as Json;
  out.type = "object";
  delete out.anyOf; delete out.oneOf; delete out.allOf; delete out.nullable; delete out.enum;
  if (dialect === "json-schema" && !isObject(out.properties)) out.properties = {};
  return out;
}

/** A copy of a tool the profile's model takes: description cut, schema sanitized, strict only where honoured. */
export function sanitizeTool(tool: ToolSpec, profile: LlmProfile): ToolSpec {
  const description = typeof tool.description === "string" ? tool.description : "";
  const max = profile.tools.maxDescriptionChars;
  return {
    name: tool.name,
    description: description.length > max ? `${description.slice(0, max - 15)} [... cut]` : description,
    inputSchema: sanitizeSchema(tool.inputSchema, profile),
    ...(tool.strict && profile.tools.strict === "send" ? { strict: true } : {}),
  };
}

// ---------------------------------------------------------------- shaping

/** A request shaped for one profile and model: every field is one the model takes. */
export interface ShapedRequest {
  readonly system?: string;
  readonly messages: readonly LlmMessage[];
  readonly tools?: readonly ToolSpec[];
  readonly toolChoice?: ToolChoice;
  readonly effort?: EffortLevel;
  readonly maxOutputTokens: number;
  readonly temperature?: number;
  readonly topP?: number;
  readonly topK?: number;
  readonly cache: boolean;
}

export interface Shaped {
  readonly request: ShapedRequest;
  /** What was changed, for receipts and tests: `stripped:temperature`, `effort:max->high`, ... */
  readonly notes: readonly string[];
  readonly warnings: readonly { readonly code: WarningCode; readonly detail: string }[];
}

/**
 * Builds the request the profile's model takes. Never throws; conversationProblems says what could not be repaired.
 * Reasoning data written by another stack or model is dropped (its text is kept).
 */
export function shapeRequest(profile: LlmProfile, request: LlmRequest, upstreamId: string = profile.model): Shaped {
  const notes: string[] = [];
  const warnings: { code: WarningCode; detail: string }[] = [];
  const note = (code: WarningCode, text: string) => { notes.push(text); warnings.push({ code, detail: text }); };

  const sampling: Pick<ShapedRequest, "temperature" | "topP" | "topK"> = {};
  for (const [key, allowed, wire] of [["temperature", profile.sampling.temperature, "temperature"],
    ["topP", profile.sampling.topP, "top_p"], ["topK", profile.sampling.topK, "top_k"]] as const) {
    const value = request[key];
    if (value === undefined) continue;
    if (allowed) Object.assign(sampling, { [key]: value });
    else note("param-dropped", `stripped:${wire}`);
  }

  const requested = request.effort;
  const effort = effortFor(profile, requested);
  if (requested && effort && requested !== effort) note("effort-rounded", `effort:${requested}->${effort}`);
  if (requested && requested !== "none" && !effort && profile.effort.param === null) note("param-dropped", "stripped:reasoning_effort");

  let tools: ToolSpec[] | undefined = request.tools?.length ? request.tools.map((t) => sanitizeTool(t, profile)) : undefined;
  let toolChoice: ToolChoice | undefined = tools ? (request.toolChoice ?? "auto") : undefined;
  if (tools && toolChoice && !profile.tools.toolChoice.includes(toolChoice)) {
    // A forced choice ("required") is a 400 on current Claude models (docs/models.md:174-177): ask with auto.
    const to = profile.tools.toolChoice.includes("auto") ? "auto" : undefined;
    if (toolChoice !== "auto" || to) note("tool-choice-changed", `tool_choice:${toolChoice}->${to ?? "unset"}`);
    if (toolChoice === "none" && !to) tools = undefined;
    toolChoice = to;
  }

  let dropped = 0;
  const messages = request.messages.map((m): LlmMessage => {
    if (m.role !== "assistant") return m;
    const parts = m.parts.flatMap((p): Part[] => {
      if ((p.type !== "reasoning" && p.type !== "tool-call") || !p.opaque) return [p];
      if (p.opaque.stack === profile.stack && p.opaque.upstreamId === upstreamId) return [p];
      dropped++;
      const { opaque: _o, ...rest } = p;
      return rest.type === "reasoning" && !rest.text ? [] : [rest as Part];
    });
    return { ...m, parts };
  });
  if (dropped) note("opaque-dropped", `dropped:${dropped} reasoning blocks from another model`);

  const wanted = request.maxOutputTokens ?? profile.maxOutputTokens;
  const limit = outputLimit(profile, wanted, estimatePromptTokens({ system: request.system, messages, tools }));
  if (limit !== wanted) note("output-clamped", `max_output_tokens:${wanted}->${limit}`);

  return {
    request: {
      ...(request.system !== undefined ? { system: request.system } : {}),
      messages,
      ...(tools ? { tools } : {}),
      ...(toolChoice ? { toolChoice } : {}),
      ...(effort ? { effort } : {}),
      maxOutputTokens: limit,
      ...sampling,
      cache: request.cache !== "off" && profile.cache === "breakpoints",
    },
    notes, warnings,
  };
}

// ---------------------------------------------------------------- the conversation validator

const isWellFormed = (s: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

/**
 * What a vendor would refuse in the conversation itself: tool calls without results, results without calls,
 * arguments that are not a JSON object, bad or duplicate tool names, too many tools, unpaired surrogates, empty
 * assistant turns, and inputs the model does not take. An empty list means it may be sent.
 */
export function conversationProblems(profile: LlmProfile, request: ShapedRequest): string[] {
  const problems: string[] = [];
  if (!request.messages.length) problems.push("no messages");
  const tools = request.tools ?? [];
  if (tools.length > profile.tools.maxTools) problems.push(`${tools.length} tools; at most ${profile.tools.maxTools}`);
  const names = new Set<string>();
  for (const t of tools) {
    if (typeof t.name !== "string" || !profile.tools.nameRe.test(t.name)) problems.push(`bad tool name ${JSON.stringify(t.name)} for ${profile.id}`);
    else if (names.has(t.name)) problems.push(`duplicate tool name ${t.name}`);
    names.add(t.name);
  }
  if (request.system !== undefined && !isWellFormed(request.system)) problems.push("system: unpaired surrogate");
  let open = new Set<string>();       // tool call ids still waiting for their result
  request.messages.forEach((m, i) => {
    const where = `message ${i} (${m.role})`;
    if (m.role !== "tool" && open.size) problems.push(`${where}: tool calls ${[...open].join(", ")} have no result`);
    if (i === 0 && m.role !== "user") problems.push(`${where}: the first message must be the person's`);
    for (const p of m.parts) {
      if ((p.type === "text" || p.type === "reasoning") && !isWellFormed(p.text)) problems.push(`${where}: unpaired surrogate in text`);
      if (p.type === "image" && !profile.input.image) problems.push(`${where}: ${profile.id} takes no images`);
      if (p.type === "file" && !profile.input.pdf) problems.push(`${where}: ${profile.id} takes no files`);
    }
    if (m.role === "assistant") {
      const calls = m.parts.filter((p) => p.type === "tool-call");
      const said = m.parts.some((p) => (p.type === "text" && p.text) || (p.type === "reasoning" && p.opaque));
      if (!calls.length && !said) problems.push(`${where}: empty assistant turn`);
      open = new Set();
      for (const call of calls) {
        if (!call.id) problems.push(`${where}: tool call without an id`);
        if (!call.name) problems.push(`${where}: tool call without a name`);
        if (!isObject(call.input)) problems.push(`${where}: tool call ${call.id} has arguments that are not a JSON object`);
        open.add(call.id);
      }
    } else if (m.role === "tool") {
      for (const p of m.parts) {
        if (p.type !== "tool-result") { problems.push(`${where}: a tool message holds only tool results`); continue; }
        if (!open.has(p.callId)) problems.push(`${where}: result for unknown tool call ${p.callId}`);
        open.delete(p.callId);
      }
    } else if (m.parts.some((p) => p.type === "tool-call" || p.type === "tool-result" || p.type === "reasoning")) {
      problems.push(`${where}: a person's message holds no tool calls, results or reasoning`);
    }
  });
  if (open.size) problems.push("the last tool calls have no results");
  return problems;
}

// ---------------------------------------------------------------- the wire validator

/** Reads a dotted path ("output_config.effort") from a body. */
export function getPath(body: Json, path: string): unknown {
  return path.split(".").reduce<unknown>((node, key) => (isObject(node) ? node[key] : undefined), body);
}

/** Sets a dotted path in a body, creating objects on the way. */
export function setPath(body: Json, path: string, value: unknown): void {
  const keys = path.split(".");
  let node = body;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(node[key])) node[key] = {};
    node = node[key] as Json;
  }
  node[keys[keys.length - 1] as string] = value;
}

/** The top-level keys never sent to this profile's model. */
export function forbiddenKeys(profile: LlmProfile): Set<string> {
  const forbidden = new Set(profile.forbiddenParams);
  if (!profile.sampling.temperature) forbidden.add("temperature");
  if (!profile.sampling.topP) forbidden.add("top_p");
  if (!profile.sampling.topK) forbidden.add("top_k");
  if (!profile.effort.param) forbidden.add("reasoning_effort");
  return forbidden;
}

/** Removes forbidden top-level keys from a wire body (in place). Returns `stripped:<key>` notes. */
export function stripForbidden(profile: LlmProfile, body: Json): string[] {
  const forbidden = forbiddenKeys(profile);
  const notes: string[] = [];
  for (const key of Object.keys(body)) if (forbidden.has(key)) { delete body[key]; notes.push(`stripped:${key}`); }
  return notes;
}

function schemaProblems(schema: unknown, profile: LlmProfile, where: string): string[] {
  const problems: string[] = [];
  if (!isObject(schema)) return [`${where}: parameters is not an object`];
  if (schema.type !== "object") problems.push(`${where}: parameters must be an object schema`);
  const gemini = profile.tools.schemaDialect === "gemini-openapi";
  const visit = (node: unknown, depth: number, path: string) => {
    if (!isObject(node)) { if (gemini) problems.push(`${path}: not a schema object`); return; }
    if (depth > profile.tools.maxSchemaDepth + 1) { problems.push(`${path}: deeper than ${profile.tools.maxSchemaDepth}`); return; }
    if ("$ref" in node) problems.push(`${path}: unresolved $ref`);
    if ("strict" in node) problems.push(`${path}: strict is never sent inside a schema`);
    if (gemini) {
      for (const key of Object.keys(node)) if (!GEMINI_KEYS.has(key)) problems.push(`${path}: Gemini schemas take no "${key}"`);
      if (node.type !== undefined && !GEMINI_TYPES.has(String(node.type))) problems.push(`${path}: type ${JSON.stringify(node.type)}`);
      if (node.enum !== undefined && (node.type !== "string" || !Array.isArray(node.enum)
        || !node.enum.every((v) => typeof v === "string" && v !== ""))) problems.push(`${path}: enum only on strings, no empty values`);
      if (node.type === "array" && !isObject(node.items)) problems.push(`${path}: array without items`);
      if (node.format !== undefined && node.format !== "enum" && node.format !== "date-time") problems.push(`${path}: format ${String(node.format)}`);
    }
    if (isObject(node.properties)) for (const [k, v] of Object.entries(node.properties)) visit(v, depth + 1, `${path}.${k}`);
    if (node.items !== undefined) visit(node.items, depth + 1, `${path}[]`);
    for (const key of ["anyOf", "oneOf", "allOf"]) {
      if (Array.isArray(node[key])) (node[key] as unknown[]).forEach((b, i) => visit(b, depth + 1, `${path}.${key}[${i}]`));
    }
  };
  visit(schema, 1, where);
  return problems;
}

/** The tool choice in a wire body as a plain value ("auto", "none", "required", or a forced object). */
function choiceOf(body: Json): unknown {
  const c = body.tool_choice;
  if (isObject(c) && typeof c.type === "string") return c.type === "any" || c.type === "tool" || c.type === "function" ? c : c.type;
  return c;
}

/** Everything in a wire body (either dialect) the profile's model would refuse, or an empty list. */
export function profileProblems(profile: LlmProfile, body: Json): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(body)) if (forbiddenKeys(profile).has(key)) problems.push(`${key} is never sent to ${profile.id}`);
  if (profile.effort.param) {
    const level = getPath(body, profile.effort.param);
    if (level === undefined) problems.push(`no explicit ${profile.effort.param} (the vendor would use ${profile.effort.gatewayDefault})`);
    else if (!profile.effort.allowed.includes(level as EffortLevel)) problems.push(`${profile.effort.param} ${String(level)} is not one of ${profile.effort.allowed.join("|")}`);
  }
  const limit = body[profile.maxTokensParam];
  if (limit === undefined) problems.push(`no ${profile.maxTokensParam}`);
  else if (!Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > profile.maxOutputTokens) {
    problems.push(`${profile.maxTokensParam} ${String(limit)} is outside 1..${profile.maxOutputTokens}`);
  }
  const choice = choiceOf(body);
  if (choice !== undefined && !profile.tools.toolChoice.includes(choice as ToolChoice)) {
    problems.push(`tool_choice ${JSON.stringify(choice).slice(0, 60)} is not allowed (only ${profile.tools.toolChoice.join("|") || "none sent"})`);
  }
  const tools = body.tools;
  if (tools !== undefined) {
    if (!Array.isArray(tools)) problems.push("tools is not a list");
    else {
      if (tools.length > profile.tools.maxTools) problems.push(`${tools.length} tools; at most ${profile.tools.maxTools}`);
      const names = new Set<string>();
      tools.forEach((tool, i) => {
        // OpenAI: {type: "function", function: {...}}; Anthropic: {name, description, input_schema}.
        const fn = isObject(tool) && tool.type === "function" && isObject(tool.function) ? tool.function
          : isObject(tool) && tool.type === undefined && "input_schema" in tool ? tool : undefined;
        if (!fn) { problems.push(`tool ${i}: only function tools are sent`); return; }
        const name = fn.name;
        const where = `tool ${typeof name === "string" ? name : i}`;
        if (typeof name !== "string" || !profile.tools.nameRe.test(name)) problems.push(`${where}: bad name for ${profile.id}`);
        else if (names.has(name)) problems.push(`${where}: duplicate name`);
        else names.add(name);
        if (typeof fn.description === "string" && fn.description.length > profile.tools.maxDescriptionChars) {
          problems.push(`${where}: description longer than ${profile.tools.maxDescriptionChars}`);
        }
        if ("strict" in fn && profile.tools.strict === "drop") problems.push(`${where}: strict is never sent to ${profile.id}`);
        problems.push(...schemaProblems(fn.parameters ?? fn.input_schema, profile, where));
      });
    }
  }
  return problems;
}
