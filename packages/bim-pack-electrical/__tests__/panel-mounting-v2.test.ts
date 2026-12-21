/**
 * @jest-environment node
 *
 * Built-in panelboards and switchboards, versions 1 through 3. A coordination run placed
 * `builtin:panelboard-125-208-1ph@1` at 5'-0" and it stood from 5'-11 13/16" to
 * 8'-5 13/16": version 1 drew the enclosure 300 mm above the part's height.
 * It also had no NEC 110.26(E) dedicated space, so a duct over the panel was
 * never flagged. Version 2 mounts by the bottom of the enclosure and carries
 * the overhead space. Version 3 extends the check to the floor and past
 * removable tiles. Existing models retain their versioned definitions.
 */
import { DEDICATED_SPACE_RULE, derivedZonesOfHost, derivedZoneTop, partClearances, localBounds, resolveConnectors, resolveGeometry, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { electricalStarterTypes, supersededElectricalStarterTypes } from "@permitzip/bim-pack-electrical";
import { config, engineFor, FT, linkedBuilding, Model, SUPPLY } from "../../bim-lint/__tests__/fixtures";

const IN = 25.4;
const current = electricalStarterTypes("1.0.0");
const earlier = supersededElectricalStarterTypes("1.0.0");
const find = (list: typeof current, id: string): PartTypeDefinition => {
  const t = list.find((x) => x.id === id);
  if (!t) throw new Error(`no built-in ${id}`);
  return t.definition;
};

const CABINETS = [
  "builtin:panelboard-125-208-1ph",
  "builtin:panelboard-225-480",
  "builtin:panelboard-225-mcb",
  "builtin:panelboard-225-480-mcb",
  "builtin:switchboard-800-480",
] as const;

describe("versioned wall cabinets", () => {
  it.each(CABINETS)("%s@3 is offered and @1 and @2 stay readable", (base) => {
    expect(current.map((t) => t.id)).toContain(`${base}@3`);
    expect(current.map((t) => t.id)).not.toContain(`${base}@2`);
    expect(earlier.map((t) => t.id)).toContain(`${base}@2`);
    expect(current.map((t) => t.id)).not.toContain(`${base}@1`);
    expect(earlier.map((t) => t.id)).toContain(`${base}@1`);
  });

  it.each(CABINETS)("%s@3: the enclosure runs from the insertion height up by the type's height", (base) => {
    const def = find(current, `${base}@3`);
    const box = localBounds(resolveGeometry(def));
    expect(box.min[2]).toBeCloseTo(0, 6);
    expect(box.max[2]).toBeCloseTo(Number(def.typeValues.height), 6);
    // The feeder lands on top of the enclosure.
    expect(resolveConnectors(def).find((c) => c.id === "feeder")?.position[2]).toBeCloseTo(Number(def.typeValues.height), 6);
  });

  it.each(CABINETS)("%s@1 is unchanged: the enclosure 300 mm above the insertion height", (base) => {
    const def = find(earlier, `${base}@1`);
    const box = localBounds(resolveGeometry(def));
    expect(box.min[2]).toBeCloseTo(300, 6);
    expect(def.clearances?.map((z) => z.purpose)).toEqual(["working_space"]);
  });

  it.each(CABINETS)("%s@2 keeps its saved policy and @3 changes only the dedicated space and note", (base) => {
    const v1 = find(earlier, `${base}@1`);
    const v2 = find(earlier, `${base}@2`);
    const v3 = find(current, `${base}@3`);
    expect(v2.symbol).toEqual(v1.symbol);
    expect(v2.typeValues).toEqual(v1.typeValues);
    expect(v2.description).toBe("Mounting height is the bottom of the enclosure above the level; the top is that plus the height. Working space (NEC 110.26(A)) is in front of the door; the dedicated space (110.26(E)(1)(a)) is above the enclosure.");
    expect(v2.clearances).toEqual([v1.clearances?.[0], {
      id: "dedicated_space", name: "Dedicated space above", purpose: "dedicated_space", face: "top", depth: 72 * IN,
      excludes: "foreign_systems", toStructure: true, endsAtSuspendedCeiling: true, cite: "NEC 110.26(E)(1)(a)",
    }]);
    expect(v3).toEqual({ ...v2, description: expect.stringMatching(/bottom of the enclosure.*from the floor/), clearances: [v1.clearances?.[0], {
      id: "dedicated_space", name: "Dedicated space", purpose: "dedicated_space", face: "top", depth: 72 * IN,
      excludes: "foreign_systems", fromFloor: true, depthFromFace: true, toStructure: true, endsAtSuspendedCeiling: false, cite: "NEC 110.26(E)(1)(a)",
    }] });
  });
});

describe("the load center placed at 5'-0\" in a coordination run", () => {
  const id = "builtin:panelboard-125-208-1ph@3";
  const def = find(current, id);
  const DUCT = {
    familyName: "Test duct",
    typeName: "12 x 8 piece",
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 4 * IN], size: [48 * IN, 12 * IN, 8 * IN] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [48 * IN, 12 * IN] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
  } as unknown as PartTypeDefinition;

  function model(ductBottomMm: number): Model {
    const m = new Model();
    m.ok({ type: "place_part", partId: "lp", typeId: id, partType: def, levelId: "lvl-1", position: { x: 20 * FT, y: 20 * FT }, rotationDeg: 0, offsetMm: 5 * FT, mark: "LP-1" });
    // The duct runs along the wall, centred over the panel's 4 in. depth.
    m.ok({ type: "place_part", partId: "duct", typeId: "test:duct@1", partType: DUCT, levelId: "lvl-1", position: { x: 20 * FT, y: 20 * FT + 2 * IN }, rotationDeg: 0, offsetMm: ductBottomMm, mark: "D-1" });
    return m;
  }

  const findings = (m: Model) => engineFor(m.head).check({ config: config({ ruleset: "issue" }) })
    .filter((f) => f.rule === "dedicated-space-intrusion" || f.rule === "clash-hard");

  it("stands from 5'-0\" to 7'-6\", not 300 mm higher", () => {
    const box = localBounds(resolveGeometry(def));
    expect(5 * FT + box.min[2]).toBeCloseTo(5 * FT, 6);
    expect(5 * FT + box.max[2]).toBeCloseTo(7.5 * FT, 6);
  });

  it("a duct 1 ft over it is in its dedicated space", () => {
    const [found, ...rest] = findings(model(8.5 * FT));
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ rule: "dedicated-space-intrusion", elementIds: ["duct", "lp"], severity: "error" });
    expect(found?.message).toMatch(/dedicated space for LP-1/);
  });

  it("keeps one footprint from the floor through the top plus 6 ft on a raised level", () => {
    const m = model(8.5 * FT);
    m.ok({ type: "update_level", levelId: "lvl-1", elevationMm: 11 * FT });
    m.ok({ type: "rotate_elements", ids: ["lp"], angleDeg: 90 });
    const panel = m.head.elements.lp;
    if (panel?.kind !== "part") throw new Error("missing panel");
    const [region] = derivedZonesOfHost(m.head, panel, DEDICATED_SPACE_RULE);
    if (!region) throw new Error("missing derived space");
    const placed = partClearances(m.head, panel).find((z) => z.id === "dedicated_space");
    expect(region.outline).toEqual(placed?.corners);
    expect(region.name).toBe("Dedicated space");
    expect(region.bottomMm).toBeCloseTo(11 * FT, 6);
    expect(region.topMm).toBeCloseTo((11 + 7.5 + 6) * FT, 6);
    expect(derivedZoneTop(region, { suspendedCeilingMm: 20 * FT, structureMm: 23 * FT })).toMatchObject({ endsAt: "structure", topMm: 23 * FT });
    expect(partClearances(m.head, panel).find((z) => z.id === "working_space")?.topMm).toBeCloseTo(11 * FT + 78 * IN, 6);
  });

  it.each([2, 10])("flags a routed duct at %i ft below the cabinet or above removable tiles", (height) => {
    const m = model(15 * FT);
    m.ok({ type: "set_part_clearances", id: "lp", scope: "instance", overrides: { dedicated_space: { suspendedCeilingMm: 9 * FT, structureMm: 12 * FT } } });
    m.duct("sa", SUPPLY, [[0, 20], [30, 20]], height);
    const [hit, ...others] = findings(m);
    expect(others).toEqual([]);
    expect(hit).toMatchObject({ rule: "dedicated-space-intrusion", severity: "error" });
    expect(hit?.message).toMatch(/Supply Air 1 .*dedicated space for LP-1 .*structure.*110\.26/);
    expect(hit?.fix?.hint).not.toMatch(/suspended ceiling/);
  });

  it("checks past a linked ceiling and stops at a lower structural slab", () => {
    const m = model(10 * FT);
    const arch = linkedBuilding();
    const ceiling = { globalId: "tile", name: "Ceiling", ifcClass: "IFCCOVERING", kind: "covering" as const, storey: "LEVEL 01", box: [0, 0, 9 * FT, 60 * FT, 40 * FT, 9.1 * FT] as const };
    const slab = { ...ceiling, globalId: "slab", name: "Deck", ifcClass: "IFCSLAB", kind: "slab" as const, box: [0, 0, 9.5 * FT, 60 * FT, 40 * FT, 9.9 * FT] as const, hull: [0, 0, 60 * FT, 0, 60 * FT, 40 * FT, 0, 40 * FT] };
    const platform = { ...slab, globalId: "platform", name: "Platform", box: [0, 0, FT, 60 * FT, 40 * FT, 1.1 * FT] as const };
    const hits = (withSlab: boolean) => engineFor(m.head, [{ ...arch, elements: [...arch.elements, platform, ceiling, ...(withSlab ? [slab] : [])] }])
      .check({ config: config({ ruleset: "issue" }) }).filter((f) => f.rule === "dedicated-space-intrusion");
    expect(hits(false)).toHaveLength(1);
    expect(hits(true)).toEqual([]);
  });

  it("a duct more than 6 ft above it is not", () => {
    expect(findings(model(7.5 * FT + 6 * FT + 2 * IN))).toEqual([]);
  });
});
