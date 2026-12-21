/**
 * @jest-environment node
 *
 * Showcase M-212: rooftop condensers against the modeled footprint. The
 * coordination check's `outside-building` rule measured the footprint from
 * slabs only, so a condenser standing on the wing's Architecture roof was
 * "outside the modeled footprint, … past the edge of slab" (the level's only
 * slab, a shaft cap). It reads the roof now, through the face rows
 * `building.surfacesAt` reads. The sheet's note says what the check reports;
 * this holds the note to the model.
 */
import { asElementId, buildViewScene, surfacesAt, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";
import { ROOFTOP_FOOTPRINT_IDS, ROOFTOP_FOOTPRINT_SHEET, ROOFTOP_FOOTPRINT_VIEW } from "../src/seed/showcase-rooftop-footprint";

const rooftopIds = new Set<string>(Object.values(ROOFTOP_FOOTPRINT_IDS));
const PLACEMENT = ["outside-building", "floating-equipment", "buried-equipment"];

describe("Showcase M-212: rooftop equipment and the modeled footprint", () => {
  let m: ModelState;
  let found: Finding[];
  beforeAll(() => {
    installFirstPartyAddOns();
    m = createShowcaseDemoModel();
    const engine = new LintEngine();
    engine.build(m);
    found = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, onlyRules: PLACEMENT });
  });
  const on = (id: string) => found.filter((f) => f.elementIds.includes(id));

  it("the condenser standing on the wing's roof has no placement finding (the shaft cap is the level's only slab)", () => {
    expect(on(ROOFTOP_FOOTPRINT_IDS.onRoof)).toEqual([]);
    const r = surfacesAt(m, { elementId: asElementId(ROOFTOP_FOOTPRINT_IDS.onRoof) });
    if (!r.ok) throw new Error(r.reason);
    expect(r.floor?.source).toMatchObject({ kind: "element", id: ROOFTOP_FOOTPRINT_IDS.roof, elementKind: "architecture.roof" });
  });

  it("the condenser past the roof's edge is an error, measured from the roof's edge, with nothing under it", () => {
    expect(on(ROOFTOP_FOOTPRINT_IDS.pastEdge).map((f) => [f.rule, f.severity, f.message])).toEqual([
      ["outside-building", "error", `M212-2 is outside the modeled footprint, 20'-0" past the edge of roof ${ROOFTOP_FOOTPRINT_IDS.roof}`],
      ["floating-equipment", "warning", "M212-2 has no floor, roof or curb under it"],
    ]);
  });

  it("the Showcase's own rooftop equipment is inside the footprint", () => {
    for (const id of ["rtu-1", "gv-1", "vtr-1", "rd-1"]) expect(on(id).filter((f) => f.rule === "outside-building")).toEqual([]);
  });

  it("the sheet's note says what the check reports", () => {
    const all = JSON.stringify(m.elements);
    const said = (text: string) => all.includes(JSON.stringify(text).slice(1, -1));
    expect(said("M212-1 stands on the wing roof")).toBe(true);
    const finding = on(ROOFTOP_FOOTPRINT_IDS.pastEdge).find((f) => f.rule === "outside-building");
    expect(said(`"${finding?.message.replace(/^M212-2 is /, "")}"`)).toBe(true);
    expect(said("a WARNING that it has no floor, roof or curb under it")).toBe(true);
  });

  it("puts the Roof plan with both units tagged on sheet M-212, and the demo adds no model problems", () => {
    expect(m.elements[ROOFTOP_FOOTPRINT_SHEET]).toMatchObject({ kind: "sheet", number: "M-212" });
    const viewports = Object.values(m.elements).filter((e) => e.kind === "viewport" && (e as { sheetId?: string }).sheetId === ROOFTOP_FOOTPRINT_SHEET);
    expect(viewports.map((v) => (v as { viewId?: string }).viewId)).toEqual([ROOFTOP_FOOTPRINT_VIEW]);
    const { scene } = buildViewScene(m, ROOFTOP_FOOTPRINT_VIEW);
    const texts = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    for (const mark of ["M212-1", "M212-2"]) expect(texts.some((t) => t.includes(mark))).toBe(true);
    expect(validateModel(m).filter((i) => i.elementIds?.some((id) => rooftopIds.has(id)))).toEqual([]);
  });

  it("groups exactly the four rooftop elements, independently of their ID prefixes", () => {
    const roof = m.elements[ROOFTOP_FOOTPRINT_IDS.roof];
    const group = roof && "groupId" in roof && roof.groupId;
    expect(group).toBeTruthy();
    const members = Object.values(m.elements).filter((el) => "groupId" in el && el.groupId === group);
    expect(members.map((el) => el.id).sort()).toEqual(Object.values(ROOFTOP_FOOTPRINT_IDS).sort());
  });

  it("keeps clear of the rest of the Showcase", () => {
    const near = (p: { x: number; y: number }) => p.x > 430_000 && p.x < 480_000 && p.y > 320_000 && p.y < 345_000;
    const others = Object.values(m.elements).filter((el) => {
      if (rooftopIds.has(el.id)) return false;
      const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number } };
      return [r.position, r.start, ...(r.outline ?? [])].some((p) => p && typeof p.x === "number" && near(p));
    });
    expect(others.map((el) => el.id)).toEqual([]);
  });
});
