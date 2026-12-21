/**
 * @jest-environment node
 *
 * Showcase M-214: roof exhaust fans curb-mounted over shaft openings in their
 * host cap slabs. The floating-equipment rule read the host's top at the
 * fan's insertion point only, so a fan centred over the opening was told
 * "its host slab … is gone" with the slab standing there. It reads the fan's
 * footprint now: a curb bearing on the slab round the opening stands on it;
 * a fan with none of the slab under it is over an opening, said so. The
 * sheet's note says what the check reports; this holds the note to the model.
 *
 * The third cap carries a rooftop unit with a rectangular supply drop
 * straight down through a framed opening 50 mm larger than the duct on every
 * side. The clash check tests the drop in the section it is drawn with, so
 * it reads clean; turned a quarter turn the same duct is a hard clash.
 */
import { asElementId, buildViewScene, hostState, ringPoint, segmentRings, surfacesAt, validateModel, type ModelState, type PartInstance, type RunSegment } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, elementShape, LintEngine, type Finding } from "@permitzip/bim-lint";
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";
import { CURB_DROP_IDS, CURB_DROP_OPENING, CURB_DROP_SIZE, FAN_CURB_MM, FAN_OVER_SHAFT_IDS, FAN_OVER_SHAFT_SHEET, FAN_OVER_SHAFT_VIEW } from "../src/seed/showcase-fan-over-shaft";

const DROP = `${CURB_DROP_IDS.drop}-s1`;
const dropIds = [CURB_DROP_IDS.cap, CURB_DROP_IDS.unit, CURB_DROP_IDS.grille, DROP];
const demoIds = new Set<string>([...Object.values(FAN_OVER_SHAFT_IDS), ...dropIds]);
const PLACEMENT = ["outside-building", "floating-equipment", "buried-equipment"];

function placementFindings(m: ModelState): Finding[] {
  const engine = new LintEngine();
  engine.build(m);
  return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, onlyRules: PLACEMENT });
}

/** The clash findings that name the drop. */
function dropClashes(m: ModelState): Finding[] {
  const engine = new LintEngine();
  engine.build(m);
  return engine
    .check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" }, onlyRules: ["clash-hard", "clash-soft", "clash-self"], ids: [DROP] })
    .filter((f) => f.elementIds.includes(DROP));
}

const span = (points: readonly { x: number; y: number }[], of: (p: { x: number; y: number }) => number) => Math.max(...points.map(of)) - Math.min(...points.map(of));

describe("Showcase M-214: roof exhaust fans over shaft openings", () => {
  let m: ModelState;
  let found: Finding[];
  beforeAll(() => {
    installFirstPartyAddOns();
    m = createShowcaseDemoModel();
    found = placementFindings(m);
  });
  const on = (id: string, findings = found) => findings.filter((f) => f.elementIds.includes(id));
  const part = (id: string) => m.elements[id] as PartInstance;

  it("the fan whose curb bears on the cap round the opening stands on the cap: no finding", () => {
    expect(on(FAN_OVER_SHAFT_IDS.fanBearing)).toEqual([]);
    expect(hostState(m, part(FAN_OVER_SHAFT_IDS.fanBearing))).toMatchObject({ status: "seated", opening: "spans" });
    const r = surfacesAt(m, { elementId: asElementId(FAN_OVER_SHAFT_IDS.fanBearing) });
    if (!r.ok) throw new Error(r.reason);
    const roof = m.elements["ROOF"];
    expect(r.floor?.elevationMm).toBe(roof?.kind === "level" ? roof.elevationMm : NaN);
  });

  it("the fan wholly over its cap's opening is a warning worded as over an opening, not a host that is gone", () => {
    expect(on(FAN_OVER_SHAFT_IDS.fanClear).map((f) => [f.rule, f.severity, f.message])).toEqual([
      ["floating-equipment", "warning", `M214-2 has nothing under it: it is over an opening in its host slab ${FAN_OVER_SHAFT_IDS.capClear} on Roof, with none of the slab under its footprint`],
    ]);
  });

  it("delete the cap and the fan's host is gone, as before", () => {
    const { [FAN_OVER_SHAFT_IDS.capBearing]: _cap, ...rest } = m.elements;
    const after: ModelState = { ...m, elements: rest };
    // With the cap gone the fan is also past the level's modeled footprint (outside-building); the host finding is the one here.
    expect(on(FAN_OVER_SHAFT_IDS.fanBearing, placementFindings(after)).filter((f) => f.rule === "floating-equipment").map((f) => f.message)).toEqual([
      `M214-1 has nothing under it: its host slab ${FAN_OVER_SHAFT_IDS.capBearing} (deleted) is gone`,
    ]);
  });

  it("the sheet's note says what the check reports", () => {
    const all = JSON.stringify(m.elements);
    const said = (text: string) => all.includes(JSON.stringify(text).slice(1, -1));
    const finding = on(FAN_OVER_SHAFT_IDS.fanClear)[0];
    expect(said(`"${finding?.message.replace(/^M214-2 /, "")}"`)).toBe(true);
    expect(said("it stands on the cap, no finding")).toBe(true);
    expect(part(FAN_OVER_SHAFT_IDS.fanBearing).curbMm).toBe(FAN_CURB_MM);
  });

  it("puts the Roof plan with the fans and the unit tagged on sheet M-214, and the demo adds no model problems", () => {
    expect(m.elements[FAN_OVER_SHAFT_SHEET]).toMatchObject({ kind: "sheet", number: "M-214" });
    const viewports = Object.values(m.elements).filter((e) => e.kind === "viewport" && (e as { sheetId?: string }).sheetId === FAN_OVER_SHAFT_SHEET);
    expect(viewports.map((v) => (v as { viewId?: string }).viewId)).toEqual([FAN_OVER_SHAFT_VIEW]);
    const { scene } = buildViewScene(m, FAN_OVER_SHAFT_VIEW);
    const texts = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    for (const mark of ["M214-1", "M214-2", "M214-3"]) expect(texts.some((t) => t.includes(mark))).toBe(true);
    expect(validateModel(m).filter((i) => i.elementIds?.some((id) => demoIds.has(id)))).toEqual([]);
  });

  it("groups exactly the caps, the fans, the unit, its drop and the grille", () => {
    const cap = m.elements[FAN_OVER_SHAFT_IDS.capBearing];
    const group = cap && "groupId" in cap && cap.groupId;
    expect(group).toBeTruthy();
    const members = Object.values(m.elements).filter((el) => "groupId" in el && el.groupId === group);
    expect(members.map((el) => el.id).sort()).toEqual([...demoIds].sort());
  });

  describe("the rooftop unit's supply drop through its framed opening", () => {
    const drop = () => m.elements[DROP] as RunSegment;

    it("stands plumb between the unit's base and the grille, joined to both", () => {
      const seg = drop();
      expect(seg).toMatchObject({ kind: "run_segment", size: { shape: "rect", width: CURB_DROP_SIZE.widthMm, height: CURB_DROP_SIZE.heightMm } });
      expect([seg.end.x - seg.start.x, seg.end.y - seg.start.y]).toEqual([0, 0]);
      expect(seg.links).toMatchObject({ start: { elementId: CURB_DROP_IDS.unit, port: "supply" }, end: { elementId: CURB_DROP_IDS.grille, port: "in" } });
      expect(on(CURB_DROP_IDS.unit)).toEqual([]);
      expect(on(CURB_DROP_IDS.grille)).toEqual([]);
      expect(hostState(m, part(CURB_DROP_IDS.unit))).toMatchObject({ status: "seated", opening: "spans" });
    });

    it("is clash-checked in the section it is drawn with: 500 mm north to south, 50 mm clear of the frame on every side", () => {
      const body = elementShape(m.elements, drop(), () => null)?.pieces().flatMap((piece) => piece.points) ?? [];
      const { start } = segmentRings(m.elements, drop());
      const drawn = [1, 3, 5, 7].map((k) => ringPoint(start, (k * Math.PI) / 4));
      const across = { x: span(body, (p) => p.x), y: span(body, (p) => p.y) };
      expect(across.x).toBeCloseTo(CURB_DROP_SIZE.heightMm, 6);
      expect(across.y).toBeCloseTo(CURB_DROP_SIZE.widthMm, 6);
      expect(across.x).toBeCloseTo(span(drawn, (p) => p.x), 6);
      expect(across.y).toBeCloseTo(span(drawn, (p) => p.y), 6);
      expect([(CURB_DROP_OPENING.xMm - across.x) / 2, (CURB_DROP_OPENING.yMm - across.y) / 2].map(Math.round)).toEqual([50, 50]);
    });

    it("reads clean, and the same duct turned a quarter turn is a hard clash with the cap", () => {
      expect(dropClashes(m)).toEqual([]);
      const turned: ModelState = { ...m, elements: { ...m.elements, [DROP]: { ...drop(), widthAxis: { x: 1, y: 0, z: 0 } } } };
      expect(dropClashes(turned)).toMatchObject([{ rule: "clash-hard", severity: "error", elementIds: expect.arrayContaining([DROP, CURB_DROP_IDS.cap]) }]);
    });

    it("the sheet's note says so", () => {
      const all = JSON.stringify(m.elements);
      expect(all.includes("50 mm clear of the frame on every side: no clash finding")).toBe(true);
      expect(all.includes(DROP)).toBe(true);
    });
  });

  it("keeps clear of the rest of the Showcase", () => {
    const near = (p: { x: number; y: number }) => p.x > 495_000 && p.x < 515_000 && p.y > 325_000 && p.y < 340_000;
    const others = Object.values(m.elements).filter((el) => {
      if (demoIds.has(el.id)) return false;
      const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number }; placement?: { outline?: readonly { x: number; y: number }[] } };
      return [r.position, r.start, ...(r.outline ?? []), ...(r.placement?.outline ?? [])].some((p) => p && typeof p.x === "number" && near(p));
    });
    expect(others.map((el) => el.id)).toEqual([]);
  });
});
