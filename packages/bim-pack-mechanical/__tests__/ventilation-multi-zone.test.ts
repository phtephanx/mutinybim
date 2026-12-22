/**
 * @jest-environment node
 *
 * Issue #305 Part B: Multi-zone ASHRAE 62.1-2019 §6.2.5 / Normative Appendix A
 * and IMC 2021 403.3.1.1.2.3.3 system ventilation efficiency (Ev), required
 * outdoor air intake (Vot), unit capacity comparison + schedule conflict
 * surfacing, model-backed extraction, and calc plugin integration.
 *
 * @mutinybim-bare-kernel: uses `withReader` per test so bare-kernel "not loaded"
 * paths remain testable alongside registered-engine runs.
 */
import { createHash } from "node:crypto";
import { BUILTIN_SPACE_USES, SPACE_USE_LIBRARY_ID, SPACE_USE_RATE_TARGETS, spaceUseCatalog } from "@permitzip/bim-library";
import { CalcRegistry, PERMITZIP_DESIGN_CRITERIA, pinSpaceUse } from "@permitzip/bim-calc";
import {
  asElementId,
  DEFAULT_SETTINGS,
  type BimElement,
  type ModelState,
  type ParamValue,
  type PartInstance,
  type PartTypeElement,
  type Space,
  type Zone,
} from "@permitzip/bim-kernel";
import { definePack, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { to } from "@permitzip/bim-units";
import { mechanicalStarterTypes, VentilationEngine, ventilationReaderContribution } from "../src";
import {
  evaluateMultiZoneSystemFromModel,
  evaluateMultiZoneVentilation,
  type MultiZoneVentilationResult,
} from "../src/calc/ventilation/multi-zone";
import { MULTI_ZONE_VENTILATION_CALCS, ventilationMultiZoneCalc } from "../src/calc/ventilation/multi-zone-plugin";
import { installMechanicalRowsOnly } from "./mechanical-rows";

installMechanicalRowsOnly();

const FT = 304.8;
const L1 = asElementId("L1");
const catalog = spaceUseCatalog().catalog;

function pinned(useId: string) {
  const row = BUILTIN_SPACE_USES.find((u) => u.id === useId);
  if (!row) throw new Error(useId);
  const p = pinSpaceUse(SPACE_USE_LIBRARY_ID, row, SPACE_USE_RATE_TARGETS);
  if (typeof p === "string") throw new Error(p);
  return p;
}

function space(
  id: string,
  number: string,
  name: string,
  xFt: number,
  yFt: number,
  wFt: number,
  dFt: number,
  extra: Partial<Pick<Space, "use" | "occupants">> = {},
): Space {
  return {
    id: asElementId(id),
    kind: "space",
    version: 1,
    authoredRev: {},
    number,
    name,
    levelId: L1,
    bounds: {
      kind: "outline",
      outline: [
        { x: xFt * FT, y: yFt * FT },
        { x: (xFt + wFt) * FT, y: yFt * FT },
        { x: (xFt + wFt) * FT, y: (yFt + dFt) * FT },
        { x: xFt * FT, y: (yFt + dFt) * FT },
      ],
    },
    origin: { kind: "drawn" },
    ...extra,
  };
}

function zone(
  id: string,
  name: string,
  spaceIds: readonly string[],
  servedBy?: string,
  values?: Readonly<Record<string, ParamValue>>,
): Zone {
  return {
    id: asElementId(id),
    kind: "zone",
    version: 1,
    authoredRev: {},
    name,
    purpose: "thermal",
    spaceIds: spaceIds.map(asElementId),
    ...(servedBy ? { servedBy: asElementId(servedBy) } : {}),
    ...(values ? { values } : {}),
  };
}

function part(
  id: string,
  typeId: string,
  mark: string,
  xFt: number,
  yFt: number,
  values: Readonly<Record<string, ParamValue>> = {},
): PartInstance {
  return {
    id: asElementId(id),
    kind: "part",
    version: 1,
    authoredRev: {},
    typeId: asElementId(typeId),
    levelId: L1,
    position: { x: xFt * FT, y: yFt * FT },
    offsetMm: 0,
    rotationDeg: 0,
    mark,
    values,
  };
}

function starterPartType(starterId: string, elementId: string): PartTypeElement {
  const found = mechanicalStarterTypes("1.0.0").find((e) => e.id === starterId);
  if (!found) throw new Error(`Missing starter type: ${starterId}`);
  return {
    id: asElementId(elementId),
    kind: "part_type",
    version: 1,
    authoredRev: {},
    definition: found.definition,
  };
}

function model(els: readonly BimElement[]): ModelState {
  const level: BimElement = { id: L1, kind: "level", version: 1, authoredRev: {}, name: "Level 1", elevationMm: 0 };
  const elements: Record<string, BimElement> = { [L1]: level };
  for (const el of els) elements[el.id] = el;
  return { modelId: "multi-zone-test", revision: 0 as ModelState["revision"], elements, connections: [], settings: DEFAULT_SETTINGS };
}

function withReader<R>(engine: VentilationEngine, fn: () => R): R {
  return withPackSet(
    PackSet.create([definePack({ id: "vent_mz_test", name: "Ventilation MZ test", version: "1.0.0", kernel: "^1.3.0" }, [ventilationReaderContribution(engine)])]),
    fn,
  );
}

describe("evaluateMultiZoneVentilation — classic ASHRAE 62.1-2019 3-zone AHU", () => {
  it("computes exact Zpz, Xs, critical zone, Ev, and Vot = Vou / Ev on a 3-zone AHU", () => {
    const r = evaluateMultiZoneVentilation({
      systemLabel: "AHU-1",
      standard: "ashrae_62_1",
      method: "appendix_a",
      zones: [
        { zoneId: "z-conf", name: "Conference", vozCfm: 300, primaryAirflowVpzCfm: 600 },
        { zoneId: "z-office", name: "Open Office", vozCfm: 200, primaryAirflowVpzCfm: 1000 },
        { zoneId: "z-corridor", name: "Corridor", vozCfm: 100, primaryAirflowVpzCfm: 400 },
      ],
      unitOutdoorAirCfm: 800,
    });

    // Vou = 600, Vps = 2000, Xs = 0.30.
    // Conference: Zpz = 0.50, Evz = 1 + 0.30 - 0.50 = 0.80 (critical).
    // Open Office: Zpz = 0.20, Evz = 1.10. Corridor: Zpz = 0.25, Evz = 1.05.
    // Ev = 0.80, Vot = 600 / 0.80 = 750 cfm.
    expect(r.isSingleZone).toBe(false);
    expect(r.vouCfm).toBeCloseTo(600, 6);
    expect(to(r.vou, "cfm")).toBeCloseTo(600, 6);
    expect(r.vpsCfm).toBeCloseTo(2000, 6);
    expect(to(r.vps, "cfm")).toBeCloseTo(2000, 6);
    expect(r.xs).toBeCloseTo(0.3, 6);
    expect(r.criticalZoneId).toBe("z-conf");
    expect(r.criticalZoneName).toBe("Conference");
    expect(r.ev).toBeCloseTo(0.8, 6);
    expect(r.votCfm).toBeCloseTo(750, 6);
    expect(r.vot).not.toBeNull();
    expect(to(r.vot!, "cfm")).toBeCloseTo(750, 6);
    expect(r.unitComparison).toBe("meets");
    expect(r.unitMarginCfm).toBeCloseTo(50, 6);
    expect(r.conflicts).toEqual([]);
    expect(r.issues).toEqual([]);

    const conf = r.zones.find((z) => z.zoneId === "z-conf");
    const office = r.zones.find((z) => z.zoneId === "z-office");
    const corridor = r.zones.find((z) => z.zoneId === "z-corridor");
    expect(conf).toMatchObject({ zpz: 0.5, evz: 0.8, isCritical: true, fa: 1, fb: 1, fc: 1 });
    expect(office).toMatchObject({ zpz: 0.2, evz: 1.1, isCritical: false });
    expect(corridor).toMatchObject({ zpz: 0.25, evz: 1.05, isCritical: false });
  });

  it("applies exact Equation 6-6 Vou = D·Σ(Rp·Pz) + Σ(Ra·Az) with occupant diversity D < 1", () => {
    const r = evaluateMultiZoneVentilation({
      systemLabel: "VAV-1",
      occupantDiversityD: 0.75,
      systemPrimaryAirflowVpsCfm: 1800,
      zones: [
        { zoneId: "z1", name: "Conference", rpPzCfm: 200, raAzCfm: 60, vozCfm: 260, primaryAirflowVpzCfm: 650 },
        { zoneId: "z2", name: "Offices", rpPzCfm: 200, raAzCfm: 140, vozCfm: 340, primaryAirflowVpzCfm: 1350 },
      ],
    });

    // Vou = 0.75 * (200 + 200) + (60 + 140) = 300 + 200 = 500 cfm.
    // Vps = 1800 (block load < sum Vpz 2000), Xs = 500 / 1800 = 0.277778.
    // z1: Zpz = 260 / 650 = 0.40, Evz = 1 + 0.277778 - 0.40 = 0.877778 (critical).
    // Vot = 500 / (1 + 500/1800 - 0.4) = 500 / 0.877778 = 569.620253 cfm.
    expect(r.vouCfm).toBeCloseTo(500, 6);
    expect(r.sumVpzCfm).toBeCloseTo(2000, 6);
    expect(r.vpsCfm).toBeCloseTo(1800, 6);
    expect(r.xs).toBeCloseTo(500 / 1800, 5);
    expect(r.ev).toBeCloseTo(1 + 500 / 1800 - 0.4, 5);
    expect(r.votCfm).toBeCloseTo(500 / (1 + 500 / 1800 - 0.4), 3);
    expect(r.steps[0]?.detail).toMatch(/Vou = D × Σ\(Rp·Pz\) \+ Σ\(Ra·Az\)/);
  });

  it("warns under simplified method when Zpz > 0.55 and tie-breaks critical zone deterministically", () => {
    const r = evaluateMultiZoneVentilation({
      standard: "imc",
      method: "simplified",
      zones: [
        { zoneId: "z-b", name: "Zone B", vozCfm: 300, primaryAirflowVpzCfm: 500 }, // Zpz = 0.60
        { zoneId: "z-a", name: "Zone A", vozCfm: 300, primaryAirflowVpzCfm: 500 }, // Zpz = 0.60 (tie -> z-a wins)
        { zoneId: "z-c", name: "Zone C", vozCfm: 100, primaryAirflowVpzCfm: 1000 }, // Zpz = 0.10
      ],
    });

    // Vou = 700, Vps = 2000, Xs = 0.35, Evz(A)=Evz(B)=0.75 -> tie broken by zoneId ("z-a" < "z-b").
    expect(r.criticalZoneId).toBe("z-a");
    expect(r.ev).toBeCloseTo(0.75, 6);
    expect(r.votCfm).toBeCloseTo(700 / 0.75, 4);
    expect(r.issues.some((i) => i.severity === "warning" && /exceeds 0\.55/.test(i.message))).toBe(true);
    expect(r.standardLabel).toBe("IMC 2021");
  });
});

describe("evaluateMultiZoneVentilation — Normative Appendix A secondary recirculation", () => {
  it("evaluates fan-powered VAV / transfer air (Ep < 1, Er > 0) against mass-balance exact values", () => {
    // Zone 1 (critical, fan-powered VAV box): Voz = 100, Vpz = 250, Vdz = 500 (Ep = 0.5),
    // Er = 0.5 (50% plenum return, 50% local recirculation), Ez = 1.0.
    // Zone 2 (normal VAV): Voz = 100, Vpz = 750, Ep = 1, Er = 0, Ez = 1.0.
    // System: Vou = 200, Vps = 1000, Xs = 0.20.
    // Zone 1: Zpz = 0.40, Zdz = 0.20, Fa = 0.5 + 0.5*0.5 = 0.75, Fb = 0.5, Fc = 1.0.
    // Evz1 = (0.75 + 0.20*0.5 - 0.20*1.0) / 0.75 = 0.65 / 0.75 = 13/15 = 0.866667.
    // (Compare with Er = 0: Evz1 = 0.80 — plenum return raises Evz by reclaiming unused OA.)
    const withPlenum = evaluateMultiZoneVentilation({
      systemLabel: "AHU-FPB",
      method: "appendix_a",
      zones: [
        {
          zoneId: "z-fpb",
          name: "Fan-Powered Perimeter",
          vozCfm: 100,
          primaryAirflowVpzCfm: 250,
          dischargeAirflowVdzCfm: 500,
          primaryAirFractionEp: 0.5,
          localRecirculationEr: 0.5,
          ez: 1.0,
        },
        {
          zoneId: "z-int",
          name: "Interior",
          vozCfm: 100,
          primaryAirflowVpzCfm: 750,
        },
      ],
    });

    expect(withPlenum.xs).toBeCloseTo(0.2, 6);
    expect(withPlenum.criticalZoneId).toBe("z-fpb");
    const fpb = withPlenum.zones[0]!;
    expect(fpb.zpz).toBeCloseTo(0.4, 6);
    expect(fpb.zdz).toBeCloseTo(0.2, 6);
    expect(fpb.fa).toBeCloseTo(0.75, 6);
    expect(fpb.fb).toBeCloseTo(0.5, 6);
    expect(fpb.fc).toBeCloseTo(1.0, 6);
    expect(fpb.evz).toBeCloseTo(13 / 15, 5);
    expect(withPlenum.ev).toBeCloseTo(13 / 15, 5);
    expect(withPlenum.votCfm).toBeCloseTo(200 / (13 / 15), 4);

    // Same box with local recirculation only (Er = 0) and warm ceiling supply (Ez = 0.8):
    // Vbz1 = 80, Voz1 = 100 (Ez = 0.8); Vbz2 = 120, Voz2 = 120 (Ez = 1.0) -> Vou = 200, Vps = 1000, Xs = 0.20.
    // Fa = 0.5, Fb = 0.5, Fc = 1 - (1 - 0.8)*(1 - 0)*(1 - 0.5) = 0.9.
    // Evz1 = (0.5 + 0.2*0.5 - 0.2*0.9) / 0.5 = 0.42 / 0.5 = 0.84.
    const localWarm = evaluateMultiZoneVentilation({
      method: "appendix_a",
      zones: [
        {
          zoneId: "z-fpb",
          name: "Warm Perimeter",
          vozCfm: 100,
          ez: 0.8,
          primaryAirflowVpzCfm: 250,
          dischargeAirflowVdzCfm: 500,
          localRecirculationEr: 0,
        },
        {
          zoneId: "z-int",
          name: "Interior",
          vozCfm: 120,
          ez: 1.0,
          primaryAirflowVpzCfm: 750,
        },
      ],
    });
    expect(localWarm.vouCfm).toBeCloseTo(200, 6);
    expect(localWarm.zones[0]?.primaryAirFractionEp).toBeCloseTo(0.5, 6);
    expect(localWarm.zones[0]?.fc).toBeCloseTo(0.9, 6);
    expect(localWarm.zones[0]?.evz).toBeCloseTo(0.84, 6);
    expect(localWarm.votCfm).toBeCloseTo(200 / 0.84, 4);
  });
});

describe("Station 9-style ERV feeding heat-pump zones + unit capacity & conflict surfacing", () => {
  it("evaluates ERV-1 across multiple heat-pump zones and surfaces commanded OA < stated minimum OA conflict", () => {
    // ERV-1 feeds 3 heat-pump zones: primary ventilation air delivered to each HP return.
    // Dayroom/Training (high OA density) is critical.
    // Unit commanded at 1,500 CFM while equipment schedule states 1,600 CFM minimum OA!
    const r = evaluateMultiZoneVentilation({
      systemLabel: "ERV-1",
      standard: "ashrae_62_1",
      method: "appendix_a",
      unitOutdoorAirCfm: 1500,
      unitMinOutdoorAirCfm: 1600,
      unitExhaustCfm: 1500,
      zones: [
        {
          zoneId: "hp-1",
          name: "HP-1 Training & Dayroom",
          vozCfm: 560,
          primaryAirflowVpzCfm: 800,
          dischargeAirflowVdzCfm: 2000,
          localRecirculationEr: 0,
        },
        {
          zoneId: "hp-2",
          name: "HP-2 Bunk Rooms",
          vozCfm: 420,
          primaryAirflowVpzCfm: 800,
          dischargeAirflowVdzCfm: 1600,
          localRecirculationEr: 0,
        },
        {
          zoneId: "hp-3",
          name: "HP-3 Admin & Watch Office",
          vozCfm: 220,
          primaryAirflowVpzCfm: 800,
          dischargeAirflowVdzCfm: 1600,
          localRecirculationEr: 0,
        },
      ],
    });

    // Vou = 560 + 420 + 220 = 1200, Vps = 2400, Xs = 0.50.
    // HP-1: Zpz = 560/800 = 0.70, Ep = 0.4, Er = 0, Ez = 1 -> Evz = 1 + 0.50 - 0.70 = 0.80.
    // Ev = 0.80, Vot = 1200 / 0.80 = 1500 cfm.
    // Let's also check when Voz is slightly higher so 1500 is SHORT while 1600 MEETS!
    expect(r.vouCfm).toBeCloseTo(1200, 6);
    expect(r.vpsCfm).toBeCloseTo(2400, 6);
    expect(r.xs).toBeCloseTo(0.5, 6);
    expect(r.criticalZoneId).toBe("hp-1");
    expect(r.ev).toBeCloseTo(0.8, 6);
    expect(r.votCfm).toBeCloseTo(1500, 6);
    expect(r.unitComparison).toBe("meets");
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatch(/1,500 cfm.*below.*1,600 cfm/i);
    expect(r.issues.some((i) => i.severity === "warning" && /resolve the schedule conflict/i.test(i.message))).toBe(true);

    // Higher critical zone load -> Vot = 1,560 cfm: commanded 1,500 is SHORT while stated min 1,600 MEETS!
    const shortConflict = evaluateMultiZoneVentilation({
      systemLabel: "ERV-1",
      unitOutdoorAirCfm: 1500,
      unitMinOutdoorAirCfm: 1600,
      unitExhaustCfm: 1450,
      zones: [
        { zoneId: "hp-1", name: "HP-1 Training & Dayroom", vozCfm: 600, primaryAirflowVpzCfm: 800, dischargeAirflowVdzCfm: 2000 },
        { zoneId: "hp-2", name: "HP-2 Bunk Rooms", vozCfm: 420, primaryAirflowVpzCfm: 800, dischargeAirflowVdzCfm: 1600 },
        { zoneId: "hp-3", name: "HP-3 Admin & Watch Office", vozCfm: 180, primaryAirflowVpzCfm: 800, dischargeAirflowVdzCfm: 1600 },
      ],
    });
    // Vou = 1200, Vps = 2400, Xs = 0.50; HP-1 Zpz = 0.75 -> Ev = 0.75 -> Vot = 1200 / 0.75 = 1600 cfm.
    expect(shortConflict.ev).toBeCloseTo(0.75, 6);
    expect(shortConflict.votCfm).toBeCloseTo(1600, 6);
    expect(shortConflict.unitComparison).toBe("short");
    expect(shortConflict.unitMarginCfm).toBeCloseTo(-100, 6);
    expect(shortConflict.conflicts).toHaveLength(1);
    expect(shortConflict.conflicts[0]).toMatch(/short of Vot 1,600 cfm.*stated minimum 1,600 cfm meets Vot/i);
    expect(shortConflict.issues.some((i) => i.severity === "warning" && /short of required Vot/i.test(i.message))).toBe(true);
  });
});

describe("single-zone special case and invalid input guards", () => {
  it("treats a single-zone system as Ev = 1.0 and Vot = Voz", () => {
    const r = evaluateMultiZoneVentilation({
      systemLabel: "RTU-Single",
      unitOutdoorAirCfm: 450,
      zones: [{ zoneId: "z-only", name: "Retail Sales", vozCfm: 400, ez: 0.8, primaryAirflowVpzCfm: 1600 }],
    });

    expect(r.isSingleZone).toBe(true);
    expect(r.ev).toBe(1);
    expect(r.votCfm).toBeCloseTo(400, 6);
    expect(to(r.vot!, "cfm")).toBeCloseTo(400, 6);
    expect(r.criticalZoneId).toBe("z-only");
    expect(r.unitComparison).toBe("meets");
    expect(r.issues).toEqual([]);
  });

  it("rejects Zpz > 1 with an error issue and sets votCfm = null rather than returning negative airflow", () => {
    const r = evaluateMultiZoneVentilation({
      systemLabel: "AHU-Bad",
      zones: [
        { zoneId: "z1", name: "Overloaded Room", vozCfm: 600, primaryAirflowVpzCfm: 500 }, // Zpz = 1.2 > 1
        { zoneId: "z2", name: "Office", vozCfm: 100, primaryAirflowVpzCfm: 1000 },
      ],
    });

    expect(r.votCfm).toBeNull();
    expect(r.vot).toBeNull();
    expect(r.unitComparison).toBe("unknown");
    expect(r.issues.some((i) => i.severity === "error" && /Zpz = 1\.200 exceeds 1\.0/.test(i.message))).toBe(true);
  });

  it("rejects invalid occupant diversity D outside (0, 1]", () => {
    const r = evaluateMultiZoneVentilation({
      occupantDiversityD: 1.25,
      zones: [
        { zoneId: "z1", name: "A", vozCfm: 100, primaryAirflowVpzCfm: 500 },
        { zoneId: "z2", name: "B", vozCfm: 100, primaryAirflowVpzCfm: 500 },
      ],
    });
    expect(r.votCfm).toBeNull();
    expect(r.issues.some((i) => i.severity === "error" && /Occupant diversity D/.test(i.message))).toBe(true);
  });
});

describe("evaluateMultiZoneSystemFromModel & ventilationMultiZoneCalc end-to-end", () => {
  // Dining: 40×25 = 1,000 ft², 70 people -> Vbz = Voz = 705 cfm (both IMC & ASHRAE 62.1).
  // Kitchen: 25×20 = 500 ft², 10 people -> Vbz = Voz = 135 cfm (both IMC & ASHRAE 62.1).
  const dining = () => space("sp-dining", "101", "Dining", 0, 0, 40, 25, { use: pinned("restaurant_dining") });
  const kitchen = () => space("sp-kitchen", "102", "Kitchen", 50, 0, 25, 20, { use: pinned("kitchen_cooking") });

  it("reads served zones, space Voz, supply airflows (from zone values AND supply air_terminals), and unit OA from the model", () => {
    const supplyDiffType = starterPartType("builtin:supply-diffuser-24@1", "type-sd");
    const returnGrilleType = starterPartType("builtin:return-grille-24@1", "type-rg");
    const rtuType = starterPartType("builtin:rtu-5-ton@3", "type-rtu");

    // Dining zone gets Vpz = 1,200 cfm from two 600 cfm supply diffusers inside sp-dining
    // (a 500 cfm return grille in the same space must NOT be counted as supply!).
    // Kitchen zone gets Vpz = 800 cfm from zone.values.supply_cfm.
    const m = model([
      supplyDiffType,
      returnGrilleType,
      rtuType,
      dining(),
      kitchen(),
      zone("z-dining", "Zone 1 Dining", ["sp-dining"], "rtu-1"),
      zone("z-kitchen", "Zone 2 Kitchen", ["sp-kitchen"], "rtu-1", { supply_cfm: 800 }),
      part("sd-1", "type-sd", "SD-1", 10, 10, { airflow: 600 }),
      part("sd-2", "type-sd", "SD-2", 30, 10, { airflow: 600 }),
      part("rg-1", "type-rg", "RG-1", 20, 10, { airflow: 500 }),
      part("rtu-1", "type-rtu", "RTU-1", -10, 0, { outdoor_cfm: 1000, min_outdoor_cfm: 1100 }),
    ]);

    const engine = new VentilationEngine({ uses: catalog });
    const r = evaluateMultiZoneSystemFromModel(m.elements, asElementId("rtu-1"), {
      engine,
      standard: "ashrae_62_1",
    });

    // Dining: Voz = 705, Vpz = 1200 -> Zpz = 0.5875.
    // Kitchen: Voz = 135, Vpz = 800 -> Zpz = 0.16875.
    // Vou = 840, Vps = 2000, Xs = 0.42.
    // Dining Evz = 1 + 0.42 - 0.5875 = 0.8325 (critical).
    // Vot = 840 / 0.8325 = 1009.009009 cfm.
    // RTU-1 has outdoor_cfm = 1000 (< 1009.01 -> SHORT) and min_outdoor_cfm = 1100 (conflict!).
    expect(r.systemLabel).toBe("RTU-1");
    expect(r.vouCfm).toBeCloseTo(840, 6);
    expect(r.vpsCfm).toBeCloseTo(2000, 6);
    expect(r.xs).toBeCloseTo(0.42, 6);
    expect(r.criticalZoneId).toBe("z-dining");
    expect(r.ev).toBeCloseTo(0.8325, 6);
    expect(r.votCfm).toBeCloseTo(840 / 0.8325, 4);
    expect(r.unitOutdoorAirCfm).toBe(1000);
    expect(r.unitMinOutdoorAirCfm).toBe(1100);
    expect(r.unitComparison).toBe("short");
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatch(/1,000 cfm.*below.*1,100 cfm/);
  });

  it("runs ventilationMultiZoneCalc through CalcRegistry in both model mode (unit_id) and standalone mode (zones)", () => {
    const m = model([
      dining(),
      kitchen(),
      zone("z-dining", "Zone 1 Dining", ["sp-dining"], "rtu-1", { primary_airflow_cfm: 1200 }),
      zone("z-kitchen", "Zone 2 Kitchen", ["sp-kitchen"], "rtu-1", { primary_airflow_cfm: 800 }),
      part("rtu-1", "type-rtu", "RTU-1", -10, 0, { outdoor_cfm: 1100 }),
    ]);

    expect(MULTI_ZONE_VENTILATION_CALCS).toContain(ventilationMultiZoneCalc);
    expect(ventilationMultiZoneCalc.info.id).toBe("mech.ventilation_multi_zone");
    expect(ventilationMultiZoneCalc.info.needsModel).toBe(true);

    const registry = new CalcRegistry().register(ventilationMultiZoneCalc);

    // Model mode via registered ventilation reader.
    withReader(new VentilationEngine({ uses: catalog }), () => {
      const source = JSON.stringify(m);
      const sourceHash = createHash("sha256").update(source).digest("hex");
      const request = {
        calc: "mech.ventilation_multi_zone",
        inputs: { unit_id: "rtu-1", standard: "ashrae_62_1" },
        model: m,
        modelKey: sourceHash,
      };
      const a = registry.run(request);
      if (!a.ok) throw new Error(a.reason);
      expect(a.run.values.find((v) => v.key === "ev")?.value).toBeCloseTo(0.8325, 4);
      expect(a.run.values.find((v) => v.key === "vot_cfm")?.value).toBeCloseTo(1009.01, 2);
      expect(a.run.values.find((v) => v.key === "critical_zone")?.value).toBe("Zone 1 Dining");
      expect(a.run.values.find((v) => v.key === "unit_comparison")?.value).toBe("meets");
      expect(a.run.citations.length).toBeGreaterThan(0);

      // Test-only receipt pairs the archived calculation with exact source
      // bytes. A production CalcRun does not store those bytes or revision.
      const observed = {
        source: { bytes: source, sha256: sourceHash, id: m.modelId, revision: m.revision },
        run: a.run,
      };
      const receipt: typeof observed = JSON.parse(JSON.stringify(observed));
      expect(createHash("sha256").update(receipt.source.bytes).digest("hex")).toBe(receipt.source.sha256);
      expect(receipt.run.calc).toMatchObject({
        id: "mech.ventilation_multi_zone",
        version: ventilationMultiZoneCalc.info.version,
      });
      expect(receipt.run.inputs).toEqual({
        unit_id: "rtu-1", standard: "ashrae_62_1", method: "appendix_a", occupant_diversity_d: 1,
      });
      const detail = receipt.run.detail as MultiZoneVentilationResult;
      expect(detail.unitOutdoorAirCfm).toBe(1100);
      expect(receipt.run.values.find((v) => v.key === "vot_cfm")?.unit).toBe("cfm");
      // Known fixture load is 840 cfm. The reported signed margin retains
      // the comparison, not just the pass label or rounded display value.
      expect(detail.unitMarginCfm).toBeCloseTo(1100 - 840 / 0.8325, 5);

      const replayModel: ModelState = JSON.parse(receipt.source.bytes);
      expect(replayModel.modelId).toBe(receipt.source.id);
      expect(replayModel.revision).toBe(receipt.source.revision);
      const b = registry.run({ ...request, model: replayModel, modelKey: receipt.source.sha256 });
      expect(b.ok && b.run).toEqual(receipt.run);

      const newerModel = { ...replayModel, revision: (replayModel.revision + 1) as ModelState["revision"] };
      const newer = registry.run({ ...request, model: newerModel, modelKey: receipt.source.sha256 });
      if (!newer.ok) throw new Error(newer.reason);
      expect(newer.run.values).toEqual(receipt.run.values);
      expect(newer.run.runKey).not.toBe(receipt.run.runKey);
      const noPin = registry.run({ ...request, modelKey: undefined });
      if (!noPin.ok) throw new Error(noPin.reason);
      expect(noPin.run.values).toEqual(receipt.run.values);
      expect(noPin.run.runKey).not.toBe(receipt.run.runKey);
    });

    // Standalone mode: explicit zones without unit_id (works even with no ventilation reader loaded and model: null via execute).
    const standalone = ventilationMultiZoneCalc.execute(
      {
        system_label: "AHU-Standalone",
        standard: "ashrae_62_1",
        method: "appendix_a",
        unit_outdoor_air_cfm: 750,
        zones: [
          { zone_id: "z1", name: "Conference", voz_cfm: 300, primary_airflow_vpz_cfm: 600 },
          { zone_id: "z2", name: "Office", voz_cfm: 200, primary_airflow_vpz_cfm: 1000 },
          { zone_id: "z3", name: "Corridor", voz_cfm: 100, primary_airflow_vpz_cfm: 400 },
        ],
      },
      { code: null, criteria: PERMITZIP_DESIGN_CRITERIA, model: null },
    );
    expect(standalone.ok).toBe(true);
    if (!standalone.ok) throw new Error(standalone.reason);
    expect(standalone.output.values.find((v) => v.key === "ev")?.value).toBe(0.8);
    expect(standalone.output.values.find((v) => v.key === "vot_cfm")?.value).toBe(750);
    expect(standalone.output.values.find((v) => v.key === "unit_comparison")?.value).toBe("meets");
    const detail = standalone.output.detail as MultiZoneVentilationResult;
    expect(detail.criticalZoneId).toBe("z1");
  });

  it("reports clear errors when ventilation reader is unloaded or zone primary airflow is missing", () => {
    const m = model([
      dining(),
      kitchen(),
      zone("z-dining", "Zone 1 Dining", ["sp-dining"], "rtu-1"),
      zone("z-kitchen", "Zone 2 Kitchen", ["sp-kitchen"], "rtu-1"),
      part("rtu-1", "type-rtu", "RTU-1", -10, 0, { outdoor_cfm: 1000 }),
    ]);

    // No reader loaded.
    const noReader = evaluateMultiZoneSystemFromModel(m.elements, asElementId("rtu-1"));
    expect(noReader.votCfm).toBeNull();
    expect(noReader.issues[0]?.message).toMatch(/isn't loaded/);

    // Reader loaded, but zones lack primary airflow.
    const missingVpz = evaluateMultiZoneSystemFromModel(m.elements, asElementId("rtu-1"), {
      engine: new VentilationEngine({ uses: catalog }),
    });
    expect(missingVpz.votCfm).toBeNull();
    expect(missingVpz.issues).toHaveLength(2);
    expect(missingVpz.issues[0]?.message).toMatch(/primary airflow Vpz is missing/);
  });
});
