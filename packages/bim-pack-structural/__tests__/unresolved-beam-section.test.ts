import { measureElement } from "@permitzip/bim-kernel";
import type { BimElement, ModelState } from "@permitzip/bim-kernel/types";
import { STEEL_BEAM_BODY } from "../src/bodies";
import { frameOf } from "../src/frame";
import { STEEL_BEAM_PLAN_GRAPHICS } from "../src/graphics";
import { beamSectionUnresolved } from "../src/lint";
import { BEAM_SECTION_UNRESOLVED_RULE } from "../src/pack";
import { BEAM_TYPE, FT, ROOF_HEIGHT_FT, twoBayFrame } from "./two-bay-frame";

const beam = {
  id: "sample",
  kind: "beam",
  classId: "struct.beam_steel",
  sectionName: "SYNTHETIC-UNKNOWN-260x310",
  start: { x: 0, y: 0 },
  end: { x: 6000, y: 0 },
  levelId: "L1",
} as unknown as BimElement;

const model = {
  elements: { sample: beam, L1: { id: "L1", kind: "level", name: "Level 1" } },
} as unknown as ModelState;

describe("unresolved steel beam sections", () => {
  it("omits clash geometry instead of guessing section dimensions", () => {
    const solids = STEEL_BEAM_BODY.solids(beam, { elements: model.elements, floorMm: 0 });
    expect(solids).toEqual([]);
  });

  it("warns with the beam and unresolved section name", () => {
    expect(beamSectionUnresolved(model, beam)).toMatchObject({
      rule: "struct.beam_section_unresolved",
      severity: "warning",
      elementIds: ["sample"],
      message: expect.stringContaining('SYNTHETIC-UNKNOWN-260x310'),
    });
  });

  it("keeps the missing clash geometry warning visible with a long section name", () => {
    const member = { ...beam, sectionName: "UNLISTED-" + "X".repeat(180) };
    const warning = beamSectionUnresolved(model, member);
    expect(warning?.message).toMatch(/UNLISTED-.*clash geometry is omitted/);
    expect(warning?.message.length).toBeLessThanOrEqual(160);
  });

  it("locates the warning at the beam start above the roof level, including its offset", () => {
    const frame = twoBayFrame({ beamSection: "UNKNOWN" });
    const original = frame.elements.B1;
    if (original?.kind !== "beam" || original.placement?.kind !== "line") throw new Error("missing B1 placement");
    const member = { ...original, placement: { ...original.placement, startOffsetMm: -FT } };
    const current = { ...frame, elements: { ...frame.elements, B1: member } };
    const at = beamSectionUnresolved(current, member)?.at;
    expect(at?.level).toBe("Roof");
    expect(at?.z_ft).toBeCloseTo(ROOF_HEIGHT_FT - 1);
  });

  it("emits the warning from the registered pack lint rule", () => {
    const emit = jest.fn();
    BEAM_SECTION_UNRESOLVED_RULE.run({ model, emit } as never, beam);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      fix: { tool: "bim_run_script", hint: expect.stringMatching(/building\.setSection.*struct\.section/) },
      rule: "struct.beam_section_unresolved",
      severity: "warning",
      elementIds: ["sample"],
      message: expect.stringContaining("SYNTHETIC-UNKNOWN-260x310"),
    }));
  });

  it.each(["instance", "type"])("rejects a stale W16X26 when the %s section is unknown", (source) => {
    const unknown = "UNKNOWN-SECTION";
    const frame = twoBayFrame({ beamSection: source === "type" ? unknown : "W14X22" });
    const original = frame.elements.B1;
    if (original?.kind !== "beam") throw new Error("missing B1");
    const member = source === "type" ? original : { ...original, values: { ...original.values, "struct.section": unknown } };
    const current = { ...frame, elements: { ...frame.elements, B1: member } };

    expect(frameOf(current).beams.find((b) => b.id === "B1")).toMatchObject({ sectionName: unknown, section: null });
    expect(STEEL_BEAM_BODY.solids(member, { elements: current.elements, floorMm: 0 })).toEqual([]);
    expect(beamSectionUnresolved(current, member)).toMatchObject({ elementIds: ["B1"], message: expect.stringContaining(unknown) });
  });

  it.each(["instance", "type"])("keeps a numeric %s section unresolved despite the legacy W16X26", (source) => {
    const frame = twoBayFrame();
    const member = frame.elements.B1;
    const type = frame.elements[BEAM_TYPE];
    if (member?.kind !== "beam" || type?.kind !== "element_type") throw new Error("missing beam or type");
    const owner = source === "instance" ? member : type;
    const changed = { ...owner, values: { ...owner.values, "struct.section": 42 } };
    const current = { ...frame, elements: { ...frame.elements, [owner.id]: changed } };
    const beamToCheck = current.elements.B1;
    if (beamToCheck?.kind !== "beam") throw new Error("missing B1");

    expect(frameOf(current).beams.find((b) => b.id === "B1")?.section).toBeNull();
    expect(STEEL_BEAM_BODY.solids(beamToCheck, { elements: current.elements, floorMm: 0 })).toEqual([]);
    const drawing = STEEL_BEAM_PLAN_GRAPHICS.planGraphics(beamToCheck, {
      elements: current.elements, scale: 100, levelId: "L1", detail: "coarse", drawing: "sheet", lookingUp: false, connectedTo: () => null,
    });
    expect(drawing).toEqual([expect.objectContaining({ form: "line" })]);
    const quantities = measureElement(current.elements, beamToCheck)!.values;
    expect(quantities["qto.length"]).toBeGreaterThan(0);
    expect(quantities["qto.volume"]).toBeUndefined();
    expect(quantities["qto.mass"]).toBeUndefined();
    const precast = { ...beamToCheck, classId: "struct.beam_precast", sectionName: "IT42/24" };
    expect(measureElement({ ...current.elements, B1: precast }, precast)!.values["qto.volume"]).toBeUndefined();
    expect(beamSectionUnresolved(current, beamToCheck)).toMatchObject({ elementIds: ["B1"], message: expect.stringContaining("invalid non-text value") });
  });

  it("prints the unresolved stick and name without inventing a flange width", () => {
    const drawing = STEEL_BEAM_PLAN_GRAPHICS.planGraphics(beam, {
      elements: model.elements, scale: 100, levelId: "L1", detail: "fine", drawing: "sheet", lookingUp: false, connectedTo: () => null,
    });
    expect(drawing?.filter(g => g.form === "line")).toHaveLength(1);
    expect(drawing).toContainEqual(expect.objectContaining({ form: "tag_place", text: "SYNTHETIC-UNKNOWN-260x310" }));
  });

  it("checks a valid imported outline without requiring a matching catalogue name", () => {
    if (beam.kind !== "beam") throw new Error("Expected a beam");
    const own = {
      ...beam, widthMm: 260, depthMm: 310,
      sectionOutline: [{ x: -130, y: 0 }, { x: -130, y: -310 }, { x: 130, y: -310 }, { x: 130, y: 0 }],
    };
    const current = { ...model, elements: { ...model.elements, sample: own } };
    expect(STEEL_BEAM_BODY.solids(own, { elements: current.elements, floorMm: 0 })).toBeNull();
    expect(beamSectionUnresolved(current, own)).toBeNull();
    expect(beamSectionUnresolved(current, { ...own, depthMm: 410 })).not.toBeNull();
    const drawing = STEEL_BEAM_PLAN_GRAPHICS.planGraphics(own, {
      elements: current.elements, scale: 100, levelId: "L1", detail: "fine", drawing: "sheet", lookingUp: false, connectedTo: () => null,
    });
    const lines = drawing?.filter(g => g.form === "line") ?? [];
    expect(lines.map(g => g.a.y)).toEqual([0, 130, -130]);
  });

  it("uses the resolved type depth even when the legacy name is unknown", () => {
    const frame = twoBayFrame({ beamSection: "W14X22" });
    const original = frame.elements.B1;
    if (original?.kind !== "beam") throw new Error("missing B1");
    const member = { ...original, sectionName: "UNKNOWN-LEGACY" };
    const current = { ...frame, elements: { ...frame.elements, B1: member } };
    const shape = STEEL_BEAM_BODY.solids(member, { elements: current.elements, floorMm: 0 })?.[0]?.shape;

    if (shape?.form !== "prisms") throw new Error("expected a wide-flange beam");
    expect(shape.blocks[2]?.z0).toBeCloseTo(-13.7 * 25.4);
    expect(beamSectionUnresolved(current, member)).toBeNull();
  });

  it("checks a W8X10 against its real flange and web thicknesses", () => {
    if (beam.kind !== "beam") throw new Error("missing beam");
    const member = { ...beam, sectionName: "W8X10" };
    const shape = STEEL_BEAM_BODY.solids(member, { elements: { ...model.elements, sample: member }, floorMm: 0 })?.[0]?.shape;
    if (shape?.form !== "prisms") throw new Error("missing steel shape");
    const [top, web, bottom] = shape.blocks;
    if (!top || !web || !bottom) throw new Error("missing steel plates");
    expect(top.z1 - top.z0).toBeCloseTo(0.205 * 25.4, 5);
    expect(bottom.z1 - bottom.z0).toBeCloseTo(0.205 * 25.4, 5);
    const edges = web.outline.map(point => point.y);
    expect(Math.max(...edges) - Math.min(...edges)).toBeCloseTo(0.17 * 25.4, 5);
  });

  it("keeps catalogue sections' normal clash body", () => {
    const known = { ...beam, sectionName: "W14X22" } as BimElement;
    const solids = STEEL_BEAM_BODY.solids(known, { elements: { ...model.elements, sample: known }, floorMm: 0 });
    const shape = solids?.[0]?.shape;
    expect(shape?.form).toBe("prisms");
    if (shape?.form === "prisms") expect(shape.blocks).toHaveLength(3);
    expect(beamSectionUnresolved({ ...model, elements: { ...model.elements, sample: known } }, known)).toBeNull();
  });
});
