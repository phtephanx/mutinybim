/**
 * @jest-environment node
 *
 * A post standing on a beam (#1513). `struct.footing_unsupported` looked for
 * a footing or a column below and never for a beam, so it called such a post
 * an error with "no footing below it". `struct.column_on_beam` names the beam
 * in a warning instead: the gravity load path still does not carry the post's
 * load into that beam. Each rule id keeps one severity, so accepting the
 * warning can't hide the error.
 *
 * The frame, synthetic, mm (posts 105 x 105, beams 105 wide x 240 deep, tops
 * on Level 2 at 2,800):
 *
 *   P1..P4  ground posts at the corners of a 3,640 square, on footings F1..F4
 *   BS BE BN BW  beams along its sides, post centre to post centre
 *   U1..U4  upper posts over P1..P4: they stand on posts
 *   U5      upper post at (1,820, 0), the middle of BS: it stands on a beam
 *
 * Counted by hand: five upper posts, four on posts, one on a beam.
 */
import { asElementId, asRevision, DEFAULT_SETTINGS, type Beam, type BimElement, type Column, type Component, type ElementTypeElement, type Level, type ModelState, type Vec2 } from "@permitzip/bim-kernel/types";
import { installFirstPartyAddOns } from "../src";
import { DEFAULT_LINT_CONFIG, lintEdit, LintEngine, type Finding } from "@permitzip/bim-lint";
import { COLUMN_ON_BEAM_RULE, COLUMN_ON_BEAM_RULE_ID, columnBearings, FOOTING_UNSUPPORTED_RULE, FOOTING_UNSUPPORTED_RULE_ID, frameOf, structuralLoadPath } from "@permitzip/bim-pack-structural";

installFirstPartyAddOns();

const L1 = asElementId("l1");
const L2 = asElementId("l2");
const BAY = 3640;
const L2_Z = 2800;
const POST = 105;
const DEPTH = 240;

const base = (id: string) => ({ id: asElementId(id), version: 1, authoredRev: {} });
const level = (id: string, name: string, elevationMm: number): Level => ({ ...base(id), kind: "level", name, elevationMm });

interface PostSpec {
  readonly offsetMm?: number;
  readonly height?: number;
  readonly size?: number;
  readonly levelId?: string;
  readonly rotationDeg?: number;
}
function post(id: string, x: number, y: number, spec: PostSpec = {}): Column {
  const size = spec.size ?? POST;
  return {
    ...base(id), kind: "column", material: "timber", position: { x, y }, size: { x: size, y: size }, height: spec.height ?? 2600, values: { mark: id },
    placement: { kind: "point", levelId: asElementId(spec.levelId ?? L2), position: { x, y }, offsetMm: spec.offsetMm ?? 0, rotationDeg: spec.rotationDeg ?? 0 },
  };
}

interface BeamSpec {
  /** Each end's reference height above Level 2 (its top, unless `vertical` says otherwise). */
  readonly startOffsetMm?: number;
  readonly endOffsetMm?: number;
  readonly vertical?: "top" | "center" | "bottom";
  readonly typeId?: string;
}
function beam(id: string, start: Vec2, end: Vec2, spec: BeamSpec = {}): Beam {
  return {
    ...base(id), kind: "beam", sectionName: "", start, end, values: { mark: id },
    ...(spec.typeId ? { typeId: asElementId(spec.typeId) } : { widthMm: POST, depthMm: DEPTH }),
    placement: { kind: "line", levelId: L2, start, end, startOffsetMm: spec.startOffsetMm ?? 0, endOffsetMm: spec.endOffsetMm ?? spec.startOffsetMm ?? 0, lateral: "center", vertical: spec.vertical ?? "top" },
  };
}

const footing = (id: string, x: number, y: number): Component => ({
  ...base(id), kind: "component", category: "footing", typeName: "Pad", position: { x, y }, size: { x: 600, y: 600 }, rotationDeg: 0, classId: "struct.footing_pad", values: { mark: id },
  placement: { kind: "point", levelId: L1, position: { x, y }, offsetMm: 0, rotationDeg: 0 },
});

const CORNERS: readonly Vec2[] = [{ x: 0, y: 0 }, { x: BAY, y: 0 }, { x: BAY, y: BAY }, { x: 0, y: BAY }];
const SIDES = ["BS", "BE", "BN", "BW"] as const;

function timberFrame(): ModelState {
  const elements: BimElement[] = [level(L1, "Level 1", 0), level(L2, "Level 2", L2_Z)];
  CORNERS.forEach((c, i) => {
    elements.push(footing(`F${i + 1}`, c.x, c.y), post(`P${i + 1}`, c.x, c.y, { levelId: L1, height: L2_Z - DEPTH }), post(`U${i + 1}`, c.x, c.y));
    elements.push(beam(SIDES[i]!, c, CORNERS[(i + 1) % 4]!));
  });
  elements.push(post("U5", BAY / 2, 0));
  return { modelId: "timber-1513", revision: asRevision(1), elements: Object.fromEntries(elements.map((e) => [e.id, e])), connections: [], settings: DEFAULT_SETTINGS };
}

/** The model with these elements put in (or replaced) and those removed, one revision on. */
function edited(model: ModelState, put: readonly BimElement[], remove: readonly string[] = []): ModelState {
  const elements = { ...model.elements, ...Object.fromEntries(put.map((e) => [e.id, e])) };
  for (const id of remove) delete elements[id];
  return { ...model, revision: asRevision(model.revision + 1), elements };
}

const OPTIONS = { config: DEFAULT_LINT_CONFIG, onlyRules: [FOOTING_UNSUPPORTED_RULE_ID, COLUMN_ON_BEAM_RULE_ID] };
const said = (fs: readonly Finding[]) => fs.map((f) => ({ rule: f.rule, severity: f.severity, ids: [...f.elementIds], message: f.message }));

function check(model: ModelState, ids?: readonly string[]): Finding[] {
  const engine = new LintEngine();
  engine.build(model);
  return engine.check({ ...OPTIONS, ...(ids ? { ids } : {}) });
}

const standsOn = (beams: readonly string[], names = beams.join(" and "), column = "U5") => ({
  rule: COLUMN_ON_BEAM_RULE_ID,
  severity: "warning",
  ids: [...beams, column].sort(),
  message: `${column} stands on ${names}, but the load path does not yet carry its load into ${beams.length > 1 ? "them" : "that beam"}`,
});
const noSupport = (column = "U5") => ({ rule: FOOTING_UNSUPPORTED_RULE_ID, severity: "error", ids: [column], message: `${column} has no footing below it, so its load reaches no foundation` });

describe("struct.column_on_beam names the beam a post stands on", () => {
  it("five upper posts: four on posts say nothing, one on a beam is one warning naming it", () => {
    expect(said(check(timberFrame()))).toEqual([standsOn(["BS"])]);
  });

  it("keeps the error for a post with nothing below, beside the beam or above it", () => {
    const model = timberFrame();
    for (const p of [
      post("U5", BAY / 2, 500), // 500 mm off the beam's line
      post("U5", BAY / 2, 0, { offsetMm: 300 }), // 300 mm above the beam's top, inside the load path's 600 mm column tolerance
      post("U5", BAY / 2, 0, { offsetMm: -DEPTH }), // its base at the beam's underside: the beam meets its side
    ]) expect(said(check(edited(model, [p])))).toEqual([noSupport()]);
  });

  it("reads the plan slack the load path uses, never past the post's own edge", () => {
    const model = timberFrame();
    const half = POST / 2;
    expect(said(check(edited(model, [post("U5", BAY / 2, half + 49)])))).toEqual([standsOn(["BS"])]);
    expect(said(check(edited(model, [post("U5", BAY / 2, half + 51)])))).toEqual([noSupport()]);
    // A 60 mm post 40 mm past the beam's edge touches no part of it.
    expect(said(check(edited(model, [post("U5", BAY / 2, half + 40, { size: 60 })])))).toEqual([noSupport()]);
    expect(said(check(edited(model, [post("U5", BAY / 2, half + 20, { size: 60 })])))).toEqual([standsOn(["BS"])]);
  });

  it("reads the base against the beam's top: a pad's gap above it, the clash tolerance below it", () => {
    const model = timberFrame();
    const at = (offsetMm: number) => said(check(edited(model, [post("U5", BAY / 2, 0, { offsetMm })])));
    expect(at(25)).toEqual([standsOn(["BS"])]);
    expect(at(27)).toEqual([noSupport()]);
    expect(at(-12)).toEqual([standsOn(["BS"])]);
    expect(at(-14)).toEqual([noSupport()]);
  });

  it("reads the beam's real top when it is placed by its centre or its underside", () => {
    const model = timberFrame();
    const [a, b] = [CORNERS[0]!, CORNERS[1]!];
    for (const bs of [beam("BS", a, b, { vertical: "center", startOffsetMm: -DEPTH / 2 }), beam("BS", a, b, { vertical: "bottom", startOffsetMm: -DEPTH })])
      expect(said(check(edited(model, [bs])))).toEqual([standsOn(["BS"])]);
    expect(said(check(edited(model, [beam("BS", a, b, { vertical: "bottom" })])))).toEqual([noSupport()]);
  });

  it("a sloped beam carries the post at the height it has under the post", () => {
    const model = timberFrame();
    // BS rises 910 mm over its 3,640 mm: 1 in 4, so 455 mm up at mid-span.
    const sloped = beam("BS", CORNERS[0]!, CORNERS[1]!, { startOffsetMm: 0, endOffsetMm: BAY / 4 });
    const at = (offsetMm: number) => said(check(edited(model, [sloped, post("U5", BAY / 2, 0, { offsetMm })])));
    expect(at(455)).toEqual([standsOn(["BS"])]);
    // Cut to the high or the low side of a 105 mm post: 13 mm either way.
    expect(at(455 + 13)).toEqual([standsOn(["BS"])]);
    expect(at(455 - 13)).toEqual([standsOn(["BS"])]);
    expect(at(0)).toEqual([noSupport()]);
    expect(at(910)).toEqual([noSupport()]);
  });

  it("a post at a beam's end stands on it; one past the end does not", () => {
    const model = timberFrame();
    const cantilever = beam("BC", { x: BAY / 2, y: BAY }, { x: BAY / 2, y: -900 }, {});
    const free = edited(model, [cantilever], ["U5"]);
    const at = (y: number) => said(check(edited(free, [post("U5", BAY / 2, y)])));
    expect(at(-900)).toEqual([standsOn(["BC"])]);
    expect(at(-949)).toEqual([standsOn(["BC"])]);
    expect(at(-951)).toEqual([noSupport()]);
  });

  it("a turned post off a beam's corner touches no part of it, though it is within the slack both ways", () => {
    const model = timberFrame();
    // BC ends at y = -900, 105 wide. The post's centre is 49 mm past its end and 49 mm past its side.
    // Turned 45 degrees, its face is 52.5 mm away along the diagonal; the beam's corner is 49 x sqrt(2) = 69.3 mm away.
    const free = edited(model, [beam("BC", { x: BAY / 2, y: BAY }, { x: BAY / 2, y: -900 }, {})], ["U5"]);
    const at = (off: number, rotationDeg: number) => said(check(edited(free, [post("U5", BAY / 2 + POST / 2 + off, -900 - off, { rotationDeg })])));
    expect(at(49, 0)).toEqual([standsOn(["BC"])]);
    expect(at(49, 90)).toEqual([standsOn(["BC"])]);
    expect(at(49, 45)).toEqual([noSupport()]);
    // 52.5 / sqrt(2) = 37.1 mm each way is where the turned post's face reaches the corner.
    expect(at(38, 45)).toEqual([noSupport()]);
    expect(at(36, 45)).toEqual([standsOn(["BC"])]);
  });

  it("measures the gap at a sloped beam's actual end, not an extension through the post centre", () => {
    // The beam drops 1 in 4 to the west. Only the last 3.5 mm lie under the post, all at or below the end.
    const end = { x: 10_000, y: 0 };
    const west = beam("BC", end, { x: end.x - 3000, y: 0 }, { endOffsetMm: -750 });
    const model = edited(timberFrame(), [west]);
    const at = (offsetMm: number) => said(check(edited(model, [post("U5", end.x + 49, 101.5, { offsetMm })])));
    expect(at(25)).toEqual([standsOn(["BC"])]);
    expect(at(26)).toEqual([noSupport()]);
    expect(at(50)).toEqual([noSupport()]);
  });

  it("does not extend an inverted tee's top over its lower ledges", () => {
    // IT42/24 has a 24 in. web and a 36 in. bottom flange. At y=400 the post clears the web by 42.7 mm.
    const girder: Beam = {
      ...beam("IT", { x: 10_000, y: 0 }, { x: 13_000, y: 0 }),
      classId: "struct.beam_precast", sectionName: "IT42/24", widthMm: 914.4, depthMm: 1066.8,
      values: { "struct.section": "IT42/24", mark: "IT" },
    };
    const model = edited(timberFrame(), [girder]);
    const at = (y: number, size = POST) => said(check(edited(model, [post("U5", 11_500, y, { size })])));
    expect(at(300)).toEqual([standsOn(["IT"])]);
    expect(at(400)).toEqual([noSupport()]);
    // A wider post overlaps the web in both cases, but its centre must stay within 50 mm of the web.
    expect(at(354, 190)).toEqual([standsOn(["IT"])]);
    expect(at(356, 190)).toEqual([noSupport()]);
  });

  it("finds the same contact for a frame turned in plan", () => {
    const model = timberFrame();
    const u = { x: Math.SQRT1_2, y: Math.SQRT1_2 };
    const end = { x: 20_000, y: 20_000 };
    const skew = beam("BK", { x: end.x - 3000 * u.x, y: end.y - 3000 * u.y }, end);
    // Past the end by `off` along the beam, and past its side by `off` across it.
    const at = (off: number, rotationDeg: number) => said(check(edited(model, [skew, post("U5", end.x + off * u.x - (POST / 2 + off) * u.y, end.y + off * u.y + (POST / 2 + off) * u.x, { rotationDeg })])));
    expect(at(49, 45)).toEqual([standsOn(["BK"])]);
    expect(at(49, 0)).toEqual([noSupport()]);
  });

  it("names both beams where they cross under the post, and only the top one where one passes under the other", () => {
    const model = timberFrame();
    const across = (offset: number) => beam("BX", { x: BAY / 2, y: -900 }, { x: BAY / 2, y: BAY }, { startOffsetMm: offset });
    expect(said(check(edited(model, [across(0)])))).toEqual([standsOn(["BS", "BX"])]);
    expect(said(check(edited(model, [across(-DEPTH)])))).toEqual([standsOn(["BS"])]);
  });

  it("a beam demolished before the post is built carries nothing", () => {
    const model = timberFrame();
    const bs: Beam = { ...(model.elements["BS"] as Beam), phaseCreated: "phase-existing" };
    expect(said(check(edited(model, [bs])))).toEqual([standsOn(["BS"])]);
    // U5 is built in New construction, the phase that takes BS down.
    expect(said(check(edited(model, [{ ...bs, phaseDemolished: "phase-new" }])))).toEqual([noSupport()]);
  });

  it("each rule run alone gives its own finding and its declared severity, never the other's", () => {
    const model = timberFrame();
    const floating = edited(model, [post("U5", BAY / 2, 500)]);
    const alone = (m: ModelState, rule: string) => {
      const engine = new LintEngine();
      engine.build(m);
      return said(engine.check({ config: DEFAULT_LINT_CONFIG, onlyRules: [rule] }));
    };
    expect(alone(model, FOOTING_UNSUPPORTED_RULE_ID)).toEqual([]);
    expect(alone(model, COLUMN_ON_BEAM_RULE_ID)).toEqual([standsOn(["BS"])]);
    expect(alone(floating, FOOTING_UNSUPPORTED_RULE_ID)).toEqual([noSupport()]);
    expect(alone(floating, COLUMN_ON_BEAM_RULE_ID)).toEqual([]);
    expect([FOOTING_UNSUPPORTED_RULE.severity, COLUMN_ON_BEAM_RULE.severity]).toEqual(["error", "warning"]);
  });

  it("says nothing about the beam being enough", () => {
    const [f] = check(timberFrame());
    expect(`${f?.message} ${f?.fix?.hint} ${COLUMN_ON_BEAM_RULE.title}`).not.toMatch(/adequate|supported|safe|sufficient/i);
    expect(f?.message.length).toBeLessThanOrEqual(160);
  });

  it("keeps the whole message under 160 characters when the names are long", () => {
    const model = timberFrame();
    const long = (el: BimElement) => ({ ...el, values: { mark: `${el.id}-${"very long mark ".repeat(8)}` } }) as BimElement;
    const [f] = check(edited(model, [long(model.elements["BS"]!), long(model.elements["U5"]!)]));
    expect(f?.severity).toBe("warning");
    expect(f?.message.length).toBeLessThanOrEqual(160);
  });
});

describe("both rules follow the beam, not only the post", () => {
  const TYPE = "beam-type";
  const type = (widthMm: number, depthMm: number): ElementTypeElement => ({ ...base(TYPE), kind: "element_type", name: "Timber beam", size: { widthMm, depthMm }, forKinds: ["beam"] });
  const before = timberFrame();
  const bs = before.elements["BS"] as Beam;
  const aside: readonly [Vec2, Vec2] = [{ x: 0, y: 1500 }, { x: BAY, y: 1500 }];
  // The same beam placed by its underside: a deeper section raises its top.
  const onUnderside = (depthMm: number): Beam => ({ ...beam("BS", bs.start, bs.end, { vertical: "bottom", startOffsetMm: -DEPTH }), depthMm });
  const typed = edited(before, [type(POST, DEPTH), beam("BS", bs.start, bs.end, { vertical: "bottom", startOffsetMm: -DEPTH, typeId: TYPE })]);
  // U5 hangs from Level 1 and BS from Level 2. The corner posts are out: they would fill the edit's 2 KB block.
  const raised = edited(before, [{ ...(before.elements[L2] as Level), elevationMm: L2_Z + 400 }, post("U5", BAY / 2, 0, { levelId: L1, offsetMm: L2_Z })], ["U1", "U2", "U3", "U4"]);

  const cases: readonly { readonly name: string; readonly before: ModelState; readonly after: ModelState; readonly changed: readonly string[] }[] = [
    { name: "moved 1.5 m aside", before, after: edited(before, [beam("BS", ...aside)]), changed: ["BS"] },
    { name: "moved 30 m away", before, after: edited(before, [beam("BS", { x: 0, y: -30_000 }, { x: BAY, y: -30_000 })]), changed: ["BS"] },
    { name: "deleted", before, after: edited(before, [], ["BS"]), changed: ["BS"] },
    { name: "lowered 300 mm", before, after: edited(before, [beam("BS", bs.start, bs.end, { startOffsetMm: -300 })]), changed: ["BS"] },
    { name: "made shallower from its underside", before: edited(before, [onUnderside(DEPTH)]), after: edited(before, [onUnderside(120)]), changed: ["BS"] },
    { name: "made shallower through its type", before: typed, after: edited(typed, [type(POST, 120)]), changed: [TYPE] },
    { name: "carried up with its level", before: edited(raised, [before.elements[L2]!]), after: raised, changed: [L2] },
  ];

  it.each(cases)("a beam $name: the saved edit's check swaps the warning for the error, and back", ({ before: was, after: now, changed }) => {
    const ids = (fs: readonly Finding[]) => fs.filter((f) => f.elementIds.includes("U5" as never)).map((f) => f.id);
    const engine = new LintEngine();
    const warned = ids(check(was));
    expect(said(check(was))).toContainEqual(standsOn(["BS"]));
    engine.build(was);
    const options = OPTIONS;
    const lost = lintEdit(engine, { budgetMs: 5_000, before: was, after: now, changedIds: changed, options });
    expect(lost.new).toContainEqual(expect.objectContaining({ rule: FOOTING_UNSUPPORTED_RULE_ID, sev: "error", ids: ["U5"] }));
    expect(lost.resolved).toEqual(expect.arrayContaining(warned));
    // What the engine holds after the edit is what a fresh engine finds.
    expect(said(engine.check(options))).toEqual(said(check(now)));
    const back = { ...was, revision: asRevision(now.revision + 1) };
    const found = lintEdit(engine, { budgetMs: 5_000, before: now, after: back, changedIds: changed, options });
    expect(found.new).toContainEqual(expect.objectContaining({ rule: COLUMN_ON_BEAM_RULE_ID, sev: "warning", ids: ["BS", "U5"] }));
    expect(said(engine.check(options))).toEqual(said(check(was)));
  });

  it("a check that only names a deleted beam still finds the post it carried", () => {
    expect(said(check(edited(before, [], ["BS"]), ["BS"]))).toEqual([noSupport()]);
  });
});

describe("a script that brought only part of the model", () => {
  it("is asked for the kinds the answer needs, not told a post has no support", () => {
    const scope = (...kinds: string[]) => ({ holdsAll: (kind: string) => kinds.includes(kind) });
    for (const rule of [FOOTING_UNSUPPORTED_RULE, COLUMN_ON_BEAM_RULE]) {
      const issue = (...kinds: string[]) => rule.partialModelReadIssue?.(timberFrame(), scope(...kinds));
      expect(issue("column", "component", "level")).toBe(`To run ${rule.id}, include beam in reads.kinds or set reads.all to true.`);
      expect(issue("column", "component", "level", "beam")).toBeNull();
    }
  });
});

describe("the load path's answers do not move", () => {
  it("a post on a beam still bears on nothing there, and the beam's reactions leave it out", () => {
    const model = timberFrame();
    expect(columnBearings(frameOf(model)).get("U5")).toBeNull();
    const withPost = structuralLoadPath(model);
    const without = structuralLoadPath(edited(model, [], ["U5"]));
    expect(withPost.columns.find((c) => c.id === "U5")?.bearsOn).toBeNull();
    expect(withPost.beams).toEqual(without.beams);
    expect(withPost.footings).toEqual(without.footings);
    expect(withPost.columns.filter((c) => c.id !== "U5")).toEqual(without.columns);
  });
});
