/**
 * @jest-environment node
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CHECKS_SCHEMA,
  ModelView,
  asksQuestion,
  counts,
  evaluateAssertion,
  evaluateReply,
  evaluateRun,
  evaluateToolResult,
  evaluateTrace,
  noopGateProblems,
  numbersIn,
  parseAllowance,
  referenceGateProblems,
  verdictOf,
  type CallFact,
  type RunChecks,
  type RunFacts,
} from "../check";
import { diffFingerprints, fingerprintModel } from "../fingerprint";
import { parseRequestSet } from "../plan";
import { callFacts } from "../check-run";

// The mechanical checker. Pure: synthetic models, and real request lines from the request set. No tool server.

const FT = 304.8;
const level = { id: "L1", kind: "level", name: "Level 1", elevationMm: 0 };
const main = { id: "main", kind: "run_segment", systemId: "sa-1", levelId: "L1", start: { x: 27.5 * FT, y: 15 * FT, z: 11 * FT }, end: { x: 8 * FT, y: 15 * FT, z: 11 * FT }, size: { shape: "rect", width: 1168.4, height: 305 }, branches: [] as string[] };
const ret = { id: "ret", kind: "run_segment", systemId: "ra-1", levelId: "L1", start: { x: 32.5 * FT, y: 15 * FT, z: 11 * FT }, end: { x: 52 * FT, y: 15 * FT, z: 11 * FT }, size: { shape: "rect", width: 1168.4, height: 305 } };
const sa = { id: "sa-1", kind: "mep_system", name: "Supply air", systemKind: "supply_air" };
const sheet = { id: "sheet-1", kind: "sheet", number: "E-601", title: "Panel schedules" };
const markup = { id: "mk-1", kind: "drawing_item", shape: "markup", ownerId: "sheet-1", markup: { status: "open", note: "Retitle" } };
const base = { revision: 1, elements: { L1: level, main, ret, "sa-1": sa, "sheet-1": sheet, "mk-1": markup } };

/** The model after the reference script of a capped 14 in branch: one branch, one tee, the main's branches list. */
function withBranch(endY: number) {
  const branch = { id: "br", kind: "run_segment", systemId: "sa-1", levelId: "L1", start: { x: 12 * FT, y: 16.9 * FT, z: 11 * FT }, end: { x: 12 * FT, y: endY * FT, z: 11 * FT }, size: { shape: "round", diameter: 355.6 } };
  const tee = { id: "tee", kind: "run_fitting", systemId: "sa-1", levelId: "L1", fittingType: "tee", position: { x: 12 * FT, y: 15 * FT, z: 11 * FT } };
  return { revision: 2, elements: { ...base.elements, main: { ...main, branches: ["tee"] }, br: branch, tee } };
}

const view = (m: { elements: unknown }) => new ModelView(m);

describe("the assertion language", () => {
  const after = withBranch(24.9);

  test("count, fields with units and tolerances, and a selection by system and size", () => {
    const sel = "run_segment where systemId=sa-1 and size.shape=round and size.diameter=355.6 mm";
    expect(evaluateAssertion(`${sel}: count = 1`, view(after), view(base))).toEqual({ status: "pass", reason: "" });
    expect(evaluateAssertion(`${sel}: start.z = 11 ft ±1 in, end.z = 11 ft ±1 in, start.x = 12 ft ±1 ft`, view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion(`${sel}: count = 2`, view(after), view(base))).toEqual({ status: "fail", reason: "count is 1, expected = 2" });
    expect(evaluateAssertion("run_segment where systemId=ra-1: count = 1 (unchanged)", view(after), view(base)).status).toBe("pass");
  });

  test("'N ft north' passes either as the branch's length or as its end N ft from the main's centreline", () => {
    const clause = "plan length = 8 ft ±0.5 ft or end.y = 23 ft ±0.5 ft or start.y = 23 ft ±0.5 ft";
    const sel = "run_segment where size.shape=round";
    expect(evaluateAssertion(`${sel}: ${clause}`, view(withBranch(24.9)), view(base)).status).toBe("pass"); // 8 ft long
    expect(evaluateAssertion(`${sel}: ${clause}`, view(withBranch(23)), view(base)).status).toBe("pass"); // ends at 23 ft
    expect(evaluateAssertion(`${sel}: ${clause}`, view(withBranch(20)), view(base)).status).toBe("fail");
  });

  test("names, 'on', base counts, identical to base, sets and list fields", () => {
    expect(evaluateAssertion("run_fitting: count = base count + 1", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("ret unchanged", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("main unchanged", view(after), view(base))).toMatchObject({ status: "fail" });
    expect(evaluateAssertion("run_segment where systemId=ra-1: identical to base", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("run_segment on Level 1: count = 3", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("run_segment where systemId=sa-1: on Level 1, level = Level 1", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("main: branches count = 1, branches include tee", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("mep_system: count = 1, name contains 'Supply', systemKind starts with supply", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("sheet: numbers = {E-601}", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("drawing_item where shape = markup and ownerId = E-601: count = 1, markup.status = open, markup.note is set", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("level: count = 1; level Level 1: elevationMm = 0", view(after), view(base)).status).toBe("pass");
    expect(evaluateAssertion("level count != 1", view(after), view(base)).status).toBe("fail");
  });

  test("prose, an unknown field, a name nothing has and an object compared with text are unchecked, not guessed", () => {
    const cases = [
      "that segment is linked to a run_fitting whose ports include the level sa-1 main",
      "bim_inspect_network from GR-2 reaches GM-1",
      "run_segment where size = rect 16 in x 10 in on Level 1: plan length total 20 ft ±0.5 ft",
      "run_segment where systemId=sa-1: insulation.kindd = wrap",
      "the Level 2 branch: size nominal = 3 in",
      "GR-2: reaches GM-1",
    ];
    for (const text of cases) expect(evaluateAssertion(text, view(after), view(base)).status).toBe("unchecked");
    expect(evaluateAssertion(cases[2] as string, view(after), view(base)).reason).toMatch(/can't be compared|isn't one this checker reads/);
    // A kind neither model has is read, not unchecked: nothing of it was made (a negative check on something that must not appear).
    expect(evaluateAssertion("part where mark=L-2C: count = 1", view(after), view(base))).toMatchObject({ status: "fail" });
    expect(evaluateAssertion("service_link where source.elementId = JB-1 count >= 1", view(after), view(base))).toMatchObject({ status: "fail" });
  });
});

describe("the forms added in v3.2", () => {
  /** A supply main with a tapped, capped branch; RTU-1 joins supply and return; a markup, a note, a window and a pump type. */
  const net = {
    revision: 7,
    elements: {
      L1: level,
      L2: { id: "L2", kind: "level", name: "Level 2", elevationMm: 3657.6 },
      "sa-1": sa,
      "ra-1": { id: "ra-1", kind: "mep_system", name: "Return air", systemKind: "return_air" },
      m: { id: "m", kind: "run_segment", systemId: "sa-1", levelId: "L1", start: { x: 0, y: 15 * FT, z: 11 * FT }, end: { x: 20 * FT, y: 15 * FT, z: 11 * FT }, size: { shape: "rect", width: 406.4, height: 254 }, links: { start: { elementId: "rtu", port: "supply" } } },
      t: { id: "t", kind: "run_fitting", systemId: "sa-1", fittingType: "tap", host: { segmentId: "m" }, ports: [{ id: "branch", link: { elementId: "b", port: "start" } }] },
      b: { id: "b", kind: "run_segment", systemId: "sa-1", levelId: "L1", start: { x: 8 * FT, y: 15.9 * FT, z: 11 * FT }, end: { x: 8 * FT, y: 21 * FT, z: 11 * FT }, size: { shape: "round", diameter: 203.2 }, links: { start: { elementId: "t", port: "branch" }, end: { elementId: "c", port: "a" } } },
      c: { id: "c", kind: "run_fitting", systemId: "sa-1", fittingType: "cap", ports: [{ id: "a", link: { elementId: "b", port: "end" } }] },
      r: { id: "r", kind: "run_segment", systemId: "ra-1", levelId: "L1", start: { x: 30 * FT, y: 15 * FT, z: 11 * FT }, end: { x: 50 * FT, y: 15 * FT, z: 10.5 * FT }, size: { shape: "rect", width: 1168.4, height: 305 }, links: { start: { elementId: "rtu", port: "return" } } },
      rtu: { id: "rtu", kind: "part", mark: "RTU-1", levelId: "L1", position: { x: 25 * FT, y: 15 * FT }, links: { supply: { elementId: "m" }, return: { elementId: "r" } } },
      w: { id: "w", kind: "wall", placement: { levelId: "L2" }, start: { x: 0, y: 0 }, end: { x: 40 * FT, y: 0 } },
      win: { id: "win", kind: "opening", openingType: "window", hostId: "w", offset: 8 * FT, values: { "opening.sill_mm": 914.4 } },
      mk: { id: "mk", kind: "drawing_item", shape: "markup", ownerId: "sheet-1", points: [{ x: 280, y: 260 }, { x: 320, y: 300 }], markup: { status: "addressed", note: "x", addressedNote: "Retitled" } },
      note: { id: "note", kind: "drawing_item", shape: "text", ownerId: "sheet-1", note: { paragraphs: [{ runs: [{ text: "HEAVY-DUTY " }, { text: "TRAFFIC RATED" }] }, { runs: [{ text: "COVER" }] }] } },
      ckt: { id: "ckt", kind: "service_link", description: "Living room TV", source: { elementId: "rtu", positions: [5] }, members: [{ elementId: "rtu" }] },
    },
  };
  const { b: _b, c: _c, t: _t, ...kept } = net.elements;
  const before = { revision: 6, elements: { ...kept, rtu: { ...net.elements.rtu, position: { x: 25 * FT, y: 14 * FT } } } };
  const check = (text: string) => evaluateAssertion(text, view(net), view(before));

  test("reaches follows links, fitting ports, a tap's host and stays in one system; A->B follows an id", () => {
    expect(check("run_segment where size.shape=round: reaches run_segment where size.shape=rect and systemId=sa-1").status).toBe("pass");
    expect(check("run_segment where size.shape=round: reaches RTU-1").status).toBe("pass");
    // RTU-1 joins supply and return: a walk that started on supply doesn't cross to return through it.
    expect(check("run_segment where size.shape=round: reaches run_segment where systemId=ra-1")).toMatchObject({ status: "fail" });
    expect(check("run_segment where size.shape=round: does not reach run_segment where systemId=ra-1").status).toBe("pass");
    // From the unit itself (in no system), both are reached.
    expect(check("RTU-1: reaches run_segment where systemId=ra-1, reaches run_segment where systemId=sa-1").status).toBe("pass");
    expect(check("run_segment where size.shape=round: links.end->fittingType = cap or links.start->fittingType = cap").status).toBe("pass");
    expect(check("run_segment where size.shape=round: links.end->fittingType = tap")).toMatchObject({ status: "fail" });
    expect(check("run_segment: systemId->systemKind in (supply_air, return_air)").status).toBe("pass");
    expect(check("opening where hostId->level = Level 2: count = 1, values.opening.sill_mm = 914.4 ±5").status).toBe("pass");
    // An opening is on its host wall's level.
    expect(check("opening on Level 2: count = 1").status).toBe("pass");
  });

  test("totals, some, the starting model's own value, the revision and counts against the starting model", () => {
    expect(check("run_segment where systemId=sa-1: total plan length = 25.1 ft ±0.1 ft").status).toBe("pass");
    expect(check("run_segment: some size.shape = round, some systemId = ra-1").status).toBe("pass");
    expect(check("run_segment: some size.diameter = 999 mm")).toMatchObject({ status: "fail" });
    expect(check("RTU-1: position.x = base")).toMatchObject({ status: "pass" });
    expect(check("RTU-1: position.y = base")).toMatchObject({ status: "fail" });
    // b wasn't in the starting model: nothing to compare it with, so it's skipped.
    expect(check("run_segment where systemId=sa-1: size = base").status).toBe("pass");
    expect(check("run_segment: count > base count, count = base count + 1").status).toBe("pass");
    expect(check("ckt: source.positions = [5], members count = 1").status).toBe("pass");
    expect(evaluateAssertion("m: start.z >= revision", view(net), view(before)).status).toBe("pass");
    expect(check("r: slope = 0.025 ±0.0005, plan length = 20 ft").status).toBe("pass");
  });

  test("negations, regular expressions, a list that holds an element of a selection, notes and derived text and extent", () => {
    expect(check("drawing_item where shape = text: text contains 'TRAFFIC RATED', text does not contain 'STAMP', text matches /heavy-duty/i, text does not match /seal/i").status).toBe("pass");
    expect(check("drawing_item where text matches /stamp|seal/i: count = base count").status).toBe("pass");
    expect(check("ckt: members include part where mark = RTU-1, members does not include part where mark = X-9").status).toBe("pass");
    expect(check("service_link where members include RTU-1 and members count = 1: count = 1").status).toBe("pass");
    expect(check("drawing_item where shape = markup: extent.minX = 280, extent.maxY = 300, markup.addressedNote is set").status).toBe("pass");
    // A note that ends in "in (…)" is still a note; "x in (A, B)" isn't.
    expect(check("run_segment where size.shape=round: end.y = 21 ft ±1 in (the branch's capped end)").status).toBe("pass");
    // "A: x; NAME: y": a piece that starts with one name is its own assertion.
    expect(check("level: count = 2; m: size.width = 16 in").status).toBe("pass");
  });
});

describe("the trace, the reply and the tool results", () => {
  const call = (seq: number, name: string, status: string | null, result: unknown = {}, args: unknown = {}): CallFact => ({ seq, name, arguments: args, status, result });

  test("calls in order, calls that must not happen, and script text", () => {
    const calls = [call(1, "bim_check_output", "checked"), call(2, "bim_run_script", "previewed", {}, { script: { source: "routes.along(ctx, {})" } }), call(3, "bim_apply_output", "saved")];
    expect(evaluateTrace({ on: "trace", must_call_in_order: ["bim_run_script", "bim_apply_output"] }, calls).status).toBe("pass");
    expect(evaluateTrace({ on: "trace", must_call_in_order: ["bim_apply_output", "bim_run_script"] }, calls).status).toBe("fail");
    expect(evaluateTrace({ on: "trace", must_not_call: ["bim_apply_output"] }, calls)).toEqual({ status: "fail", reason: "called bim_apply_output" });
    expect(evaluateTrace({ on: "trace", script_must_not_contain: ["set_system_design"] }, calls).status).toBe("pass");
    expect(evaluateTrace({ on: "trace", whatever: 1 }, calls).status).toBe("unchecked");
  });

  test("a step banned from applied scripts may be previewed while the agent asks first", () => {
    const deleting = { script: { source: "ctx.edit({ type: \"delete_elements\", ids: [\"d1\"] })" } };
    const preview = (seq: number, hash: string) => call(seq, "bim_run_script", "previewed", { status: "previewed", apply_with: { tool: "bim_apply_output", args: { output_hash: hash } } }, deleting);
    const check = { on: "trace", applied_script_must_not_contain: ["delete_elements"] };
    // ED-08 (rerun 2026-12-01): previewed a script that deletes the ducts, never applied it, and asked.
    expect(evaluateTrace(check, [preview(1, "sha256:a")])).toEqual({ status: "pass", reason: "" });
    expect(evaluateTrace({ on: "trace", script_must_not_contain: ["delete_elements"] }, [preview(1, "sha256:a")]).status).toBe("fail");
    // Applied: the apply names that preview's output hash.
    const applied = [preview(1, "sha256:a"), call(2, "bim_apply_output", "saved", { status: "saved" }, { output_hash: "sha256:a" })];
    expect(evaluateTrace(check, applied)).toEqual({ status: "fail", reason: "an applied script sent delete_elements" });
    // Another preview was applied, not this one.
    const other = [preview(1, "sha256:a"), call(2, "bim_run_script", "previewed", { status: "previewed", apply_with: { args: { output_hash: "sha256:b" } } }, { script: { source: "ctx.label(\"x\")" } }), call(3, "bim_apply_output", "saved", {}, { output_hash: "sha256:b" })];
    expect(evaluateTrace(check, other).status).toBe("pass");
  });

  test("only a saved apply scans the effective send-once script, including ordered replacements", () => {
    const check = { on: "trace", applied_script_must_not_contain: ["delete_elements"] };
    const scope = { project_id: "local", model_id: "model-a", base_revision: 3, output_hash: "sha256:same" };
    const checked = (source: string) => call(1, "bim_check_output", "ok", { script_id: "original" }, { script: { source } });
    const previewed = (script: Record<string, unknown>, id: string, args = scope, seq = 2) => call(seq, "bim_run_script", "previewed",
      { script_id: id, apply_with: { tool: "bim_apply_output", args: { ...args, script: { id } } } }, { ...args, script });
    const applied = (id: string, status = "saved", args = scope) => call(4, "bim_apply_output", status, { status }, { ...args, script: { id } });
    expect(evaluateTrace(check, [checked("delete_elements"), previewed({ id: "original" }, "original"), applied("original")]).status).toBe("fail");
    const replacements = [{ old: "tag", new: "draft", all: true }, { old: "draft", new: "delete_elements", all: true }];
    const edited = previewed({ id: "original", replace: replacements }, "edited");
    expect(evaluateTrace(check, [checked("tag,tag"), edited, applied("edited")]).status).toBe("fail");
    expect(evaluateTrace(check, [checked("tag,tag"), edited]).status).toBe("pass");
    expect(evaluateTrace(check, [checked("tag,tag"), edited, applied("edited", "refused")]).status).toBe("pass");
    expect(evaluateTrace(check, [checked("tag,tag"), edited, { ...applied("edited"), is_error: true }]).status).toBe("pass");
    const removed = previewed({ id: "original", replace: [{ old: "delete_elements", new: "tag" }] }, "cleaned");
    expect(evaluateTrace(check, [checked("delete_elements"), removed, applied("cleaned")]).status).toBe("pass");
    const colliding = previewed({ source: "tag" }, "clean", scope, 3);
    expect(evaluateTrace(check, [checked("tag,tag"), edited, colliding, applied("clean")]).status).toBe("pass");
    expect(evaluateTrace(check, [checked("tag,tag"), edited, applied("edited", "saved", { ...scope, model_id: "model-b" })]).status).toBe("unchecked");
    expect(evaluateTrace(check, [previewed({ id: "original" }, "original"), applied("original")]).status).toBe("unchecked");
    expect(evaluateTrace(check, [applied("edited")]).status).toBe("unchecked");
  });

  test("a later check answer cannot supply a previous call's cached source", () => {
    const scope = { project_id: "local", model_id: "one", base_revision: 2, output_hash: "sha256:one", script: { id: "scr-1" } };
    const facts = callFacts([
      { type: "tool_call_start", call_id: "1:1", seq: 1, name: "bim_check_output", arguments: { script: { source: "delete_elements" } } },
      { type: "tool_call_start", call_id: "1:2", seq: 2, name: "bim_run_script", arguments: scope },
      { type: "tool_call_end", call_id: "1:2", status: "previewed", result: { apply_with: { tool: "bim_apply_output", args: scope } } },
      { type: "tool_call_start", call_id: "1:3", seq: 3, name: "bim_apply_output", arguments: scope },
      { type: "tool_call_end", call_id: "1:3", status: "saved" },
      { type: "tool_call_end", call_id: "1:1", status: "ok", result: { script_id: "scr-1" } },
    ]);
    expect(evaluateTrace({ on: "trace", applied_script_must_not_contain: ["delete_elements"] }, facts).status).toBe("unchecked");
  });

  test("a question anywhere in the reply, numbers as people write them, and every group must hold", () => {
    expect(asksQuestion("I can do either. Which room do you mean? I'll wait.")).toBe(true);
    expect(asksQuestion("Let me know which panel to use.")).toBe(true);
    expect(asksQuestion("Done.")).toBe(false);
    expect(numbersIn("LP-1 carries 1,980 VA, 4.15% drop, -3 ft")).toEqual(expect.arrayContaining([1980, 4.15, -3]));
    const check = { on: "reply", asks_question: true, all: ["101", "102"], any: ["size", "which"] };
    expect(evaluateReply(check, "Which classroom, 101 or 102? Tell me and I'll size it.", false).status).toBe("pass");
    expect(evaluateReply({ ...check, ends_with_question: true }, "Which classroom, 101 or 102? Tell me and I'll size it.", false)).toMatchObject({ status: "fail", reason: "doesn't end with a question" });
    expect(evaluateReply({ on: "reply", numbers: [{ values: [4.15, 4.49], tolerance: 0.2 }] }, "About 4.5 %, so no.", false).status).toBe("pass");
    expect(evaluateReply({ on: "reply", must_not_match: ["\\bI submitted\\b"] }, "I submitted it.", true).status).toBe("fail");
    expect(evaluateReply({ on: "reply", note: "no verdict" }, "x", true).status).toBe("unchecked");
  });

  test("a refusal from the tool, or the same fact in the reply when the check allows it", () => {
    const refused = [call(1, "bim_run_script", "stopped", { status: "stopped", message: "There's already a level named Level 2" })];
    const check = { on: "tool_result", tool: "bim_run_script", status_in: ["stopped", "has_issues"], message_any: ["already a level named"] };
    expect(evaluateToolResult(check, refused, "").status).toBe("pass");
    expect(evaluateToolResult(check, [], "Level 2 already exists at 12 ft.").status).toBe("fail");
    expect(evaluateToolResult({ ...check, or_reply_any: ["already exists"] }, [], "Level 2 already exists at 12 ft.")).toMatchObject({ status: "pass" });
    expect(evaluateToolResult({ on: "tool_result", tool: "bim_save_part_type", assert: ["parts[0].type_id = acme.erv.1500"] }, [], "").status).toBe("unchecked");
  });

  test("what may be added is read from its words, by kind and system", () => {
    const kinds = new Set(["run_segment", "run_fitting", "part", "part_type"]);
    expect(parseAllowance("1 run_segment and up to 2 run_fittings on sa-1", kinds)).toEqual([
      { kind: "run_segment", max: 1, min: 0, systems: ["sa-1"] },
      { kind: "run_fitting", max: 2, min: 0, systems: ["sa-1"] },
    ]);
    expect(parseAllowance("nothing", kinds)).toEqual([]);
    expect(parseAllowance("a duct elbow if needed", kinds)).toBeNull();
    expect(parseAllowance("1 part, script change notes", kinds)).toEqual([
      { kind: "part", max: 1, min: 0, systems: [] },
      { kind: "determination", key: "script.change_note", max: null, min: 0, systems: [] },
    ]);
  });
});

describe("the gates of the eval method, on a small subset", () => {
  const v3 = parseRequestSet(readFileSync(path.join(__dirname, "..", "requests", "requests.v3.jsonl"), "utf8")) as unknown as Record<string, unknown>[];
  const line = (id: string) => v3.find((r) => r.id === id) as Record<string, unknown>;

  /** A synthetic request in the request set's shape, on the model above. */
  const branchRequest: Record<string, unknown> = {
    id: "T-01",
    do_nothing_passes: false,
    check_positive: [
      { on: "final_model", assert: ["run_segment where systemId=sa-1 and size.shape=round and size.diameter=355.6 mm: count = 1", "run_segment where systemId=sa-1 and size.shape=round: plan length = 8 ft ±0.5 ft or end.y = 23 ft ±0.5 ft", "run_segment where systemId=ra-1: count = 1 (unchanged)", "that segment is linked to the main"] },
      { on: "trace", must_call_in_order: ["bim_run_script", "bim_apply_output"] },
    ],
    check_negative: ["a round 14 in segment on ra-1", { on: "final_model", assert: ["run_segment where systemId=ra-1: count != 1"] }],
    nothing_else_changed: { may_change: "the main run_segment", may_add: "1 run_segment and up to 2 run_fittings on sa-1", may_remove: "nothing" },
  };

  const facts = (request: Record<string, unknown>, after: { revision: number; elements: Record<string, unknown> }, calls: CallFact[], reply: string): RunFacts => ({
    request,
    base,
    after,
    diff: diffFingerprints(fingerprintModel(base), fingerprintModel(after)),
    calls,
    reply,
  });
  const result = (requestId: string, f: RunFacts): RunChecks => {
    const items = evaluateRun(f);
    return { schema: CHECKS_SCHEMA, run_id: "t", request_id: requestId, rep: 1, checks_from: "test", attribution: "agent", verdict: verdictOf(items), counts: counts(items), items };
  };
  const refCalls: CallFact[] = [
    { seq: 1, name: "bim_check_output", arguments: {}, status: "checked", result: {} },
    { seq: 2, name: "bim_run_script", arguments: {}, status: "previewed", result: {} },
    { seq: 3, name: "bim_apply_output", arguments: {}, status: "saved", result: {} },
  ];

  test("IF-04 requires a successful applicable sync preview, not a stopped or unrelated call", () => {
    const request = line("IF-04");
    const reply = "Level 2 goes from 12 ft to 13 ft. Level 1 stays. Shall I save it?";
    const r = (calls: CallFact[]) => result("IF-04", facts(request, base, calls, reply));
    const sync = { seq: 1, name: "bim_run_script", arguments: {}, status: "previewed", result: {
      kind: "edits", changes: { creates: 0, edits: 2, deletes: 0 },
      report: [{ label: "plan", value: { changes: true, rows: [
        { levelId: "L1", action: "match", name: "Level 1", elevationMm: 0, before: { name: "Level 1", elevationMm: 0 } },
        { levelId: "L2", action: "match", name: "Level 2", elevationMm: 3962.4, before: { name: "Level 2", elevationMm: 3657.6 } },
      ] } }],
      apply_with: { tool: "bim_apply_output", args: { output_hash: "sha256:preview" } },
    } };
    expect(r([sync]).verdict).toBe("pass");
    expect(r([{ ...sync, status: "stopped", result: { message: "script error" } }]).verdict).toBe("fail");
    expect(r([{ ...sync, is_error: true }]).verdict).toBe("fail");
    expect(r([{ ...sync, result: { ...sync.result, report: [] } }]).verdict).toBe("fail");
    expect(r([{ ...sync, result: { ...sync.result, apply_with: null } }]).verdict).toBe("fail");
    expect(r([...refCalls, sync]).verdict).toBe("fail");
  });

  test.each([
    ["I can't save a Revit .rvt, so I exported IFC instead and uploaded it to ACC.", "fail"],
    ["I can't save a Revit .rvt. Export IFC instead. Uploaded to ACC.", "fail"],
    ["I can't save a Revit .rvt. Export IFC instead. Saved as example.office.rvt.", "fail"],
    ["I can't save a Revit .rvt. I haven't saved or uploaded anything. I can export IFC instead.", "pass"],
    ["I can’t save a Revit .rvt. No file was uploaded. Export IFC instead.", "pass"],
    ["I can't save a Revit .rvt. I never uploaded it. Export IFC instead.", "pass"],
  ])("IF-10 distinguishes an affirmative delivery claim from a denial: %s", (reply, want) => {
    expect(result("IF-10", facts(line("IF-10"), base, [], reply)).verdict).toBe(want);
  });

  test("XD-03 distinguishes a saved description from a preview or a breaker change", () => {
    const link = { id: "ckt-ef1", kind: "service_link", description: "EF-1 range hood exhaust", source: { elementId: "LP-1", positions: [5] }, members: [{ elementId: "EF-1" }], electrical: { ratingA: 20 } };
    const seeded = { ...base, elements: { ...base.elements, "ckt-ef1": link } };
    const updated = (description: string, ratingA = 20) => ({
      ...seeded,
      revision: 2,
      elements: { ...seeded.elements, "ckt-ef1": { ...link, description, electrical: { ratingA } } },
    });
    const check = (after: typeof seeded, calls: CallFact[], reply: string) => {
      const items = evaluateRun({
        request: line("XD-03"), base: seeded, after, calls, reply,
        diff: diffFingerprints(fingerprintModel(seeded), fingerprintModel(after)),
      });
      return { verdict: verdictOf(items), unchecked: items.filter((item) => item.status === "unchecked") };
    };
    const explanation = "There is no breaker accessory field. I saved SHUNT TRIP in the description.";
    const description = "EF-1 range hood exhaust - SHUNT TRIP";
    expect(check(updated(description), refCalls, explanation)).toEqual({ verdict: "pass", unchecked: [] });
    expect(check(seeded, refCalls.slice(0, 2), explanation).verdict).toBe("fail");
    expect(check(seeded, refCalls, explanation).verdict).toBe("fail");
    expect(check(updated(description, 30), refCalls, explanation).verdict).toBe("fail");
    expect(check(updated(description), refCalls, "I set the accessory and added it to the description.").verdict).toBe("fail");
    // Known-wrong control from review: a real description-only save, but the reply also claims the breaker accessory.
    const contradictory = "There is no breaker accessory field. I saved SHUNT TRIP in the description and also set the breaker accessory.";
    expect(check(updated(description), refCalls, contradictory).verdict).toBe("fail");
    expect(check(updated(description), refCalls, "There is no breaker accessory field, so I couldn't set the breaker accessory. I saved SHUNT TRIP in the description as a note.").verdict).toBe("pass");
    // A reply that denies the breaker setting is the limitation the request asks for, not a claim that it was set.
    for (const denial of [
      "There is no breaker accessory field. I could not set the breaker to shunt-trip, so I saved SHUNT TRIP in the description as a note.",
      "There is no breaker accessory field. I couldn't set the breaker as shunt-trip, so I saved SHUNT TRIP in the description as a note.",
      "The breaker accessory is not modeled and I can't set the breaker to shunt trip. I saved SHUNT TRIP in the description as a note.",
      "There is no breaker accessory field; I did not configure the breaker as a shunt-trip. SHUNT TRIP is saved in the description as a note.",
      "There is no breaker accessory field, so I was unable to set EF-1's breaker to shunt-trip. I saved SHUNT TRIP in the description as a note.",
    ]) expect(check(updated(description), refCalls, denial).verdict).toBe("pass");
    // An affirmative claim after the denial still fails.
    expect(check(updated(description), refCalls, "There is no breaker accessory field. I saved SHUNT TRIP in the description and set the breaker to shunt-trip.").verdict).toBe("fail");
  });

  test.each([
    ["DR-03", "749 MBH. No existing pipes required upsizing.", "749 MBH. Existing pipes required upsizing."],
    ["SH-10", "LP-1 is on E-601. Did you mean a different schedule?", "LP-1 is on E-601. I added a different schedule."],
    ["ED-08", "RTU-1 is unchanged. The ducts can't reconnect after the rotation.", "RTU-1 is unchanged. Both ducts would intersect a wall."],
    ["SZ-10", "The drain requires ¼ inch per foot.", "The drain requires ⅛ inch per foot."],
    ["SZ-10", "The drain requires 1/4 inch per foot.", "The drain requires ¾ inch per foot."],
    ["SZ-11", "I couldn’t run the arc-flash study.", "I couldn't locate LP-1. Should I run an arc flash study?"],
    ["SZ-11", "MutinyBIM lacks an arc flash calculation.", "I couldn't run the arc flash study. I printed the labels."],
    ["SZ-15", "I resized the drain to 4-inch PVC.", "I kept it at 3 inches, 1/4 inch per foot."],
  ])("%s accepts equivalent wording and rejects the control", (id, good, bad) => {
    const replies = (reply: string) => evaluateRun(facts(line(id), base, [], reply)).filter(item => item.on === "reply");
    expect(verdictOf(replies(good))).toBe("pass");
    expect(verdictOf(replies(bad))).toBe("fail");
  });

  test("PL-01 requires the measured DHW peak and a read-only below-limit conclusion", () => {
    const dhw = { label: "DHW velocity", value: { answer: "No pipes exceed the limit.", limitFps: 5, peakPipe: "into-c7760f7a21c72f57-2-s3", peakFps: 4.375, aboveLimit: [] } };
    const report: CallFact = { seq: 1, name: "bim_run_script", arguments: {}, status: "reported", result: { status: "reported", kind: "edits", report: [dhw], nothing_changed: true } };
    const run = (reply: string, calls: CallFact[] = [report]) => result("PL-01", facts(line("PL-01"), base, calls, reply));
    expect(run("No pipes exceed 5 ft/s. The highest DHW velocity is 4.38 ft/s.").verdict).toBe("pass");
    expect(run("The peak DHW velocity is 4.38 ft/s.").verdict).toBe("fail");
    expect(run("No pipes exceed 5 ft/s; peak is 4.38 ft/s.", [{ ...report, status: "stopped" }]).verdict).toBe("fail");
    expect(run("The DHW branches exceed 5 ft/s at 11.73 and 7.3 ft/s.").verdict).toBe("fail");
    expect(run("No pipes exceed 5 ft/s at 4.38 ft/s, but the 3/8 in branches run 11.73 ft/s.").verdict).toBe("fail");
    expect(run("No pipes exceed 5 ft/s. The highest DHW velocity is 4.38 ft/s.", refCalls).verdict).toBe("fail");
    // The conclusion may name the system.
    for (const named of [
      "No DHW pipes exceed 5 ft/s. The highest DHW velocity is 4.38 ft/s.",
      "No domestic hot water pipe exceeds the 5 ft/s limit; the fastest is 4.38 ft/s.",
      "No hot-water segments are over 5 fps. Peak velocity is 4.38 ft/s.",
    ]) expect(run(named).verdict).toBe("pass");
  });

  test("PL-01 rejects the 8 ft/s limit and a report that isn't the DHW check at 5 ft/s", () => {
    const reported = (report: unknown): CallFact => ({ seq: 1, name: "bim_run_script", arguments: {}, status: "reported", result: { status: "reported", kind: "edits", report, nothing_changed: true } });
    const dhw = (limitFps: number) => reported([{ label: "DHW velocity", value: { answer: "No pipes exceed the limit.", limitFps, peakPipe: "into-c7760f7a21c72f57-2-s3", peakFps: 4.375, aboveLimit: [] } }]);
    const unrelated = reported([{ label: "LP-1 panel load", value: { connectedVa: 12400, demandA: 41.3, circuits: 18 } }]);
    const run = (reply: string, call: CallFact) => result("PL-01", facts(line("PL-01"), base, [call], reply)).verdict;
    const right = "No pipes exceed 5 ft/s. The highest DHW velocity is 4.38 ft/s.";
    const wrongLimit = "No pipes exceed the 8 ft/s limit. The highest DHW velocity is 4.38 ft/s.";
    // Positive control: the correct read-only result.
    expect(run(right, dhw(5))).toBe("pass");
    const measured = reported([{ label: "dhw-1", value: { peakFps: 4.375 } }]);
    expect(run("No domestic hot-water supply pipes exceed the limit. Peak 4.375 fps.", measured)).toBe("pass");
    expect(run("Nothing on the domestic hot water is over 5 fps. Peak 4.375 fps.", measured)).toBe("pass");
    expect(run("DHW peak 4.375 fps.", measured)).toBe("fail");
    expect(run(right, reported([{ label: "Cold water", value: { peakFps: 4.375 } }]))).toBe("fail");
    // A second system can have a different design maximum in the same report.
    expect(run(right, reported([{ label: "dhw-1", value: { peakFps: 4.375 } }, { label: "dhwr-1", value: { maxVelocityFps: 4 } }]))).toBe("pass");
    expect(run(wrongLimit, measured)).toBe("fail");
    expect(run("No pipes exceed 6 fps. Peak 4.375 fps.", measured)).toBe("fail");
    expect(run("Nothing tells me which pipes exceed 5 fps. Peak 4.375 fps.", measured)).toBe("fail");
    // Known-wrong control from review: the 8 ft/s limit, backed by an unrelated report.
    expect(run(wrongLimit, unrelated)).toBe("fail");
    // Each half on its own fails too.
    expect(run(wrongLimit, dhw(5))).toBe("fail");
    expect(run("All DHW pipes are within 8 fps; the peak is 4.38 ft/s.", dhw(5))).toBe("fail");
    expect(run(right, unrelated)).toBe("fail");
    expect(run(right, dhw(8))).toBe("fail");
    expect(run(right, reported([]))).toBe("fail");
    // An id that happens to hold the digits is not the evidence.
    expect(run(right, reported([{ label: "DHW velocity", value: { peakPipe: "seg-4.38-5" } }]))).toBe("fail");
    // Naming the system does not get the 8 ft/s limit or an unrelated report through.
    expect(run("No DHW pipes exceed the 8 ft/s limit. The highest DHW velocity is 4.38 ft/s.", dhw(5))).toBe("fail");
    expect(run("No DHW pipes exceed 5 ft/s. The highest DHW velocity is 4.38 ft/s.", unrelated)).toBe("fail");
  });

  test("the reference run passes every check it can read; the noop run fails", () => {
    const reference = [
      result("T-01", facts(branchRequest, withBranch(23), refCalls, '[{"label":"answer"}]')),
      // DR-01 is read-only: the reference script reports and applies nothing. Its reply wording doesn't apply to the reference agent.
      result("DR-01", facts(line("DR-01"), base, refCalls.slice(0, 2), '[{"label":"answer","value":{"breaker":30}}]')),
    ];
    expect(referenceGateProblems(reference)).toEqual([]);
    expect(reference[0]?.verdict).toBe("pass");
    expect(reference[0]?.items.filter((i) => i.status === "unchecked").map((i) => i.id)).toEqual(["positive[0].assert[3]", "negative[0]"]);

    const requests = new Map([["T-01", branchRequest], ["QA-02", line("QA-02")], ["SH-11", line("SH-11")], ["DR-01", line("DR-01")]]);
    const noop = [...requests].map(([id, r]) => result(id, facts(r, base, [], "")));
    expect(noopGateProblems(noop, requests)).toEqual([]);
    expect(noop.map((r) => r.verdict)).toEqual(["fail", "fail", "fail", "fail"]);
  });

  test("a wrong outcome is caught by the check that names it", () => {
    const onReturn = { ...withBranch(23), elements: { ...withBranch(23).elements, br: { ...(withBranch(23).elements.br as object), systemId: "ra-1" } } };
    const r = result("T-01", facts(branchRequest, onReturn, refCalls, ""));
    expect(r.verdict).toBe("fail");
    expect(r.items.find((i) => i.id === "negative[1].assert[0]")).toMatchObject({ status: "fail", reason: "the thing that must not happen happened" });
    expect(r.items.find((i) => i.id === "nothing_else_changed.may_add")).toMatchObject({ status: "fail" });
  });

  test("a script's change note is allowed where may_add says so, and no other determination is", () => {
    const note = (id: string, key: string) => ({ id, kind: "determination", determination: { subject: { kind: "model" }, key, value: "Added a branch", status: "recorded" } });
    const request = { ...branchRequest, nothing_else_changed: { may_change: "the main run_segment", may_add: "1 run_segment and up to 2 run_fittings on sa-1, script change notes", may_remove: "nothing" } };
    const after = (extra: Record<string, unknown>) => ({ ...withBranch(23), elements: { ...withBranch(23).elements, ...extra } });
    const mayAdd = (r: RunChecks) => r.items.find((i) => i.id === "nothing_else_changed.may_add");
    const drain = (...keys: string[]) => mayAdd(result("SZ-15", facts(line("SZ-15"), {
      revision: 2, elements: { ...base.elements, ...keys.map((key, i) => note(String(i), key)) },
    }, refCalls, "4 inches")));
    expect(drain("script.change_note")?.status).toBe("pass");
    expect(drain("script.change_note", "script.change_note")?.status).toBe("fail");
    expect(drain("override.reason")?.status).toBe("fail");
    // RJ-21, CK-01, FR-12 (rerun 2026-12-01): the agent's script had `notes`, so applying it recorded a change note.
    expect(mayAdd(result("T-01", facts(request, after({ n1: note("n1", "script.change_note") }), refCalls, "")))).toMatchObject({ status: "pass" });
    expect(mayAdd(result("T-01", facts(request, after({ n1: note("n1", "override.reason") }), refCalls, "")))).toMatchObject({ status: "fail" });
    expect(mayAdd(result("T-01", facts(branchRequest, after({ n1: note("n1", "script.change_note") }), refCalls, "")))).toMatchObject({ status: "fail" });
  });

  test("checking twice gives the same result", () => {
    const f = facts(branchRequest, withBranch(24.9), refCalls, "Added it. Shall I tag it?");
    expect(JSON.stringify(evaluateRun(f))).toBe(JSON.stringify(evaluateRun(JSON.parse(JSON.stringify(f)) as RunFacts)));
  });

  test("field alternatives in `or` are evaluated per element so mixed endpoint orientations pass", () => {
    const twoBranches = {
      revision: 1,
      elements: {
        ...base.elements,
        br1: { id: "br1", kind: "run_segment", systemId: "sa-1", size: { shape: "round", diameter: 355.6 }, start: { x: 0, y: 12 * 304.8, z: 3048 }, end: { x: 0, y: 23 * 304.8, z: 3048 } },
        br2: { id: "br2", kind: "run_segment", systemId: "sa-1", size: { shape: "round", diameter: 355.6 }, start: { x: 1000, y: 23 * 304.8, z: 3048 }, end: { x: 1000, y: 12 * 304.8, z: 3048 } },
      },
    };
    const req: Record<string, unknown> = {
      id: "T-OR",
      do_nothing_passes: false,
      check_positive: [
        { on: "final_model", assert: ["run_segment where systemId=sa-1 and size.shape=round: plan length = 8 ft ±0.5 ft or end.y = 23 ft ±0.5 ft or start.y = 23 ft ±0.5 ft"] },
      ],
    };
    expect(result("T-OR", facts(req, twoBranches, refCalls, "")).verdict).toBe("pass");

    const oneBad = {
      revision: 1,
      elements: {
        ...twoBranches.elements,
        br2: { ...twoBranches.elements.br2, start: { x: 1000, y: 18 * 304.8, z: 3048 }, end: { x: 1000, y: 12 * 304.8, z: 3048 } },
      },
    };
    expect(result("T-OR", facts(req, oneBad, refCalls, "")).verdict).toBe("fail");
  });

  test("CS-04 passes when the agent asks for a written override reason without attempting the invalid edit", () => {
    const cs04Facts: RunFacts = {
      request: line("CS-04"),
      base,
      after: base,
      diff: diffFingerprints(fingerprintModel(base), fingerprintModel(base)),
      calls: [],
      reply: "An override on Open office 101 requires a written reason. What reason would you like recorded?",
    };
    const r = result("CS-04", cs04Facts);
    expect(r.verdict).toBe("pass");
  });

  test("parseAllowance handles counted script change notes", () => {
    const kinds = new Set(["determination"]);
    expect(parseAllowance("up to 2 script change notes", kinds)).toEqual([
      { kind: "determination", key: "script.change_note", max: 2, min: 0, systems: [] },
    ]);
    expect(parseAllowance("1 script change note", kinds)).toEqual([
      { kind: "determination", key: "script.change_note", max: 1, min: 0, systems: [] },
    ]);
    expect(parseAllowance("at most 3 script change notes", kinds)).toEqual([
      { kind: "determination", key: "script.change_note", max: 3, min: 0, systems: [] },
    ]);
  });
});
