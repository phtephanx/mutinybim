// SPDX-License-Identifier: Apache-2.0
import { insertPartOnRun, OPENING_SHAPE_KEY, OPENING_SILL_KEY, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { roundDamperType } from "@permitzip/bim-library";
import { SHOWCASE_DIFFUSER } from "./showcase-parts";

const IN = 25.4;
const FT = 304.8;
const at = (x: number, y: number) => ({ x: Math.round(x * FT), y: Math.round(y * FT) });
const ceiling = Math.round(9 * FT);
const neck = (partId: string) => ({ kind: "part" as const, partId, connectorId: "neck" });
const round = (inches: number) => ({ shape: "round" as const, diameter: inches * IN });
const riser = at(31, 10.5);
const returnRiser = at(31.2, 12.4);

function floorOpening(center: { x: number; y: number }, widthIn: number, depthIn: number) {
  const w = Math.round(widthIn * IN / 2), d = Math.round(depthIn * IN / 2);
  const corners = [[-w, -d], [w, -d], [w, d], [-w, d]] as const;
  return corners.map(([x, y]) => ({ x: center.x + x, y: center.y + y }));
}

export function showcaseRtuOpenings() {
  return [floorOpening(riser, 16, 16), floorOpening(returnRiser, 14, 14)];
}

export function showcaseCurbOpenings() {
  return [floorOpening(at(47.12, 12.78), 22, 14), floorOpening(at(47.12, 16.85), 20, 14)];
}

/** Coordinate the rated core crossing with the same inline fitting used by mechanical.placeDamper. */
export function showcaseRtuDamper(model: ModelState): readonly Command[] {
  const segment = model.elements["sa-102-s3"];
  const core = model.elements["w-l1-core"];
  if (segment?.kind !== "run_segment" || core?.kind !== "wall") throw new Error("Missing supply crossing at the rated core");
  const damper = roundDamperType("fire", 6 * IN, "supply_air", 0);
  const plan = insertPartOnRun(model, {
    runId: segment.id, atMm: segment.start.x - core.start.x, idPrefix: "sa-102-fd", mark: "FD-1",
    partDefinitionId: damper.typeId, partType: damper.definition,
  });
  if ("refused" in plan) throw new Error(plan.refused);
  return plan;
}

function opening(hostId: string, station: number, height: number, widthIn = 8, heightIn?: number): Command {
  const stationMm = Math.round(station * FT);
  const heightMm = Math.round((heightIn ?? widthIn) * IN);
  return {
    type: "create_hosted", elementId: `air-opening-${hostId}-${stationMm}`, kind: "opening", openingType: "opening", hostId,
    side: 1, s: stationMm, size: { widthMm: Math.round(widthIn * IN), heightMm },
    values: { [OPENING_SILL_KEY]: height - heightMm / 2, ...(heightIn === undefined ? { [OPENING_SHAPE_KEY]: "round" } : {}) },
  };
}

/** Four independently ducted pickups. Studio receives Print's 120 through D106.
 *  Reception supplies 30 through D103 and Loft supplies 50 through D203 to the two WCs. */
export function showcaseReturnDucts(floorHeight: number, grille: { id: string; definition: PartTypeDefinition }): Command[] {
  const variant = (inches: number, typeMark: string) => ({
    typeId: `showcase:return-grille-${inches}@1`,
    definition: { ...grille.definition, typeMark, typeName: `24x24, ${inches}" neck`, typeValues: { ...grille.definition.typeValues, neck_diameter: inches * IN } },
  });
  const ten = variant(10, "RG-2");
  const eight = variant(8, "RG-3");
  const duct = {
    type: "route_run", domain: "duct", levelId: "L1", system: { id: "sys-ra", kind: "return_air", name: "Return Air" },
    insulation: null, fittings: { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 0.75 } } },
  } as const;
  const riserSize = { shape: "rect", width: 12 * IN, height: 10 * IN } as const;
  return [
    { type: "save_part_types", types: [ten, eight] },
    { type: "place_part", partId: "rg-1", typeId: grille.id, levelId: "L1", position: at(45, 25), offsetMm: ceiling, mark: "", values: { airflow: 760, room: "Design Studio 104" } },
    { type: "place_part", partId: "rg-2", typeId: eight.typeId, levelId: "L1", position: at(23.2, 19.2), offsetMm: Math.round(9.5 * FT), mark: "", values: { airflow: 310, room: "Reception 103" } },
    { type: "place_part", partId: "rg-3", typeId: ten.typeId, levelId: "L2", position: at(24, 12.4), offsetMm: Math.round(7.5 * FT), mark: "", values: { airflow: 370, room: "Mezzanine Loft 203" } },
    { type: "place_part", partId: "rg-4", typeId: eight.typeId, levelId: "L2", position: at(15.5, 12.4), offsetMm: Math.round(7.5 * FT), mark: "", values: { airflow: 260, room: "Conference 201" } },
    opening("w-l2-core", 12.4, 2430, 10),
    // A shallow rectangular takeoff keeps the rim on the trunk. Expand to the Studio's 12 in collar.
    {
      ...duct, idPrefix: "ra-studio", size: { shape: "rect", width: 14 * IN, height: 10 * IN }, elevationMm: 3245,
      from: { kind: "run_branch", segmentId: "ra-curb-s3" },
      points: [at(45, 18.7), at(45, 21.5)],
    },
    {
      ...duct, idPrefix: "ra-104", size: round(12), elevationMm: 3245,
      from: { kind: "run_end", elementId: "ra-studio-s1", port: "end" },
      points: [at(45, 25)], to: neck("rg-1"),
    },
    {
      ...duct, idPrefix: "ra-main", size: { shape: "rect", width: 16 * IN, height: 8 * IN }, elevationMm: 3245,
      from: { kind: "run_end", elementId: "ra-curb-s3", port: "end" }, riseStyle: "45",
      points: [{ ...at(40.3, 18.7), elevationMm: 3002 }, at(36.5, 18.7), at(36.5, 12.4), at(26.5, 12.4)],
    },
    {
      ...duct, idPrefix: "ra-103", size: round(8), elevationMm: 3002, riseStyle: "45",
      from: { kind: "run_end", elementId: "ra-main-s5", port: "end" },
      points: [at(23.2, 12.4), { ...at(23.2, 15.5), elevationMm: 3230 }, at(23.2, 19.2)], to: neck("rg-2"),
    },
    {
      ...duct, idPrefix: "ra-riser", size: riserSize, elevationMm: floorHeight,
      from: { kind: "run_branch", segmentId: "ra-main-s5", face: "top" }, points: [returnRiser],
    },
    {
      ...duct, idPrefix: "ra-loft", levelId: "L2", size: riserSize, elevationMm: 2730,
      from: { kind: "run_end", elementId: "ra-riser-s1", port: "end" }, points: [at(21.5, 12.4)],
    },
    {
      ...duct, idPrefix: "ra-203", levelId: "L2", size: round(10),
      from: { kind: "run_branch", segmentId: "ra-loft-s2", face: "bottom" }, points: [at(24, 12.4)], to: neck("rg-3"),
    },
    {
      ...duct, idPrefix: "ra-201", levelId: "L2", size: round(8), elevationMm: 2730, riseStyle: "45",
      from: { kind: "run_end", elementId: "ra-loft-s2", port: "end" },
      points: [{ ...at(20.2, 12.4), elevationMm: 2430 }, { ...at(17.2, 12.4), elevationMm: 2730 }, at(15.5, 12.4)], to: neck("rg-4"),
    },
  ];
}

/** Generic variants of the ceiling symbol with a matching physical collar and connection. */
function diffuser(diameter: number, typeMark: string) {
  const base = SHOWCASE_DIFFUSER.definition;
  const definition: PartTypeDefinition = {
    ...base, typeMark, typeName: `Design diffuser, ${diameter} in neck`,
    description: "Synthetic lay-in ceiling supply diffuser.",
    typeValues: { ...base.typeValues, manufacturer: "Design allowance", model: typeMark, neck_diameter: diameter * IN },
    connectors: base.connectors.map(c => ({ ...c, diameter: diameter * IN })),
    geometry: base.geometry.map(g => g.kind === "cylinder" ? { ...g, radius: diameter * IN / 2 } : g),
  };
  return { typeId: `showcase:design-diffuser-${diameter}@1`, definition };
}

/** Finish the supply after the original four flex outlets are connected to the main. */
export function showcaseRtuBranches(floorHeight: number, plenum: number): Command[] {
  const small = diffuser(6, "SD-2");
  const large = diffuser(10, "SD-3");
  const lower = 3070;
  const loft = 2730;
  const underSteel = 2370;
  const outlet = (partId: string, typeId: string, levelId: string, x: number, y: number, airflow: number, room: string): Command => ({
    type: "place_part", partId, typeId, levelId, position: at(x, y), offsetMm: levelId === "L1" ? ceiling : Math.round(7.5 * FT), mark: "", values: { airflow, room },
  });
  const duct = {
    type: "route_run", domain: "duct", system: { id: "sys-sa", kind: "supply_air", name: "Supply Air" },
    elevationMm: plenum, insulation: null,
    fittings: { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 1 } } },
  } as const;
  const loftDuct = { ...duct, levelId: "L2", elevationMm: loft } as const;
  return [
    { type: "save_part_types", types: [small, large] },
    // The lined trunks cross the Studio partition over D104 below the steel.
    opening("w-l1-studio-div", 10.5, 3048, 22, 12),
    opening("w-l1-studio-div", 12.4, 3002, 18, 10),
    opening("w-l1-core", 10.5, lower),
    opening("w-l1-wet", 12.7, lower),
    opening("w-l1-print-s", 53.8 - 47, lower),
    opening("w-l2-core", 10.5, underSteel, 16, 14),
    opening("w-l2-wet", 5.7, loft),
    outlet("sd-5", small.typeId, "L1", 12.7, 22.5, 120, "Restroom 102"),
    outlet("sd-6", small.typeId, "L1", 53.8, 22.1, 120, "Print / Plotter 105"),
    outlet("sd-7", SHOWCASE_DIFFUSER.id, "L2", 15, 6.5, 260, "Conference 201"),
    outlet("sd-8", small.typeId, "L2", 5.7, 22.8, 100, "Restroom 202"),
    outlet("sd-9", large.typeId, "L2", 25.7, 7.5, 420, "Mezzanine Loft 203"),
    // Continue west of the return, and turn up the east side of the return drop to reach Print.
    {
      ...duct, levelId: "L1", idPrefix: "sa-102", size: round(6),
      from: { kind: "run_end", elementId: "sa-main-s7", port: "end" },
      riseStyle: "45",
      points: [{ ...at(19.8, 10.5), elevationMm: lower }, at(12.7, 10.5), at(12.7, 22.5)], to: neck("sd-5"),
    },
    {
      ...duct, levelId: "L1", idPrefix: "sa-105", size: round(6),
      from: { kind: "run_branch", segmentId: "sa-main-s2" },
      riseStyle: "45",
      points: [at(47.12, 11.7), at(53.8, 11.7), { ...at(53.8, 12.75), elevationMm: lower }, at(53.8, 22.1)], to: neck("sd-6"),
    },
    // 780 CFM rises through the loft along the east wall to the Level 2 plenum.
    {
      ...duct, levelId: "L1", idPrefix: "sa-riser", size: { shape: "rect", width: 14 * IN, height: 12 * IN },
      elevationMm: floorHeight,
      from: { kind: "run_branch", segmentId: "sa-main-s7", face: "top" },
      points: [riser],
    },
    {
      ...loftDuct, idPrefix: "sa-loft", size: { shape: "rect", width: 14 * IN, height: 12 * IN },
      from: { kind: "run_end", elementId: "sa-riser-s1", port: "end" },
      riseStyle: "45",
      points: [{ ...at(21, 10.5), elevationMm: underSteel }, { ...at(17.2, 10.5), elevationMm: loft }, at(13.7, 10.5)],
    },
    {
      ...loftDuct, idPrefix: "sa-201", size: round(8),
      from: { kind: "run_branch", segmentId: "sa-loft-s6" },
      points: [at(15, 10.5), at(15, 6.5)], to: neck("sd-7"),
    },
    {
      ...loftDuct, idPrefix: "sa-202", size: round(6),
      from: { kind: "run_end", elementId: "sa-loft-s6", port: "end" },
      riseStyle: "45",
      points: [
        at(12.4, 10.5), { ...at(12.4, 11.3), elevationMm: underSteel }, at(12.4, 13.3), at(9, 13.3),
        { ...at(9, 15.5), elevationMm: loft }, at(9, 18.5), at(5.7, 18.5), at(5.7, 22.8),
      ], to: neck("sd-8"),
    },
    {
      ...loftDuct, idPrefix: "sa-203", size: round(10),
      from: { kind: "run_branch", segmentId: "sa-loft-s2" },
      points: [at(25.7, 10.5), at(25.7, 7.5)], to: neck("sd-9"),
    },
  ];
}
