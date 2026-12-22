/** @jest-environment node */
import { asElementId, builtinPartType, wallRecessOf, withUpgradePolicy, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { config, engineFor, linkedBuilding, Model } from "./fixtures";

function partition(horizontal = false) {
  const m = new Model();
  withUpgradePolicy(() => true, () => m.ok({
    type: "create_element", elementId: "partition", kind: "wall", levelId: "lvl-1",
    size: { thicknessMm: 120, heightMm: 3000 },
    placement: { kind: "line", start: { x: 0, y: 0 }, end: horizontal ? { x: 4000, y: 0 } : { x: 0, y: 4000 } },
  }));
  return m;
}

function device(width = 60, height = 100, depth = 70): PartTypeDefinition {
  return {
    familyName: "Outlet", typeName: "Test", category: "electrical_device", hosting: "wall_face",
    typeParams: ["width", "height", "depth"].map(name => ({ name: "wall_recess_" + name, label: name, kind: "length", unit: "mm" })),
    typeValues: { wall_recess_width: width, wall_recess_height: height, wall_recess_depth: depth },
    instanceParams: [], connectors: [], tagFields: ["mark"],
    geometry: [
      { kind: "box", center: [0, -35, 0], size: [60, 70, 100] },
      { kind: "box", center: [0, 2, 0], size: [86, 4, 125] },
    ],
    symbol: [{ kind: "rect", center: [0, 0], size: [60, 70] }],
    source: { kind: "script" },
  };
}

function place(m: Model, partType: PartTypeDefinition, side: 1 | -1 = 1, stationMm = 1000, faceOffsetMm = 0, offsetMm = 500) {
  const id = side === 1 ? "front" : "back";
  withUpgradePolicy(() => true, () => m.ok({
    type: "place_part", partId: id, typeId: "type-" + id, partType, levelId: "lvl-1",
    position: { x: 0, y: stationMm }, offsetMm, mark: id,
    host: { kind: "wall_face", elementId: "partition", stationMm, side, faceOffsetMm },
  }));
}

function hard(m: Model, a = "front", b = "partition") {
  return engineFor(m.head).check({ config: config({ ruleset: "issue" }) })
    .some(f => f.rule === "clash-hard" && f.elementIds.includes(asElementId(a)) && f.elementIds.includes(asElementId(b)));
}

describe("one-sided device recess", () => {
  it.each<[string, 1 | -1]>([["duplex", 1], ["gfci", -1]])(
    "checks the %s starter box 60 mm above its insertion without moving the power connector", (name, side) => {
      const type = builtinPartType(`builtin:${name}-receptacle@1`)!.definition;
      const m = partition();
      place(m, type, side, 1000, 0, 450);
      const id = side === 1 ? "front" : "back";
      expect(m.head.elements[id]).toMatchObject({ offsetMm: 450, position: { x: -60 * side, y: 1000 } });
      expect(type.connectors[0]?.position).toEqual([0, -20, 60]);
      expect(type.geometry[0]).toMatchObject({ center: [0, -10, 60], size: [55, 20, 95] });
      expect(hard(m, id)).toBe(false);

      // The top of the box is 107.5 mm above the insertion. An installation
      // 100 mm below the wall top cannot fit, even though its origin does.
      const high = partition();
      place(high, type, side, 1000, 0, 2900);
      expect(hard(high, id)).toBe(true);
    },
  );

  it.each(["switch-single-pole", "switch-three-way", "switch-four-way", "switch-dimmer",
    "receptacle-nema-6-20r", "receptacle-twist-lock", "hardwired-connection"])(
    "keeps the same mounting pocket for %s with the identical body", name => {
      const type = builtinPartType(`builtin:${name}@1`)!.definition;
      const m = partition();
      place(m, type);
      expect(hard(m)).toBe(false);
      const shallow = partition();
      place(shallow, { ...type, typeValues: { ...type.typeValues, wall_recess_depth: 19 } });
      expect(hard(shallow)).toBe(true);
    },
  );

  it("checks a mechanical box below the insertion and rejects a misdeclared centre", () => {
    const d = device();
    const fits = (offset: number) => {
      const m = partition();
      place(m, {
        ...d, category: "mechanical_equipment",
        typeParams: [...d.typeParams, { name: "wall_recess_offset", label: "Centre", kind: "length", unit: "mm" }],
        typeValues: { ...d.typeValues, wall_recess_offset: offset },
        geometry: [{ kind: "box", center: [0, -35, -60], size: [60, 70, 100] }],
      });
      return !hard(m);
    };
    expect(fits(-60)).toBe(true);
    expect(fits(-59)).toBe(false);
  });

  it("does not pass the starter pocket to a replacement body or floor box", () => {
    for (const id of ["builtin:duplex-receptacle-leviton-5362-sw@1", "builtin:floor-receptacle@1"]) {
      expect(wallRecessOf(builtinPartType(id)!.definition)).toBeNull();
    }
  });

  it("checks the inset body on both faces, ignoring proud trim but retaining the box-to-box clash", () => {
    const m = partition();
    place(m, device());
    place(m, device(), -1);
    expect(hard(m)).toBe(false);
    expect(hard(m, "back")).toBe(false);
    expect(hard(m, "front", "back")).toBe(true);
  });

  it.each<[string, PartTypeDefinition]>([
    ["host alone", { ...device(), typeParams: [], typeValues: {} }],
    ["width", device(59)], ["height", device(60, 99)], ["depth", device(60, 100, 69)],
    ["submillimetre overrun", device(60, 100, 69.8)],
    ["through cut", device(60, 100, 120)],
    ["through solid", { ...device(), geometry: [...device().geometry, { kind: "box" as const, center: [0, -130, 0], size: [20, 20, 20] }] }],
  ])("retains the host clash for %s", (_, type) => {
    const m = partition();
    place(m, type);
    expect(hard(m)).toBe(true);
  });

  it.each([[29, 0, 500], [1000, 2, 500], [1000, 0, 2970]])("rejects a recess beyond the face (%i, %i, %i)", (s, out, z) => {
    const m = partition();
    place(m, device(), 1, s, out, z);
    expect(hard(m)).toBe(true);
  });

  it("does not clear an adjacent wall or give a free part the same fit", () => {
    const m = partition();
    place(m, device());
    withUpgradePolicy(() => true, () => {
      m.ok({ type: "create_element", elementId: "other", kind: "wall", levelId: "lvl-1",
        size: { thicknessMm: 100, heightMm: 3000 },
        placement: { kind: "line", start: { x: -1500, y: 1000 }, end: { x: 1500, y: 1000 } },
      });
      m.ok({ type: "place_part", partId: "loose", typeId: "type-front", levelId: "lvl-1",
        position: { x: 0, y: 2000 }, offsetMm: 500, mark: "loose",
      });
    });
    expect(hard(m, "front", "other")).toBe(true);
    expect(hard(m, "loose")).toBe(true);
  });

  it("preserves a conflict with a door jamb even if only the declared pocket runs into it", () => {
    const m = partition();
    withUpgradePolicy(() => true, () => m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", mark: "D1", hostId: "partition", s: 1490, side: 1, size: { widthMm: 900, heightMm: 2000 } }));
    place(m, device(90));
    expect(hard(m)).toBe(true);
  });

  it("ignores a door removed before installation but checks even a temporary overlap", () => {
    const m = partition();
    withUpgradePolicy(() => true, () => {
      m.ok({ type: "set_element_phases", ids: ["partition"], phaseCreated: "phase-existing" });
      m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", mark: "D1", hostId: "partition", s: 1490, side: 1, size: { widthMm: 900, heightMm: 2000 } });
      m.ok({ type: "set_element_phases", ids: ["door"], phaseCreated: "phase-existing", phaseDemolished: "phase-new" });
    });
    place(m, device(90));
    expect(hard(m)).toBe(false);
    m.ok({ type: "set_element_phases", ids: ["door"], phaseCreated: "phase-new", phaseDemolished: "phase-new" });
    expect(hard(m)).toBe(true);
  });
});

describe("native recess at linked wall bounds", () => {
  it.each<[boolean, 1 | -1]>([[false, 1], [true, -1]])(
    "checks a rounded wall in section without clearing the clash (horizontal: %s, side: %i)", (horizontal, side) => {
      const m = partition(horizontal);
      place(m, horizontal ? { ...device(), category: "mechanical_equipment" } : device(), side);
      const walls: [string, number, number][] = [
        // Centre 0.37 mm and width 119.76 mm round independently to 0 and 120.
        ["rounded", -59.51, 60.25],
        ["shifted", -59.48, 60.52],
        ["wider", -60.3, 60.3],
      ];
      const link = { ...linkedBuilding(), elements: walls.map(([globalId, lo, hi]) => ({
        globalId, name: globalId, ifcClass: "IFCWALL", kind: "wall" as const, storey: "Level 1",
        box: horizontal ? [0, lo, 0, 4000, hi, 3000] as const : [lo, 0, 0, hi, 4000, 3000] as const,
      })) };
      const hits = engineFor(m.head, [link]).check({ config: config({ ruleset: "issue", include_linked: true }) })
        .filter(f => f.rule === "clash-hard" && f.linked?.length);
      expect(hits).toHaveLength(3);
      expect(hits.every(f => f.severity === "error")).toBe(true);
      expect(hits.filter(f => f.fix?.hint.includes("in section"))).toEqual([
        expect.objectContaining({ linked: [expect.objectContaining({ globalId: "rounded" })] }),
      ]);
    },
  );

  function findings(part: PartTypeDefinition, side: 1 | -1 = 1) {
    const m = partition();
    place(m, part, side);
    const wall = (globalId: string, box: readonly [number, number, number, number, number, number]) =>
      ({ globalId, name: globalId, ifcClass: "IFCWALL", kind: "wall" as const, storey: "Level 1", box });
    const link = { ...linkedBuilding(), elements: [
      wall("aligned", [-60, 0, 0, 60, 4000, 3000]),
      wall("shifted", [-65, 0, 0, 55, 4000, 3000]),
      wall("crossing", [-2000, 940, 0, 2000, 1060, 3000]),
      wall("end", [-60, 990, 0, 60, 4000, 3000]),
      wall("low", [-60, 0, 0, 60, 4000, 520]),
      { ...wall("skew", [-59.51, 0, 0, 60.25, 4000, 3000]),
        hull: [-59.51, 0, 59.5, 0, 60.25, 4000, -58.76, 4000] },
    ] };
    return engineFor(m.head, [link]).check({ config: config({ ruleset: "issue", include_linked: true }) })
      .filter(f => f.rule === "clash-hard" && f.linked?.length);
  }

  it.each<[1 | -1, PartTypeDefinition]>([[1, device()], [-1, { ...device(), category: "mechanical_equipment" }]])(
    "keeps every hit and advises checking only the aligned wall on side %i", (side, type) => {
      const hits = findings(type, side);
      expect(hits).toHaveLength(6);
      expect(hits.every(f => f.severity === "error")).toBe(true);
      expect(hits.filter(f => f.message.includes("native recess"))).toEqual([
        expect.objectContaining({
          linked: [expect.objectContaining({ globalId: "aligned" })],
          fix: { tool: "bim_run_script", hint: expect.stringContaining("in section") },
        }),
      ]);
    },
  );

  it("gives no fit advice when the declared depth is insufficient", () => {
    const hits = findings(device(60, 100, 69));
    expect(hits).toHaveLength(6);
    expect(hits.some(f => f.message.includes("native recess"))).toBe(false);
  });
});

it("keeps an exact half-inch overlap at the configured tolerance on either wall face", () => {
  for (const side of [1, -1] as const) {
    const m = new Model();
    withUpgradePolicy(() => true, () => m.ok({
      type: "create_element", elementId: "partition", kind: "wall", levelId: "lvl-1",
      size: { thicknessMm: 100, heightMm: 3000 },
      placement: { kind: "line", start: { x: 0, y: 10000 }, end: { x: 4000, y: 10000 } },
    }));
    // Subtracting world coordinates can turn 12.7 mm into 12.70000000000073.
    const base = device();
    const id = side === 1 ? "front" : "back";
    place(m, { ...base, typeParams: [], typeValues: {}, geometry: [
      { kind: "box", center: [0, -6.35, 0], size: [60, 12.7, 3] },
    ] }, side);
    const engine = engineFor(m.head);
    const hardAt = (mm: number) => engine.check({ config: config({ ruleset: "issue", tolerance_in: mm / 25.4 }) })
      .some(f => f.rule === "clash-hard" && f.elementIds.includes(asElementId(id)));
    expect(hardAt(12.699)).toBe(true);
    expect(hardAt(12.7)).toBe(false);
    expect(hardAt(12.701)).toBe(false);
  }
});
