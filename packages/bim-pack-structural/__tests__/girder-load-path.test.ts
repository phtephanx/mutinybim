/** @jest-environment node */
import { PackSet, packFieldRegistry, runPackCalc, withPackSet } from "@permitzip/bim-pack";
import { to } from "@permitzip/bim-units";
import { asElementId, asRevision, DEFAULT_SETTINGS, type BimElement, type ModelState, type Vec2 } from "@permitzip/bim-kernel/types";
import { installedFirstPartyPacks } from "@permitzip/bim-pack";
import { beamEndColumn, structuralLoadPath, type LoadPathResult } from "../src";

const FT = 304.8;
const at = (x: number, y: number): Vec2 => ({ x: x * FT, y: y * FT });
const id = asElementId;
const SET = PackSet.create(installedFirstPartyPacks());
const inPack = <T>(fn: () => T): T => withPackSet(SET, fn);
const name = (model: ModelState, key: string): BimElement => {
  const el = model.elements[key];
  if (!el) throw new Error(`Missing ${key}`);
  return el;
};

/**
 * Hand-check frame: two 30 ft columns carry the 30 ft girder. Two 20 ft
 * secondary beams frame into that girder at 10 and 20 ft and have column
 * supports at their far ends. The extra two far-end columns are required for
 * the stated simply-supported secondary spans; all four columns terminate on
 * footings. A 20 × 20 ft one-way roof deck spans across the secondaries.
 * B1 carries a 1,000 lb equipment load 5 ft from its girder end.
 *
 * Per secondary: 10 ft tributary width × 20 ft support length = 200 ft²;
 * roof live = 20 psf × 200 = 4,000 lb; beam dead = 26 plf × 20 = 520 lb.
 * Reactions are 260 lb dead and 2,000 lb live at each end. B1 equipment
 * reactions are 750 lb to the girder and 250 lb to its far column.
 *
 * Girder direct dead = 26 plf × 30 = 780 lb. Incoming point loads are
 * D 260 lb at each station, L 2,000 lb at each station, and E 750 lb at
 * 10 ft. Therefore girder end reactions are D 650/650 lb, L 2,000/2,000 lb,
 * and E 500/250 lb. Total girder reactions are 3,150/2,900 lb; total-load
 * maximum shear is 3,150 lb and maximum moment is 30,200 lb-ft at 10 ft.
 * With E = 29,000 ksi and Ix = 301 in⁴, the independent Euler-Bernoulli
 * closed-form superposition peak is 0.5542685525 in at 14.8222235 ft.
 */
function supportedGirderFrame(): ModelState {
  const elements: BimElement[] = [
    { id: id("ground"), version: 1, authoredRev: {}, kind: "level", name: "Ground", elevationMm: 0 },
    { id: id("roof"), version: 1, authoredRev: {}, kind: "level", name: "Roof", elevationMm: 15 * FT },
  ];
  const column = (key: string, x: number, y: number): BimElement => ({
    id: id(key), version: 1, authoredRev: {}, kind: "column", material: "steel", position: at(x, y), size: { x: 203, y: 203 },
    classId: "struct.column_steel", values: { "struct.section": "W8X31", mark: key },
    placement: { kind: "line", levelId: id("ground"), start: at(x, y), end: at(x, y), startOffsetMm: 0, endOffsetMm: 15 * FT, lateral: "center", vertical: "bottom", topLevelId: id("roof") },
  });
  const footing = (key: string, x: number, y: number): BimElement => ({
    id: id(key), version: 1, authoredRev: {}, kind: "component", category: "footing", typeName: "Pad 5 ft square", position: at(x, y), size: { x: 5 * FT, y: 5 * FT }, rotationDeg: 0,
    classId: "struct.footing_pad", values: { mark: key }, placement: { kind: "point", levelId: id("ground"), position: at(x, y), offsetMm: 0, rotationDeg: 0 },
  });
  elements.push(column("C1", 0, 0), column("C2", 30, 0), column("C3", 10, 20), column("C4", 20, 20));
  elements.push(footing("F1", 0, 0), footing("F2", 30, 0), footing("F3", 10, 20), footing("F4", 20, 20));
  const beam = (key: string, start: Vec2, end: Vec2, values: Readonly<Record<string, unknown>> = {}): BimElement => ({
    id: id(key), version: 1, authoredRev: {}, kind: "beam", sectionName: "W16X26", start, end, classId: "struct.beam_steel",
    values: { "struct.section": "W16X26", "struct.elastic_modulus": 29_000, mark: key, ...values },
    placement: { kind: "line", levelId: id("roof"), start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "top" },
  });
  elements.push(
    beam("G1", at(0, 0), at(30, 0)),
    beam("B1", at(10, 0), at(10, 20), { "struct.start_support": "G1" }),
    beam("B2", at(20, 0), at(20, 20), { "struct.start_support": "G1" }),
  );
  const outline = [at(5, 0), at(25, 0), at(25, 20), at(5, 20)];
  elements.push({
    id: id("DECK"), version: 1, authoredRev: {}, kind: "slab", outline, thickness: 38, classId: "struct.roof_deck",
    values: { "struct.occupancy": "struct.roof_ordinary", mark: "DECK" },
    placement: { kind: "area", levelId: id("roof"), outline, offsetMm: 0, vertical: "top", spanDirectionDeg: 0 },
  });
  const equipmentType = {
    id: id("RTU-T"), version: 1, authoredRev: {}, kind: "part_type" as const, name: "Synthetic RTU",
    definition: { familyName: "Rooftop unit", typeName: "Synthetic", category: "mechanical_equipment" as const, typeParams: [], typeValues: {}, instanceParams: [], connectors: [], geometry: [], symbol: [], tagFields: [], source: { kind: "builtin" as const, libraryVersion: "test" } },
  };
  elements.push(equipmentType);
  elements.push({
    id: id("RTU"), version: 1, authoredRev: {}, kind: "part", typeId: equipmentType.id, levelId: id("roof"), position: at(10, 5), offsetMm: 0,
    rotationDeg: 0, mark: "RTU", values: { weight: 1000 }, host: { kind: "element", elementId: id("B1"), stationMm: 5 * FT },
  });
  return { modelId: "girder-load-path", revision: asRevision(1), elements: Object.fromEntries(elements.map((el) => [el.id, el])), connections: [], settings: DEFAULT_SETTINGS };
}

const resultOf = (model: ModelState) => inPack(() => structuralLoadPath(model));
const byId = <T extends { readonly id: string }>(rows: readonly T[], key: string): T => {
  const row = rows.find((item) => item.id === key);
  if (!row) throw new Error(`Missing result ${key}`);
  return row;
};

type MemberEnd = "start" | "end";

/** A secondary endpoint just outside a girder end, with the nearby girder support column outside the secondary's bearing radius. */
function endpointOvershootFrame(girderEnd: MemberEnd, beamEnd: MemberEnd, overshootMm: number): ModelState {
  const model = supportedGirderFrame();
  const nearColumnId = girderEnd === "start" ? "C1" : "C2";
  const nearFootingId = girderEnd === "start" ? "F1" : "F2";
  const nearColumn = name(model, nearColumnId);
  const nearFooting = name(model, nearFootingId);
  const farColumn = name(model, "C3");
  const farFooting = name(model, "F3");
  const beam = name(model, "B1");
  const equipment = name(model, "RTU");
  if (nearColumn.kind !== "column" || nearColumn.placement?.kind !== "line") throw new Error(`missing placed ${nearColumnId}`);
  if (nearFooting.kind !== "component" || nearFooting.placement?.kind !== "point") throw new Error(`missing placed ${nearFootingId}`);
  if (farColumn.kind !== "column" || farColumn.placement?.kind !== "line") throw new Error("missing placed C3");
  if (farFooting.kind !== "component" || farFooting.placement?.kind !== "point") throw new Error("missing placed F3");
  if (beam.kind !== "beam" || beam.placement?.kind !== "line") throw new Error("missing placed B1");
  if (equipment.kind !== "part") throw new Error("missing RTU");

  const girderEndX = girderEnd === "start" ? 0 : 30 * FT;
  const secondaryX = girderEndX + (girderEnd === "start" ? -overshootMm : overshootMm);
  const endpoint = { x: secondaryX, y: 0 };
  const farEndpoint = { x: secondaryX, y: 20 * FT };
  const beamStart = beamEnd === "start" ? endpoint : farEndpoint;
  const beamEndPoint = beamEnd === "end" ? endpoint : farEndpoint;
  const columnY = 151.49; // The girder endpoint is in range; the 20/26 mm offsets clear the column.
  const nearPosition = { x: girderEndX, y: columnY };
  const farPosition = { x: secondaryX, y: 20 * FT };
  const beamValues = { ...(beam.values ?? {}) };
  delete beamValues["struct.start_support"];
  delete beamValues["struct.end_support"];
  beamValues[`struct.${beamEnd}_support`] = "G1";

  const movedNearColumn: BimElement = { ...nearColumn, position: nearPosition, placement: { ...nearColumn.placement, start: nearPosition, end: nearPosition } };
  const movedNearFooting: BimElement = { ...nearFooting, position: nearPosition, placement: { ...nearFooting.placement, position: nearPosition } };
  const movedFarColumn: BimElement = { ...farColumn, position: farPosition, placement: { ...farColumn.placement, start: farPosition, end: farPosition } };
  const movedFarFooting: BimElement = { ...farFooting, position: farPosition, placement: { ...farFooting.placement, position: farPosition } };
  const movedBeam: BimElement = { ...beam, start: beamStart, end: beamEndPoint, values: beamValues, placement: { ...beam.placement, start: beamStart, end: beamEndPoint } };
  const equipmentStation = 5 * FT;
  const equipmentPosition = { x: secondaryX, y: beamStart.y + (beamEndPoint.y - beamStart.y) * (equipmentStation / (20 * FT)) };
  const movedEquipment: BimElement = { ...equipment, position: equipmentPosition };

  return {
    ...model,
    settings: { ...model.settings, connectorToleranceMm: 25 },
    elements: {
      ...model.elements,
      [nearColumnId]: movedNearColumn,
      [nearFootingId]: movedNearFooting,
      C3: movedFarColumn,
      F3: movedFarFooting,
      B1: movedBeam,
      RTU: movedEquipment,
    },
  };
}

describe("secondary-beam reactions through the existing Structural gravity network", () => {
  it("registers instance support references and the calculated maximum shear with Structural fields", () => {
    const fields = inPack(() => packFieldRegistry(SET));
    expect(fields.field("struct.beam", "start_support")).toMatchObject({ key: "struct.start_support", binding: "instance", writer: { kind: "command", command: "set_element_values", argument: "struct.start_support" } });
    expect(fields.field("struct.beam", "end_support")).toMatchObject({ key: "struct.end_support", binding: "instance", writer: { kind: "command", command: "set_element_values", argument: "struct.end_support" } });
    expect(fields.field("struct.beam", "max_shear")).toMatchObject({ label: "Max shear", kind: "force" });
  });

  it("transfers dead, live and equipment end reactions to the named girder at the correct stations", () => {
    const result = resultOf(supportedGirderFrame());
    const b1 = byId(result.beams, "B1");
    const b2 = byId(result.beams, "B2");
    const girder = byId(result.beams, "G1");
    expect(b1.startSupport).toEqual({ kind: "girder", id: "G1", station: expect.closeTo(10 * FT / 1000, 6) });
    expect(b1.endSupport).toEqual({ kind: "column", id: "C3" });
    expect(b2.startSupport).toEqual({ kind: "girder", id: "G1", station: expect.closeTo(20 * FT / 1000, 6) });
    expect(b1.startReaction.dead / 4.4482216152605).toBeCloseTo(260, 5);
    expect(b1.startReaction.live / 4.4482216152605).toBeCloseTo(2000, 5);
    expect(b1.startReaction.equipment / 4.4482216152605).toBeCloseTo(750, 5);
    expect(b1.endReaction.equipment / 4.4482216152605).toBeCloseTo(250, 5);
    expect(b2.startReaction.equipment).toBe(0);
    expect(girder.pointLoads.map((p) => [p.sourceMemberId, p.sourceEnd, p.loadCase, Math.round(to(p.at, "ft") * 1e6) / 1e6, Math.round(to(p.load, "lbf") * 1e5) / 1e5])).toEqual([
      ["B1", "start", "dead", 10, 260], ["B1", "start", "live", 10, 2000], ["B1", "start", "equipment", 10, 750],
      ["B2", "start", "dead", 20, 260], ["B2", "start", "live", 20, 2000],
    ]);
    expect(girder.startReaction.dead / 4.4482216152605).toBeCloseTo(650, 5);
    expect(girder.endReaction.dead / 4.4482216152605).toBeCloseTo(650, 5);
    expect(girder.startReaction.live / 4.4482216152605).toBeCloseTo(2000, 5);
    expect(girder.endReaction.live / 4.4482216152605).toBeCloseTo(2000, 5);
    expect(girder.startReaction.equipment / 4.4482216152605).toBeCloseTo(500, 5);
    expect(girder.endReaction.equipment / 4.4482216152605).toBeCloseTo(250, 5);
  });

  it("totals through columns and footings without double counting and matches independent equilibrium", () => {
    const result = resultOf(supportedGirderFrame());
    expect(result.problems).toEqual([]);
    expect(byId(result.beams, "G1").maxShear / 4.4482216152605).toBeCloseTo(3150, 5);
    expect(to(byId(result.beams, "G1").maxMoment, "lbf.ft")).toBeCloseTo(30200, 4);
    expect(to(byId(result.beams, "G1").maxMomentAt, "ft")).toBeCloseTo(10, 5);
    const { maxDeflection, maxDeflectionAt } = byId(result.beams, "G1");
    if (maxDeflection === undefined || maxDeflectionAt === undefined) throw new Error("Missing G1 deflection or peak station");
    expect(to(maxDeflection, "in")).toBeCloseTo(0.5542685525, 7);
    expect(to(maxDeflectionAt, "ft")).toBeCloseTo(14.8222235, 6);
    const footings = Object.fromEntries(result.footings.map((f) => [f.id, [to(f.load.dead, "lbf"), to(f.load.live, "lbf"), to(f.load.equipment, "lbf")].map((x) => Math.round(x * 1e5) / 1e5)]));
    expect(footings).toEqual({ F1: [1115, 2000, 500], F2: [1115, 2000, 250], F3: [725, 2000, 250], F4: [725, 2000, 0] });
    const sum = result.footings.reduce((acc, f) => ({ dead: acc.dead + to(f.load.dead, "lbf"), live: acc.live + to(f.load.live, "lbf"), equipment: acc.equipment + to(f.load.equipment, "lbf") }), { dead: 0, live: 0, equipment: 0 });
    expect(sum).toEqual({ dead: expect.closeTo(3680, 6), live: expect.closeTo(8000, 6), equipment: expect.closeTo(1000, 6) });
    expect(result.beams.map((b) => b.id)).toEqual(["B1", "B2", "G1"]);
  });

  it("carries each girder reaction through a pedestal to its pad exactly once", () => {
    const model = supportedGirderFrame();
    const pad = name(model, "F1");
    if (pad.kind !== "component" || pad.placement?.kind !== "point") throw new Error("Expected a placed F1");
    const placement = { ...pad.placement, offsetMm: -2 * FT };
    const pedestal: BimElement = {
      ...pad, id: id("P1"), category: "pedestal", classId: "struct.pedestal", typeName: "Square pier",
      size: { x: 2 * FT, y: 2 * FT }, placement, values: { mark: "P1", "struct.pedestal_height_mm": 2 * FT },
    };
    const result = resultOf({ ...model, elements: { ...model.elements, F1: { ...pad, placement }, P1: pedestal } });
    expect(byId(result.columns, "C1").bearsOn).toEqual({ kind: "pedestal", id: "P1" });
    expect(result.footings).toHaveLength(4);
    expect(result.pedestals).toHaveLength(1);
    for (const { load } of [byId(result.pedestals, "P1"), byId(result.footings, "F1")]) {
      expect(to(load.dead, "lbf")).toBeCloseTo(1115, 5);
      expect(to(load.live, "lbf")).toBeCloseTo(2000, 5);
      expect(to(load.equipment, "lbf")).toBeCloseTo(500, 5);
    }
  });

  it("clamps tolerated secondary connections at either girder end and preserves the projected station", () => {
    for (const { girderEnd, beamEnd } of [{ girderEnd: "start", beamEnd: "end" }, { girderEnd: "end", beamEnd: "start" }] as const) {
      const result = resultOf(endpointOvershootFrame(girderEnd, beamEnd, 20));
      const secondary = byId(result.beams, "B1");
      const girder = byId(result.beams, "G1");
      const support = beamEnd === "start" ? secondary.startSupport : secondary.endSupport;
      const reaction = beamEnd === "start" ? secondary.startReaction : secondary.endReaction;
      const expectedStationMm = girderEnd === "start" ? 0 : 30 * FT;
      const expectedProjectedMm = expectedStationMm + (girderEnd === "start" ? -20 : 20);

      expect(support).toMatchObject({ kind: "girder", id: "G1" });
      if (support?.kind !== "girder") throw new Error(`B1 ${beamEnd} connection was not accepted`);
      expect(to(support.station, "mm")).toBeCloseTo(expectedStationMm, 8);
      if (support.projectedStation === undefined) throw new Error("Missing projected station");
      expect(to(support.projectedStation, "mm")).toBeCloseTo(expectedProjectedMm, 8);
      expect(result.beams.map((beam) => beam.id)).toContain("G1");
      expect(to(girder.uniformDead, "plf")).toBeGreaterThan(0); // The receiving girder's own load remains analyzed.
      expect(result.unsupportedBeamEnds).toEqual([]);
      expect(result.problems).toEqual([]);

      const transferred = girder.pointLoads.filter((point) => point.sourceMemberId === "B1" && point.sourceEnd === beamEnd);
      const deadTransfer = transferred.find((point) => point.loadCase === "dead");
      if (!deadTransfer) throw new Error("Missing dead load transfer");
      expect(to(deadTransfer.at, "mm")).toBeCloseTo(expectedStationMm, 8);
      for (const loadCase of ["dead", "live", "equipment"] as const) {
        const transferTotal = transferred.filter((point) => point.loadCase === loadCase).reduce((sum, point) => sum + point.load, 0);
        expect(transferTotal).toBeCloseTo(reaction[loadCase], 8);
      }

      // Every column in this fixture bears directly on a footing; each load case is conserved through that path.
      for (const loadCase of ["dead", "live", "equipment"] as const) {
        const columnsTotal = result.columns.reduce((sum, column) => sum + column.load[loadCase], 0);
        const footingsTotal = result.footings.reduce((sum, footing) => sum + footing.load[loadCase], 0);
        expect(footingsTotal).toBeCloseTo(columnsTotal, 7);
      }
      expect(result.footings.reduce((sum, footing) => sum + to(footing.load.dead, "lbf"), 0)).toBeCloseTo(3680, 5);
      expect(result.footings.reduce((sum, footing) => sum + to(footing.load.live, "lbf"), 0)).toBeCloseTo(8000, 5);
      expect(result.footings.reduce((sum, footing) => sum + to(footing.load.equipment, "lbf"), 0)).toBeCloseTo(1000, 5);
    }
  });

  it("rejects explicit girder connections beyond tolerance at either endpoint", () => {
    for (const { girderEnd, beamEnd } of [{ girderEnd: "start", beamEnd: "end" }, { girderEnd: "end", beamEnd: "start" }] as const) {
      const result = resultOf(endpointOvershootFrame(girderEnd, beamEnd, 26));
      const secondary = byId(result.beams, "B1");
      const support = beamEnd === "start" ? secondary.startSupport : secondary.endSupport;
      expect(support).toBeNull();
      expect(result.beams.map((beam) => beam.id)).toContain("G1");
      expect(result.problems.some((problem) => problem.includes("does not meet the named girder G1 within the model connector tolerance"))).toBe(true);
      expect(result.unsupportedBeamEnds.some((unsupported) => unsupported.beamId === "B1" && unsupported.end === beamEnd)).toBe(true);
      expect(byId(result.beams, "G1").pointLoads.some((point) => point.sourceMemberId === "B1" && point.sourceEnd === beamEnd)).toBe(false);
    }
  });

  it("counts two explicit end references to one girder as one dependency and transfers both reactions", () => {
    const model = supportedGirderFrame();
    const source = name(model, "B1");
    if (source.kind !== "beam" || source.placement?.kind !== "line") throw new Error("missing placed B1");
    const start = at(10, 0);
    const end = at(20, 0);
    const b3: BimElement = {
      ...source,
      id: id("B3"),
      start,
      end,
      values: { ...source.values, mark: "B3", "struct.start_support": "G1", "struct.end_support": "G1" },
      placement: { ...source.placement, start, end },
    };
    const result = resultOf({ ...model, elements: { ...model.elements, B3: b3 } });
    const secondary = byId(result.beams, "B3");
    const girder = byId(result.beams, "G1");
    expect(secondary.startSupport).toMatchObject({ kind: "girder", id: "G1", station: expect.closeTo(10 * FT / 1000, 6) });
    expect(secondary.endSupport).toMatchObject({ kind: "girder", id: "G1", station: expect.closeTo(20 * FT / 1000, 6) });

    const deadTransfers = girder.pointLoads.filter((point) => point.sourceMemberId === "B3" && point.loadCase === "dead");
    expect(deadTransfers.map((point) => point.sourceEnd).sort()).toEqual(["end", "start"]);
    expect(deadTransfers.reduce((sum, point) => sum + point.load, 0)).toBeCloseTo(secondary.startReaction.dead + secondary.endReaction.dead, 8);
    expect(result.problems).toEqual([]);
  });

  it("transfers a secondary beam between two girders through both actual end reactions", () => {
    const source = supportedGirderFrame();
    const retained = Object.fromEntries(Object.entries(source.elements).filter(([key]) => !["B1", "B2", "C3", "C4", "F3", "F4", "DECK", "RTU", "RTU-T"].includes(key)));
    const supportColumn = (key: string, x: number): BimElement => ({
      id: id(key), version: 1, authoredRev: {}, kind: "column", material: "steel", position: at(x, 30), size: { x: 203, y: 203 },
      classId: "struct.column_steel", values: { "struct.section": "W8X31", mark: key },
      placement: { kind: "line", levelId: id("ground"), start: at(x, 30), end: at(x, 30), startOffsetMm: 0, endOffsetMm: 15 * FT, lateral: "center", vertical: "bottom", topLevelId: id("roof") },
    });
    const supportFooting = (key: string, x: number): BimElement => ({
      id: id(key), version: 1, authoredRev: {}, kind: "component", category: "footing", typeName: "Pad 5 ft square", position: at(x, 30), size: { x: 5 * FT, y: 5 * FT }, rotationDeg: 0,
      classId: "struct.footing_pad", values: { mark: key }, placement: { kind: "point", levelId: id("ground"), position: at(x, 30), offsetMm: 0, rotationDeg: 0 },
    });
    const beam = (key: string, start: Vec2, end: Vec2, values: Readonly<Record<string, unknown>> = {}): BimElement => ({
      id: id(key), version: 1, authoredRev: {}, kind: "beam", sectionName: "W16X26", start, end, classId: "struct.beam_steel",
      values: { "struct.section": "W16X26", "struct.elastic_modulus": 29_000, mark: key, ...values },
      placement: { kind: "line", levelId: id("roof"), start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "top" },
    });
    const changed: ModelState = { ...source, elements: {
      ...retained,
      "C5": supportColumn("C5", 0), "C6": supportColumn("C6", 30),
      "F5": supportFooting("F5", 0), "F6": supportFooting("F6", 30),
      "G2": beam("G2", at(0, 30), at(30, 30)),
      "B3": beam("B3", at(15, 0), at(15, 30), { "struct.start_support": "G1", "struct.end_support": "G2" }),
    } };
    const result = resultOf(changed);
    const secondary = byId(result.beams, "B3");
    expect(secondary.startSupport).toMatchObject({ kind: "girder", id: "G1", station: expect.closeTo(15 * FT / 1000, 6) });
    expect(secondary.endSupport).toMatchObject({ kind: "girder", id: "G2", station: expect.closeTo(15 * FT / 1000, 6) });
    for (const [id, end] of [["G1", "start"], ["G2", "end"]] as const) {
      const girder = byId(result.beams, id);
      expect(girder.pointLoads.filter((point) => point.sourceMemberId === "B3")).toEqual([
        expect.objectContaining({ sourceMemberId: "B3", sourceEnd: end, loadCase: "dead", load: expect.closeTo(390 * 4.4482216152605, 5) }),
      ]);
    }
    expect(result.problems).toEqual([]);
  });

  it("runs as the registered model-aware calculation for scripts", () => {
    const model = supportedGirderFrame();
    const run = inPack(() => runPackCalc(SET, { calc: "struct.gravity_load_path", inputs: {}, model }));
    expect(run.ok).toBe(true);
    if (!run.ok) throw new Error(run.reason);
    const detail = run.run.detail as LoadPathResult;
    expect(detail.beams.map((beam) => beam.id)).toEqual(["B1", "B2", "G1"]);
    expect(detail.problems).toEqual([]);
    expect(run.run.values.find((item) => item.key === "girder_count")?.value).toBe(1);
    expect(run.run.values.find((item) => item.key === "footing_dead_total")?.value).toBeCloseTo(3680, 5);
    expect(run.run.values.find((item) => item.key === "footing_live_total")?.value).toBeCloseTo(8000, 5);
    expect(run.run.values.find((item) => item.key === "footing_equipment_total")?.value).toBeCloseTo(1000, 5);
  });

  it("does not infer support from a geometric crossing without an explicit girder reference", () => {
    const model = supportedGirderFrame();
    const b1 = name(model, "B1");
    if (b1.kind !== "beam") throw new Error("B1 is not a beam");
    const values = { ...(b1.values ?? {}) };
    delete values["struct.start_support"];
    const changed: ModelState = { ...model, elements: { ...model.elements, B1: { ...b1, values } } };
    const result = resultOf(changed);
    expect(byId(result.beams, "B1").startSupport).toBeNull();
    expect(result.problems.some((p) => p.includes("crossing alone is not support"))).toBe(true);
    expect(result.unsupportedBeamEnds.some((e) => e.beamId === "B1" && e.end === "start")).toBe(true);
    expect(byId(result.beams, "G1").pointLoads.some((p) => p.sourceMemberId === "B1")).toBe(false);
  });

  it("refuses a named support at a mismatched elevation or a missing girder", () => {
    const model = supportedGirderFrame();
    const b1 = name(model, "B1");
    if (b1.kind !== "beam" || b1.placement?.kind !== "line") throw new Error("B1 is not a placed beam");
    const elevated: ModelState = { ...model, elements: { ...model.elements, B1: { ...b1, placement: { ...b1.placement, startOffsetMm: 20 } } } };
    const raised = resultOf(elevated);
    expect(byId(raised.beams, "B1").startSupport).toBeNull();
    expect(byId(raised.beams, "B1").endSupport).toMatchObject({ kind: "column", id: "C3" });
    expect(raised.problems.some((p) => p.includes("differ in elevation"))).toBe(true);
    const allowedByProjectTolerance = resultOf({ ...elevated, settings: { ...model.settings, connectorToleranceMm: 25 } });
    expect(byId(allowedByProjectTolerance.beams, "B1").startSupport).toMatchObject({ kind: "girder", id: "G1" });
    expect(allowedByProjectTolerance.problems).toEqual([]);
    const missing: ModelState = { ...model, elements: { ...model.elements, B1: { ...b1, values: { ...b1.values, "struct.start_support": "NO-GIRDER" } } } };
    expect(resultOf(missing).problems.some((p) => p.includes("isn't a placed structural beam or girder"))).toBe(true);
  });

  it("checks the combined gap to the finite girder at the projected station", () => {
    const model = supportedGirderFrame();
    const b1 = name(model, "B1");
    if (b1.kind !== "beam" || b1.placement?.kind !== "line") throw new Error("missing B1");
    const placement = b1.placement;
    const start = { ...b1.start, y: 20 };
    const shifted = (z: number, explicit: boolean) => {
      const values = { ...b1.values };
      if (!explicit) delete values["struct.start_support"];
      return resultOf({
        ...model,
        settings: { ...model.settings, connectorToleranceMm: 25 },
        elements: { ...model.elements, B1: { ...b1, start, values, placement: { ...placement, start, startOffsetMm: z } } },
      });
    };
    // At 20 mm in plan and 15 mm in elevation, the gap is exactly 25 mm.
    expect(byId(shifted(15, true).beams, "B1").startSupport).toMatchObject({ kind: "girder", id: "G1" });
    expect(shifted(15, false).problems.some((p) => p.includes("crossing alone"))).toBe(true);
    // At 20 mm in each direction the 28.28 mm gap exceeds that same limit.
    const outside = shifted(20, true);
    expect(byId(outside.beams, "B1").startSupport).toBeNull();
    expect(byId(outside.beams, "G1").pointLoads.some((p) => p.sourceMemberId === "B1")).toBe(false);
    expect(outside.unsupportedBeamEnds).toContainEqual(expect.objectContaining({ beamId: "B1", end: "start" }));
    expect(shifted(20, false).problems.some((p) => p.includes("crossing alone"))).toBe(false);
  });

  it("reports ambiguous column support instead of selecting one by proximity", () => {
    const model = supportedGirderFrame();
    const duplicate = name(model, "C3");
    if (duplicate.kind !== "column") throw new Error("C3 is not a column");
    const duplicateColumn = { ...duplicate, id: id("C3-DUP"), values: { ...duplicate.values, mark: "C3-DUP" } };
    const changed: ModelState = { ...model, elements: { ...model.elements, "C3-DUP": duplicateColumn } };
    expect(inPack(() => beamEndColumn(model, "B1", "end"))?.id).toBe("C3");
    expect(inPack(() => beamEndColumn(model, "B1", "start"))).toBeNull();
    expect(inPack(() => beamEndColumn(changed, "B1", "end"))).not.toBeNull();
    const result = resultOf(changed);
    expect(byId(result.beams, "B1").endSupport).toBeNull();
    expect(result.problems.some((p) => p.includes("within bearing range of multiple columns"))).toBe(true);
  });

  it("blocks circular beam support dependencies and does not send their loads to footings", () => {
    const model = supportedGirderFrame();
    const make = (key: string, start: Vec2, end: Vec2, target: string): BimElement => ({
      id: id(key), version: 1, authoredRev: {}, kind: "beam", sectionName: "W16X26", start, end, classId: "struct.beam_steel",
      values: { "struct.section": "W16X26", "struct.start_support": target, mark: key },
      placement: { kind: "line", levelId: id("roof"), start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "top" },
    });
    const a = make("CYCLE-A", at(10, 0), at(20, 0), "CYCLE-B");
    const b = make("CYCLE-B", at(10, 0), at(10, 20), "CYCLE-A");
    const changed: ModelState = { ...model, elements: { ...model.elements, "CYCLE-A": a, "CYCLE-B": b } };
    const result = resultOf(changed);
    expect(result.beams.some((beam) => beam.id === "CYCLE-A" || beam.id === "CYCLE-B")).toBe(false);
    expect(result.problems.some((p) => p.includes("circular load path"))).toBe(true);
    expect(result.footings.reduce((total, f) => total + to(f.load.dead, "lbf"), 0)).toBeCloseTo(3680, 6);
  });
});
