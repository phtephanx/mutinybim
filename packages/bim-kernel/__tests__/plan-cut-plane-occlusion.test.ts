/**
 * @jest-environment node
 *
 * A plan cuts the building at its cut plane and looks one way from it: down
 * for a floor plan, up for a ceiling plan. A body of the building itself (a
 * roof, a stair, any add-on kind whose solid has the building role) takes
 * part in hidden-line removal only with what it has on the seen side of that
 * plane. Wholly beyond the cut it hides nothing. Cut by the plane, it hides
 * with what is left of it and its section at the cut. Ductwork, piping and
 * equipment are never cut by a plan, so they keep hiding whole.
 *
 * Fails on the previous code: the plan's occlusion index took every body
 * whole, whatever the cut plane. A roof 17 ft up, over a floor plan cut at
 * 14 ft, was the highest body in the plan, so it hid the outline of every
 * duct, fitting and inline part under it, while the ducts' white interior
 * masks still painted over the walls. A floor deck below a ceiling plan's
 * cut hid the ductwork above it the same way.
 */
import {
  DEFAULT_SETTINGS,
  ELEMENT_KIND_POINT,
  HIDDEN_DASH,
  asElementId,
  buildViewScene,
  commandSchema,
  freezeElements,
  insertPartOnRun,
  paperToModel,
  planCommit,
  withUpgradePolicy,
  type BimElement,
  type ElementKindItem,
  type ModelState,
  type PartTypeDefinition,
  type Primitive,
  type Vec2,
} from "../src";
import { PACK_CONTRACT_VERSION, PackSet, activePackSet, contribute, definePack, withPackSet } from "../src/packs";
import { planProjector, projectSolidFaces, type Face } from "../src/drawing/projection";
import { elementSolid } from "../src/drawing/solids";

type Line = Extract<Primitive, { kind: "line" }>;
/** A printed line with its ends in model millimetres. */
type ModelLine = Line & { readonly ma: Vec2; readonly mb: Vec2 };

const FT = 304.8;
const IN = 25.4;
const DUCT_Z = 12 * FT;
const DUCT_W = 20 * IN;
const DUCT_H = 12 * IN;
const TRUNK_Y = 15 * FT;
const TRUNK_X0 = 5 * FT;
const TRUNK_X1 = 35 * FT;
const BRANCH_X = 28 * FT;
const BRANCH_Y0 = TRUNK_Y + DUCT_W / 2 + 6 * IN;
const BRANCH_Y1 = 24 * FT;
const BRANCH_D = 10 * IN;
const CROP = { min: { x: -2 * FT, y: -2 * FT }, max: { x: 42 * FT, y: 32 * FT } };
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

let seq = 0;
function run(model: ModelState, commands: readonly unknown[]): ModelState {
  let cur = model;
  for (const raw of commands) {
    const command = commandSchema.parse(raw);
    const res = withUpgradePolicy(
      () => true,
      () => planCommit(cur, [], { idempotencyKey: `cut-plane-${++seq}`, baseRevision: cur.revision, actor: { id: "tester", name: "Tester", kind: "human" }, command }, () => "2026-12-20T00:00:00.000Z"),
    );
    if (!res.ok) throw new Error(`${command.type}: ${res.error.code}: ${res.error.message}`);
    cur = res.model;
  }
  return cur;
}

const DAMPER: PartTypeDefinition = {
  familyName: "Inline Damper",
  typeName: "20x12",
  category: "duct_accessory",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [
    { id: "in", label: "Inlet", domain: "duct", systemKind: "supply_air", position: [-100, 0, 0], direction: [-1, 0, 0], shape: "rect", width: DUCT_W, height: DUCT_H },
    { id: "out", label: "Outlet", domain: "duct", systemKind: "supply_air", position: [100, 0, 0], direction: [1, 0, 0], shape: "rect", width: DUCT_W, height: DUCT_H },
  ],
  geometry: [{ kind: "box", center: [0, 0, 0], size: [200, DUCT_W, DUCT_H] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [200, DUCT_W] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "test" },
};

const SUPPLY = { id: "sys-sa", kind: "supply_air", name: "Supply Air" };

/**
 * One level with three 17 ft walls and a 20x12 supply duct at 12 ft crossing the middle wall. `branch` adds an inline
 * damper, a 10 in round branch and the fitting that taps it into the trunk.
 */
function building(opts: { readonly branch: boolean }): ModelState {
  let m: ModelState = { modelId: "m-cut-plane", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const wall = (elementId: string, start: Vec2, end: Vec2) => ({ type: "create_element", elementId, kind: "wall", levelId: "L1", placement: { kind: "line", start, end }, size: { heightMm: 17 * FT, thicknessMm: 150 } });
  m = run(m, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    wall("w-south", { x: 0, y: 0 }, { x: 40 * FT, y: 0 }),
    wall("w-north", { x: 0, y: 30 * FT }, { x: 40 * FT, y: 30 * FT }),
    wall("w-mid", { x: 20 * FT, y: 0 }, { x: 20 * FT, y: 30 * FT }),
    { type: "route_run", idPrefix: "sa", levelId: "L1", domain: "duct", size: { shape: "rect", width: DUCT_W, height: DUCT_H }, elevationMm: DUCT_Z, system: SUPPLY, points: [{ x: TRUNK_X0, y: TRUNK_Y }, { x: TRUNK_X1, y: TRUNK_Y }] },
  ]);
  if (!opts.branch) return m;
  const damper = insertPartOnRun(m, { runId: asElementId("sa-s1"), atMm: 6 * FT, partDefinitionId: "pt-damper", partType: DAMPER, idPrefix: "dmp", mark: "VD-1" });
  if ("refused" in damper) throw new Error(damper.refused);
  m = run(m, damper);
  const longer = Object.values(m.elements)
    .flatMap((e) => (e.kind === "run_segment" ? [e] : []))
    .sort((a, b) => Math.abs(b.end.x - b.start.x) - Math.abs(a.end.x - a.start.x))[0];
  if (!longer) throw new Error("no trunk segment");
  return run(m, [
    { type: "route_run", idPrefix: "br", levelId: "L1", domain: "duct", size: { shape: "round", diameter: BRANCH_D }, elevationMm: DUCT_Z, system: SUPPLY, from: { kind: "run_branch", segmentId: longer.id }, points: [{ x: BRANCH_X, y: TRUNK_Y }, { x: BRANCH_X, y: BRANCH_Y1 }] },
  ]);
}

/** A hidden-line mechanical plan, fine detail, that prints hidden edges dashed: a hidden duct edge is a dashed line, never a missing one. */
function withPlan(m: ModelState, viewId: string, viewType: "floor_plan" | "ceiling_plan", cutFt: number, extra: Record<string, unknown> = {}): ModelState {
  return run(m, [
    {
      type: "create_view",
      viewId,
      name: viewId,
      viewType,
      crop: CROP,
      props: { level: "Level 1", scale: 48, discipline: "mechanical", cutHeightMm: cutFt * FT, detailLevel: "fine", visualStyle: "hidden_line", showHiddenLines: true, ...extra },
    },
  ]);
}

const ROOF = { x0: -FT, y0: -FT, x1: 41 * FT, y1: 31 * FT };
function withRoof(m: ModelState, undersideFt: number): ModelState {
  return run(m, [{ type: "create_element", elementId: "roof", kind: "architecture.roof", levelId: "L1", placement: { kind: "area", outline: rect(ROOF.x0, ROOF.y0, ROOF.x1, ROOF.y1) }, values: { "architecture.base_offset_mm": undersideFt * FT } }]);
}

function printed(m: ModelState, viewId: string): { readonly prims: readonly Primitive[]; readonly inModel: (l: Line) => ModelLine; readonly lines: readonly ModelLine[] } {
  const { scene, frame } = buildViewScene(m, viewId);
  const inModel = (l: Line): ModelLine => ({ ...l, ma: paperToModel(frame, l.a), mb: paperToModel(frame, l.b) });
  return { prims: scene.primitives, inModel, lines: scene.primitives.flatMap((p) => (p.kind === "line" ? [inModel(p)] : [])) };
}

const dashed = (l: Line): boolean => l.dash !== undefined && l.dash.length > 0;
const hiddenDash = (l: Line): boolean => JSON.stringify(l.dash) === JSON.stringify(HIDDEN_DASH);

/** Model millimetres of the axis-aligned segment `a`-`b` covered by the lines of one sort that lie on it. */
function covered(lines: readonly ModelLine[], a: Vec2, b: Vec2, sort: "solid" | "hidden"): number {
  const horizontal = Math.abs(a.y - b.y) < 1e-6;
  const along = (p: Vec2) => (horizontal ? p.x : p.y);
  const across = (p: Vec2) => (horizontal ? p.y : p.x);
  const lo = Math.min(along(a), along(b));
  const hi = Math.max(along(a), along(b));
  const spans: Array<[number, number]> = [];
  for (const l of lines) {
    if (sort === "solid" ? dashed(l) : !hiddenDash(l)) continue;
    if (Math.abs(across(l.ma) - across(a)) > 1 || Math.abs(across(l.mb) - across(a)) > 1) continue;
    const s = Math.max(lo, Math.min(along(l.ma), along(l.mb)));
    const e = Math.min(hi, Math.max(along(l.ma), along(l.mb)));
    if (e - s > 1e-6) spans.push([s, e]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let total = 0;
  let reach = -Infinity;
  for (const [s, e] of spans) {
    if (e <= reach) continue;
    total += e - Math.max(s, reach);
    reach = e;
  }
  return total;
}

/** The trunk's two long edges in plan. */
const trunkEdges = (x0 = TRUNK_X0, x1 = TRUNK_X1): Array<[Vec2, Vec2]> => [-1, 1].map((s) => [{ x: x0, y: TRUNK_Y + (s * DUCT_W) / 2 }, { x: x1, y: TRUNK_Y + (s * DUCT_W) / 2 }]);
/** The round branch's two long edges in plan, clear of the tap at the trunk. */
const branchEdges = (): Array<[Vec2, Vec2]> => [-1, 1].map((s) => [{ x: BRANCH_X + (s * BRANCH_D) / 2, y: BRANCH_Y0 }, { x: BRANCH_X + (s * BRANCH_D) / 2, y: BRANCH_Y1 }]);

/** A line of the roof's own footprint (printed by the roof's kind), which lies outside the walls. */
function onRoofFootprint(l: ModelLine): boolean {
  const onEdge = (p: Vec2) => [ROOF.x0, ROOF.x1].some((x) => Math.abs(p.x - x) < 1) || [ROOF.y0, ROOF.y1].some((y) => Math.abs(p.y - y) < 1);
  return onEdge(l.ma) && onEdge(l.mb);
}

describe("a floor plan looks down from its cut plane", () => {
  const bare = withPlan(building({ branch: true }), "plan", "floor_plan", 14);

  it("prints the overhead duct, its branch, its fitting and its inline damper solid, with no roof", () => {
    const { lines } = printed(bare, "plan");
    for (const [a, b] of trunkEdges()) expect(covered(lines, a, b, "solid")).toBeCloseTo(TRUNK_X1 - TRUNK_X0, 0);
    for (const [a, b] of branchEdges()) expect(covered(lines, a, b, "solid")).toBeCloseTo(BRANCH_Y1 - BRANCH_Y0, 0);
    expect(lines.filter(hiddenDash)).toEqual([]);
  });

  it("prints the same ductwork under a roof that lies wholly above the cut plane", () => {
    const without = printed(bare, "plan");
    const withIt = printed(withRoof(bare, 17), "plan");
    for (const [a, b] of [...trunkEdges(), ...branchEdges()]) {
      expect(covered(withIt.lines, a, b, "solid")).toBeCloseTo(covered(without.lines, a, b, "solid"), 6);
      expect(covered(withIt.lines, a, b, "hidden")).toBe(0);
    }
    expect(withIt.lines.filter(hiddenDash)).toEqual([]);
    // Everything but the roof's own footprint prints exactly as it does with no roof: every duct, fitting and damper line, every white mask, every label.
    const rest = withIt.prims.filter((p) => !(p.kind === "line" && onRoofFootprint(withIt.inModel(p))));
    expect(withIt.prims.length - rest.length).toBe(4);
    expect(rest).toEqual(without.prims);
  });

  it("prints the same plan with that roof hidden in the view as with no roof at all", () => {
    const roofed = withPlan(withRoof(bare, 17), "plan-roof-off", "floor_plan", 14, { hiddenElementIds: ["roof"] });
    const control = withPlan(bare, "plan-roof-off", "floor_plan", 14);
    expect(printed(roofed, "plan-roof-off").prims).toEqual(printed(control, "plan-roof-off").prims);
  });

  it("still hides that roof's own footprint under equipment standing above it", () => {
    // A unit on the roof, astride the roof's east edge: the roof hides nothing, but it is still under the unit.
    const UNIT: PartTypeDefinition = { ...DAMPER, familyName: "Rooftop Unit", typeName: "Test", category: "mechanical_equipment", connectors: [], geometry: [{ kind: "box", center: [0, 0, 500], size: [2000, 2000, 1000] }], symbol: [{ kind: "rect", center: [0, 0], size: [2000, 2000] }] };
    const m = run(withRoof(bare, 17), [{ type: "place_part", partId: "unit", typeId: "pt-unit", partType: UNIT, levelId: "L1", position: { x: ROOF.x1, y: TRUNK_Y }, offsetMm: 19 * FT, mark: "RTU-1" }]);
    const { lines } = printed(m, "plan");
    const underUnit: [Vec2, Vec2] = [{ x: ROOF.x1, y: TRUNK_Y - 900 }, { x: ROOF.x1, y: TRUNK_Y + 900 }];
    expect(covered(lines, ...underUnit, "solid")).toBe(0);
    expect(covered(lines, ...underUnit, "hidden")).toBeCloseTo(1800, 0);
    for (const [a, b] of trunkEdges()) expect(covered(lines, a, b, "solid")).toBeCloseTo(TRUNK_X1 - TRUNK_X0, 0);
  });

  it("still hides the ductwork under a roof that lies below the cut plane", () => {
    // The roof's underside at 13 ft is over the duct's top (12 ft 6 in); a 16 ft cut is above the whole roof.
    const m = withPlan(withRoof(building({ branch: true }), 13), "plan-high", "floor_plan", 16);
    const { lines } = printed(m, "plan-high");
    for (const [a, b] of branchEdges()) {
      expect(covered(lines, a, b, "solid")).toBe(0);
      expect(covered(lines, a, b, "hidden")).toBeGreaterThan(7 * FT);
    }
  });
});

// ── An outside add-on's body of the building: the rule is the view range's, not the roof kind's ─────────────

interface DeckRecord {
  readonly outline: readonly Vec2[];
  readonly z0: number;
  readonly z1: number;
  /** Rise per unit run toward +x from the outline's first corner; absent for a level deck. */
  readonly risePerMm?: number;
  /** "box": the same level body as a closed triangle mesh. "sheet": its top face alone, an open sheet. */
  readonly mesh?: "box" | "sheet";
}

function deckOf(el: BimElement): DeckRecord | null {
  const outline: unknown = Reflect.get(el, "outline");
  const z0: unknown = Reflect.get(el, "z0");
  const z1: unknown = Reflect.get(el, "z1");
  if (!Array.isArray(outline) || typeof z0 !== "number" || typeof z1 !== "number") return null;
  const rise: unknown = Reflect.get(el, "risePerMm");
  const mesh: unknown = Reflect.get(el, "mesh");
  return { outline: outline as Vec2[], z0, z1, ...(typeof rise === "number" ? { risePerMm: rise } : {}), ...(mesh === "box" || mesh === "sheet" ? { mesh } : {}) };
}

/** Give the deck a real footprint. An undrawn kind cannot hide linework on a hidden-line plan. */
const DECK: ElementKindItem = {
  kind: "cutplane.deck",
  label: "Deck",
  nature: "physical",
  planGraphics: (el) => {
    const d = deckOf(el);
    if (!d || Reflect.get(el, "undrawn")) return null;
    return [{ form: "polyline", points: d.outline, closed: true, pen: "medium" }];
  },
  solid: (el, ctx) => {
    const d = deckOf(el);
    if (!d) return null;
    const z0 = ctx.floorMm + d.z0;
    const z1 = ctx.floorMm + d.z1;
    if (d.mesh) {
      const top = d.outline.flatMap((p) => [p.x, p.y, z1]);
      if (d.mesh === "sheet") return { form: "mesh", positionsMm: top, indices: [0, 1, 2, 0, 2, 3], category: "structure", role: "architecture" };
      const bottom = d.outline.flatMap((p) => [p.x, p.y, z0]);
      const sides = [0, 1, 2, 3].flatMap((i) => {
        const j = (i + 1) % 4;
        return [i, j, 4 + j, i, 4 + j, 4 + i];
      });
      return { form: "mesh", positionsMm: [...bottom, ...top], indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, ...sides], category: "structure", role: "architecture" };
    }
    const tilt = d.risePerMm ? { at: d.outline[0] as Vec2, rise: { x: d.risePerMm, y: 0 } } : undefined;
    return { form: "prisms", blocks: [{ outline: d.outline, z0, z1, ...(tilt ? { tilt0: tilt, tilt1: tilt } : {}) }], category: "structure", role: "architecture" };
  },
};

const DECKS = definePack({ id: "cutplane", name: "Cut plane decks", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [contribute(ELEMENT_KIND_POINT, [DECK])]);
const withDecks = <R,>(fn: () => R): R => withPackSet(PackSet.create([...activePackSet().packs, DECKS]), fn);

function withDeck(m: ModelState, deck: DeckRecord & { undrawn?: boolean }): ModelState {
  const record = { id: "deck", version: 1, authoredRev: {}, kind: DECK.kind, partition: { level: "Level 1", zone: "*", discipline: "architecture" }, ...deck } as unknown as BimElement;
  return { ...m, elements: freezeElements({ ...m.elements, [record.id]: record }) };
}

const OVER_TRUNK = rect(TRUNK_X0, 10 * FT, TRUNK_X1, 20 * FT);

describe("a ceiling plan looks up from its cut plane", () => {
  const bare = withPlan(building({ branch: false }), "rcp", "ceiling_plan", 9);

  it("prints the ductwork above the cut the same over a deck that lies wholly below the cut plane", () => {
    const decked = withDeck(bare, { outline: OVER_TRUNK, z0: 2 * FT, z1: 3 * FT });
    const without = withDecks(() => printed(bare, "rcp"));
    const withIt = withDecks(() => printed(decked, "rcp"));
    for (const [a, b] of trunkEdges()) expect(covered(without.lines, a, b, "solid")).toBeCloseTo(TRUNK_X1 - TRUNK_X0, 0);
    // Only the four new deck edges may differ. The duct and all other marks must be identical.
    const corner = (p: Vec2) => OVER_TRUNK.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1);
    const rest = withIt.prims.filter((p) => {
      if (p.kind !== "line") return true;
      const { ma, mb } = withIt.inModel(p);
      return !(corner(ma) && corner(mb));
    });
    expect(withIt.prims.length - rest.length).toBe(4);
    expect(rest).toEqual(without.prims);
  });

  it("does not hide ductwork behind a solid with no plan graphics, even between the cut and the duct", () => {
    const decked = withDeck(bare, { outline: OVER_TRUNK, z0: 10 * FT, z1: 10.5 * FT, undrawn: true });
    expect(withDecks(() => printed(decked, "rcp").prims)).toEqual(withDecks(() => printed(bare, "rcp").prims));
  });

  it("still hides the ductwork above a deck that lies between the cut plane and the duct", () => {
    const decked = withDeck(bare, { outline: OVER_TRUNK, z0: 10 * FT, z1: 10.5 * FT });
    const { lines } = withDecks(() => printed(decked, "rcp"));
    for (const [a, b] of trunkEdges()) {
      expect(covered(lines, a, b, "solid")).toBe(0);
      expect(covered(lines, a, b, "hidden")).toBeGreaterThan(29 * FT);
    }
  });
});

describe("a body the cut plane cuts hides with its seen part only", () => {
  // A 6 in deck over the trunk, rising 1 in 10 toward +x from 13 ft at the trunk's start. Its top passes the 14 ft cut
  // 5 ft along and its underside 10 ft along: up to there the deck (or its section at the cut) is between the eye and
  // the duct, and past there the deck is wholly above the cut.
  const CUT_FT = 14;
  const UNDERSIDE_AT_CUT_X = TRUNK_X0 + 10 * FT;
  const sloped: DeckRecord = { outline: OVER_TRUNK, z0: 13 * FT, z1: 13.5 * FT, risePerMm: 0.1 };
  const bare = withPlan(building({ branch: false }), "plan", "floor_plan", CUT_FT);

  it("hides the duct under the part below the cut and shows it past where the deck rises above the cut", () => {
    const { lines } = withDecks(() => printed(withDeck(bare, sloped), "plan"));
    for (const [a, b] of trunkEdges(TRUNK_X0 + 10, UNDERSIDE_AT_CUT_X - 10)) {
      expect(covered(lines, a, b, "solid")).toBe(0);
      expect(covered(lines, a, b, "hidden")).toBeCloseTo(UNDERSIDE_AT_CUT_X - TRUNK_X0 - 20, 0);
    }
    for (const [a, b] of trunkEdges(UNDERSIDE_AT_CUT_X + 10, TRUNK_X1)) {
      expect(covered(lines, a, b, "hidden")).toBe(0);
      expect(covered(lines, a, b, "solid")).toBeCloseTo(TRUNK_X1 - UNDERSIDE_AT_CUT_X - 10, 0);
    }
  });

  it("gives the faces of what is left and the section at the cut, for prisms and closed meshes alike", () => {
    const facesOf = (deck: DeckRecord, ceiling: boolean): Face[] =>
      withDecks(() => {
        const m = withDeck(bare, deck);
        const solid = elementSolid(m, m.elements["deck"] as BimElement, 0);
        if (!solid) throw new Error("no deck solid");
        return projectSolidFaces(solid, planProjector(ceiling, CUT_FT * FT));
      });
    const area = (f: Face) => Math.abs(f.poly.reduce((s, q, i) => s + q.u * (f.poly[(i + 1) % f.poly.length]?.v ?? 0) - (f.poly[(i + 1) % f.poly.length]?.u ?? 0) * q.v, 0) / 2);
    const total = (faces: readonly Face[]) => faces.reduce((s, f) => s + area(f), 0);
    const footprint = (TRUNK_X1 - TRUNK_X0) * 10 * FT;
    for (const mesh of [undefined, "box"] as const) {
      const form = mesh ? { mesh } : {};
      // Wholly above a floor plan's cut, wholly below a ceiling plan's: no faces at all.
      expect(facesOf({ outline: OVER_TRUNK, z0: 17 * FT, z1: 18 * FT, ...form }, false)).toEqual([]);
      expect(facesOf({ outline: OVER_TRUNK, z0: 2 * FT, z1: 3 * FT, ...form }, true)).toEqual([]);
      // Wholly on the seen side: its face toward the eye, at its own height.
      const below = facesOf({ outline: OVER_TRUNK, z0: 12 * FT, z1: 13 * FT, ...form }, false);
      expect(total(below)).toBeCloseTo(footprint, 0);
      expect(below.every((f) => Math.abs(f.meanNear - 13 * FT) < 1e-6)).toBe(true);
      // Cut by the plane: its section, at the cut. Looking up, `near` is minus the height.
      for (const ceiling of [false, true]) {
        const cut = facesOf({ outline: OVER_TRUNK, z0: 13 * FT, z1: 15 * FT, ...form }, ceiling);
        expect(total(cut)).toBeCloseTo(footprint, 0);
        expect(cut.every((f) => Math.abs(f.meanNear - (ceiling ? -1 : 1) * CUT_FT * FT) < 1e-6)).toBe(true);
      }
    }
    // An open sheet has no inside: above the cut it gives nothing, and below it, its own face and no section.
    expect(facesOf({ outline: OVER_TRUNK, z0: 17 * FT, z1: 18 * FT, mesh: "sheet" }, false)).toEqual([]);
    expect(total(facesOf({ outline: OVER_TRUNK, z0: 12 * FT, z1: 13 * FT, mesh: "sheet" }, false))).toBeCloseTo(footprint, 0);
  });
});
