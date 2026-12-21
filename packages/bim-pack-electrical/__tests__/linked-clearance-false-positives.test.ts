/**
 * @jest-environment node
 *
 * A panel's NEC 110.26 working space against a linked IFC model. The link
 * index holds a box and a plan hull per element, not its shape, so two
 * linked elements used to land in the zone that are not obstacles in it:
 *
 * - the consultant's own copy of the same panel ("Eqpt-Panelboard-Surface
 *   Mounted"), drawn where ours is: it is the panel, not something in front
 *   of it, and is left out;
 * - a wall sweep (a brick soldier course) run round the building: its plan
 *   hull is the whole footprint, so it seemed to fill the zone. A linked
 *   element whose hull wraps round the equipment can't be a solid around it,
 *   so the hit is kept as an unverified warning that says why.
 *
 * A linked duct in front of the panel and a linked slab through the zone are
 * still errors.
 */
import { partToWorld, type PartInstance } from "@permitzip/bim-kernel";
import type { LinkedElement, LinkedModelIndex } from "@permitzip/bim-lint";
import { electricalStarterTypes } from "@permitzip/bim-pack-electrical";
import { config, engineFor, FT, Model } from "../../bim-lint/__tests__/fixtures";

const IN = 25.4;
const TYPE = "builtin:panelboard-225-mcb@3";
const def = electricalStarterTypes("1.0.0").find((t) => t.id === TYPE)!.definition;
const W = Number(def.typeValues.width);
const D = Number(def.typeValues.depth);

function panel(): { m: Model; lp: PartInstance } {
  const m = new Model();
  m.ok({ type: "place_part", partId: "lp", typeId: TYPE, partType: def, levelId: "lvl-1", position: { x: 20 * FT, y: 20 * FT }, rotationDeg: 0, offsetMm: 0, mark: "LP-T" });
  return { m, lp: m.head.elements["lp"] as PartInstance };
}

function link(elements: LinkedElement[]): LinkedModelIndex {
  return { modelId: "consultant", label: "Consultant MEP", discipline: "mep", storeys: [], elements };
}

function findings(elements: LinkedElement[], rule = "clearance-intrusion") {
  const { m } = panel();
  return engineFor(m.head, [link(elements)])
    .check({ config: config({ ruleset: "issue" }) })
    .filter((f) => f.rule === rule && f.elementIds.includes("lp"));
}

/** A box in the panel's own frame (mm): x across, y out of the door, z up from the floor. */
function boxAt(lp: PartInstance, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): LinkedElement["box"] {
  const a = partToWorld(lp, { x: x0, y: y0 });
  const b = partToWorld(lp, { x: x1, y: y1 });
  return [Math.min(a.x, b.x), Math.min(a.y, b.y), z0, Math.max(a.x, b.x), Math.max(a.y, b.y), z1];
}

const { lp } = panel();
const square = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

describe("a panel's working space against a linked model", () => {
  it("leaves out the consultant's copy of the same panel", () => {
    const copy: LinkedElement = {
      globalId: "panel-copy", name: "Eqpt-Panelboard-Surface Mounted", ifcClass: "IfcElectricDistributionBoard", kind: "mep", storey: "Level 1",
      // A little larger than ours, standing 4 in. proud of our door and reaching above its top.
      box: boxAt(lp, -W / 2 - IN, -IN, -50, W / 2 + IN, D + 4 * IN, 1500),
    };
    expect(findings([copy])).toEqual([]);
    // Taller than ours too, so it reaches into the dedicated space above.
    expect(findings([copy], "dedicated-space-intrusion")).toEqual([]);
  });

  it("keeps a wall sweep whose plan hull wraps the building as an unverified warning", () => {
    const sweep: LinkedElement = {
      globalId: "sweep", name: "Wall Sweep - Brick Soldier Course", ifcClass: "IfcBuildingElementProxy", kind: "wall", storey: "Level 1",
      box: [0, 0, 0, 60 * FT, 40 * FT, 8 * IN],
      hull: square(0, 0, 60 * FT, 40 * FT),
    };
    const got = findings([sweep]);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ severity: "warning", linked: [expect.objectContaining({ globalId: "sweep" })] });
    expect(got[0]?.message).toMatch(/^Unverified.*wraps the equipment.*Linked bounds overlap LP-T's nec 110\.26 working space by .*Wall Sweep/);
  });

  it("still reports a linked duct in front of the door as an error", () => {
    const duct: LinkedElement = {
      globalId: "duct", name: "Rectangular Duct", ifcClass: "IfcDuctSegment", kind: "mep", storey: "Level 1",
      box: boxAt(lp, -5 * FT, D + 12 * IN, 1200, 5 * FT, D + 24 * IN, 1500),
    };
    expect(findings([duct])).toEqual([expect.objectContaining({ severity: "error", linked: [expect.objectContaining({ globalId: "duct" })] })]);
  });

  it("still reports a linked slab through the zone as an error", () => {
    const mezzanine: LinkedElement = {
      globalId: "mezz", name: "Mezzanine", ifcClass: "IfcSlab", kind: "slab", storey: "Level 1",
      box: [0, 0, 1600, 60 * FT, 40 * FT, 1800],
      hull: square(0, 0, 60 * FT, 40 * FT),
    };
    expect(findings([mezzanine])).toEqual([expect.objectContaining({ severity: "error" })]);
  });
});
