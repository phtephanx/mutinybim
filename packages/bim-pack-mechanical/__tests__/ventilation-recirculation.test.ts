/**
 * @jest-environment node
 *
 * Recirculation from rooms that must be exhausted (IMC 2021 403.2.1 items 3
 * and 4 with the notes of Table 403.3.1.1). Before this change a space use
 * could not say its air may not come back in a shared supply airstream, and
 * nothing compared a unit's supply with the air returning from such rooms:
 * `checkRecirculation` did not exist, the multi-zone result had no
 * `recirculation`, and an art classroom on a shared rooftop unit raised no
 * warning at all.
 *
 * @mutinybim-bare-kernel: the model cases read through an engine given to the
 * evaluation, and the calc case inside a set whose pack contributes it.
 */
import { BUILTIN_SPACE_USES, SPACE_USE_LIBRARY_ID, SPACE_USE_RATE_TARGETS, spaceUseCatalog } from "@permitzip/bim-library";
import { CalcRegistry, pinSpaceUse } from "@permitzip/bim-calc";
import { asElementId, DEFAULT_SETTINGS, type BimElement, type ModelState, type ParamValue, type PartInstance, type Space, type Zone } from "@permitzip/bim-kernel";
import { definePack, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { checkRecirculation, pressurizationCalc, ventilationCite, VentilationEngine, ventilationMultiZoneCalc, ventilationReaderContribution, type RecirculationSpace } from "../src";
import { evaluateMultiZoneSystemFromModel } from "../src/calc/ventilation/multi-zone";
import { installMechanicalRowsOnly } from "./mechanical-rows";

installMechanicalRowsOnly();

const NOTE_G = ventilationCite("IMC", "2021", "Table 403.3.1.1 note g; 403.2.1 item 4");
const NOTE_B = ventilationCite("IMC", "2021", "Table 403.3.1.1 note b; 403.2.1 item 3");
const art = (requiredExhaustCfm: number | null = 700): RecirculationSpace => ({ spaceId: "sp-art", label: "105 Art room", useName: "Art classrooms", limit: { maxSupplyFraction: 0.1, cite: NOTE_G }, requiredExhaustCfm });
const classroom: RecirculationSpace = { spaceId: "sp-k2", label: "104 Classroom", useName: "Classrooms (ages 5 to 8)", limit: null, requiredExhaustCfm: null };

describe("checkRecirculation", () => {
  it("an art room given 1,000 cfm with 700 cfm of required exhaust can return 300 cfm: 15% of a 2,000 cfm unit, over the 10% limit, and the warning says what to do", () => {
    const r = checkRecirculation({ systemLabel: "RTU-1", systemSupplyCfm: 2000, unitOutdoorAirCfm: 600, zones: [{ zoneId: "z-art", name: "Art", supplyCfm: 1000, drawnExhaustCfm: 700, spaces: [art()] }, { zoneId: "z-k2", name: "Classrooms", supplyCfm: 1000, spaces: [classroom] }] });
    expect(r.status).toBe("over");
    expect(r.groups).toEqual([{ maxSupplyFraction: 0.1, spaceIds: ["sp-art"], suppliedCfm: 1000, requiredExhaustCfm: 700, exhaustCfm: 700, returnedCfm: 300, share: 0.15, within: false }]);
    expect(r.issues).toEqual([
      {
        severity: "warning",
        message: "RTU-1: up to 15% of its supply air can be air recirculated from 105 Art room; the limit is 10% (1,000 cfm supplied to Art, less 700 cfm of credited exhaust, against 2,000 cfm of supply). Exhaust more of the air supplied to these rooms, or serve them from a unit of their own.",
        cite: [NOTE_G],
      },
    ]);
    expect(r.steps).toEqual([]);
  });

  it("the same room on a 4,000 cfm unit is 7.5% of its supply: within the limit, shown as a step and no warning", () => {
    const r = checkRecirculation({ systemLabel: "RTU-1", systemSupplyCfm: 4000, unitOutdoorAirCfm: 600, zones: [{ zoneId: "z-art", name: "Art", supplyCfm: 1000, drawnExhaustCfm: 700, spaces: [art()] }, { zoneId: "z-k2", name: "Classrooms", supplyCfm: 3000, spaces: [classroom] }] });
    expect(r.status).toBe("within");
    expect(r.issues).toEqual([]);
    expect(r.steps.map((s) => s.detail)).toEqual(["RTU-1: at most 7.5% of its supply air can be air from 105 Art room (1,000 cfm supplied to Art, less 700 cfm of credited exhaust, against 4,000 cfm of supply); the limit is 10%."]);
  });

  it("a room whose required exhaust is unknown counts all of its supply as returning", () => {
    const r = checkRecirculation({ systemLabel: "RTU-1", systemSupplyCfm: 4000, unitOutdoorAirCfm: null, zones: [{ zoneId: "z-art", name: "Art", supplyCfm: 1000, spaces: [art(null)] }, { zoneId: "z-k2", name: "Classrooms", supplyCfm: 3000, spaces: [classroom] }] });
    expect(r.groups[0]).toMatchObject({ requiredExhaustCfm: 0, returnedCfm: 1000, share: 0.25, within: false });
  });

  it("counts the exhaust drawn for the zone when it is more than the use requires: 900 cfm drawn leaves 100 cfm, 5% of 2,000 cfm; a short fan only gets its modeled flow", () => {
    const zones = (drawnExhaustCfm: number) => [{ zoneId: "z-art", name: "Art", supplyCfm: 1000, drawnExhaustCfm, spaces: [art()] }, { zoneId: "z-k2", name: "Classrooms", supplyCfm: 1000, spaces: [classroom] }];
    const more = checkRecirculation({ systemLabel: "RTU-1", systemSupplyCfm: 2000, unitOutdoorAirCfm: 600, zones: zones(900) });
    expect(more.status).toBe("within");
    expect(more.groups[0]).toMatchObject({ requiredExhaustCfm: 700, exhaustCfm: 900, returnedCfm: 100, share: 0.05 });
    expect(more.steps[0]?.detail).toBe("RTU-1: at most 5% of its supply air can be air from 105 Art room (1,000 cfm supplied to Art, less 900 cfm of credited exhaust, against 2,000 cfm of supply); the limit is 10%.");
    const less = checkRecirculation({ systemLabel: "RTU-1", systemSupplyCfm: 2000, unitOutdoorAirCfm: 600, zones: zones(200) });
    expect(less.groups[0]).toMatchObject({ exhaustCfm: 200, returnedCfm: 800, within: false });
  });

  it("never spends excess exhaust in another zone or credits an unrelated room in the same zone", () => {
    const zones = [
      { zoneId: "one", name: "One", supplyCfm: 500, drawnExhaustCfm: 1200, spaces: [art()] },
      { zoneId: "two", name: "Two", supplyCfm: 500, drawnExhaustCfm: 0, spaces: [{ ...art(), spaceId: "second" }] },
      { zoneId: "ordinary", name: "Classrooms", supplyCfm: 3000, spaces: [classroom] },
    ];
    const system = { systemLabel: "RTU-1", systemSupplyCfm: 4000, unitOutdoorAirCfm: 600 };
    expect(checkRecirculation({ ...system, zones }).groups[0]).toMatchObject({ exhaustCfm: 500, returnedCfm: 500, share: 0.125, within: false });
    const mixed = { ...zones[0]!, spaces: [art(), classroom] };
    expect(checkRecirculation({ ...system, zones: [mixed, zones[1]!] }).groups[0]).toMatchObject({ exhaustCfm: 0, returnedCfm: 1000, within: false });
  });

  it("does not apply when the unit serves only such rooms, supplies outdoor air only, or serves none of them", () => {
    const only = checkRecirculation({ systemLabel: "RTU-2", systemSupplyCfm: 1000, unitOutdoorAirCfm: 400, zones: [{ zoneId: "z-art", name: "Art", supplyCfm: 1000, spaces: [art()] }] });
    expect(only.status).toBe("not_applicable");
    expect(only.steps[0]?.detail).toBe("RTU-2 serves only rooms that must be exhausted (105 Art room), so their air stays among them and the limit on sending it to other rooms doesn't apply.");
    const doas = checkRecirculation({ systemLabel: "DOAS-1", systemSupplyCfm: 2000, unitOutdoorAirCfm: 2000, zones: [{ zoneId: "z-art", name: "Art", supplyCfm: 1000, spaces: [art()] }, { zoneId: "z-k2", name: "Classrooms", supplyCfm: 1000, spaces: [classroom] }] });
    expect(doas.status).toBe("not_applicable");
    expect(doas.steps[0]?.detail).toBe("DOAS-1 supplies outdoor air only (2,000 cfm of 2,000 cfm), so no air from 105 Art room comes back in its supply.");
    expect(doas.issues).toEqual([]);
    expect(checkRecirculation({ systemLabel: "RTU-3", systemSupplyCfm: 1000, unitOutdoorAirCfm: null, zones: [{ zoneId: "z-k2", name: "Classrooms", supplyCfm: 1000, spaces: [classroom] }] })).toEqual({ status: "not_applicable", groups: [], steps: [], issues: [] });
  });

  it("a use that allows none: any air left after exhaust is a warning; all of it exhausted is within", () => {
    const sealed = (requiredExhaustCfm: number): RecirculationSpace => ({ spaceId: "sp-fume", label: "110 Fume room", useName: "Fume room", limit: { maxSupplyFraction: 0, cite: NOTE_B }, requiredExhaustCfm });
    const zones = (requiredExhaustCfm: number) => [{ zoneId: "z-fume", name: "Fume", supplyCfm: 400, drawnExhaustCfm: requiredExhaustCfm, spaces: [sealed(requiredExhaustCfm)] }, { zoneId: "z-k2", name: "Classrooms", supplyCfm: 3600, spaces: [classroom] }];
    const over = checkRecirculation({ systemLabel: "AHU-1", systemSupplyCfm: 4000, unitOutdoorAirCfm: 800, zones: zones(250) });
    expect(over.issues.map((i) => i.message)).toEqual(["AHU-1: no air from 110 Fume room may be recirculated to other rooms, but 150 cfm of it can return to the unit (400 cfm supplied to Fume, less 250 cfm of credited exhaust, against 4,000 cfm of supply). Exhaust all the air supplied to these rooms, or serve them from a unit of their own."]);
    expect(checkRecirculation({ systemLabel: "AHU-1", systemSupplyCfm: 4000, unitOutdoorAirCfm: 800, zones: zones(400) }).status).toBe("within");
  });
});

// ------------------------------------------------------------------ from a model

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

function space(id: string, number: string, name: string, xFt: number, wFt: number, dFt: number, useId: string): Space {
  const outline = [{ x: xFt * FT, y: 0 }, { x: (xFt + wFt) * FT, y: 0 }, { x: (xFt + wFt) * FT, y: dFt * FT }, { x: xFt * FT, y: dFt * FT }];
  return { id: asElementId(id), kind: "space", version: 1, authoredRev: {}, number, name, levelId: L1, bounds: { kind: "outline", outline }, origin: { kind: "drawn" }, use: pinned(useId) };
}

function zone(id: string, name: string, spaceIds: readonly string[], servedBy: string, values: Readonly<Record<string, ParamValue>>): Zone {
  return { id: asElementId(id), kind: "zone", version: 1, authoredRev: {}, name, purpose: "thermal", spaceIds: spaceIds.map(asElementId), servedBy: asElementId(servedBy), values };
}

function unit(id: string, mark: string, values: Readonly<Record<string, ParamValue>>): PartInstance {
  return { id: asElementId(id), kind: "part", version: 1, authoredRev: {}, typeId: asElementId("type-rtu"), levelId: L1, position: { x: -10 * FT, y: 0 }, offsetMm: 0, rotationDeg: 0, mark, values };
}

function model(els: readonly BimElement[]): ModelState {
  const level: BimElement = { id: L1, kind: "level", version: 1, authoredRev: {}, name: "Level 1", elevationMm: 0 };
  const elements: Record<string, BimElement> = { [L1]: level };
  for (const el of els) elements[el.id] = el;
  return { modelId: "recirculation-test", revision: 0 as ModelState["revision"], elements, connections: [], settings: DEFAULT_SETTINGS };
}

function withReader<R>(engine: VentilationEngine, fn: () => R): R {
  return withPackSet(PackSet.create([definePack({ id: "vent_recirc_test", name: "Recirculation test", version: "1.0.0", kernel: "^1.3.0" }, [ventilationReaderContribution(engine)])]), fn);
}

// Art room 40 × 25 = 1,000 ft² (exhaust 0.7 × 1,000 = 700 cfm); classroom 30 × 30 = 900 ft².
const school = (classroomSupplyCfm: number) =>
  model([
    space("sp-k2", "104", "Classroom", 0, 30, 30, "classroom_5_8"),
    space("sp-art", "105", "Art room", 40, 40, 25, "art_classroom"),
    zone("z-k2", "Classrooms", ["sp-k2"], "rtu-1", { supply_cfm: classroomSupplyCfm }),
    zone("z-art", "Art", ["sp-art"], "rtu-1", { supply_cfm: 1000 }),
    unit("rtu-1", "RTU-1", { outdoor_cfm: 900 }),
  ]);

describe("recirculation on a unit read from the model", () => {
  it("an art classroom sharing RTU-1 with a classroom: no fan is modeled, so 1,000 cfm can return, 50% of 2,000 cfm, so the multi-zone result warns and cites the note", () => {
    const m = school(1000);
    const r = evaluateMultiZoneSystemFromModel(m.elements, asElementId("rtu-1"), { engine: new VentilationEngine({ uses: catalog }), standard: "imc" });
    expect(r.vpsCfm).toBeCloseTo(2000, 6);
    expect(r.recirculation?.status).toBe("over");
    expect(r.recirculation?.groups[0]).toMatchObject({ spaceIds: ["sp-art"], suppliedCfm: 1000, requiredExhaustCfm: 700, exhaustCfm: 0, returnedCfm: 1000, share: 0.5 });
    const warning = r.issues.find((i) => /recirculated/.test(i.message));
    expect(warning?.severity).toBe("warning");
    expect(warning?.message).toMatch(/^RTU-1: up to 50% of its supply air can be air recirculated from 105 Art room; the limit is 10%/);
    expect(warning?.cite.map((c) => c.text)).toEqual(["IMC 2021 Table 403.3.1.1 note g; 403.2.1 item 4 (not verified)"]);
    expect(r.cites.map((c) => c.text)).toContain("IMC 2021 Table 403.3.1.1 note g; 403.2.1 item 4 (not verified)");
  });

  it("keeps the IMC requirement separate from the missing fan on a 4,000 cfm unit", () => {
    const m = school(3000);
    const r = evaluateMultiZoneSystemFromModel(m.elements, asElementId("rtu-1"), { engine: new VentilationEngine({ uses: catalog }), standard: "ashrae_62_1" });
    expect(r.recirculation?.status).toBe("over");
    expect(r.recirculation?.groups[0]).toMatchObject({ requiredExhaustCfm: 700, exhaustCfm: 0, returnedCfm: 1000, share: 0.25 });
    expect(r.issues.find((i) => /recirculated/.test(i.message))?.message).toContain("up to 25%");
  });

  it("leaves a unit that serves no such room exactly as it was: no recirculation entry, step or issue", () => {
    const m = model([space("sp-k2", "104", "Classroom", 0, 30, 30, "classroom_5_8"), space("sp-gym", "108", "Gym", 40, 100, 50, "gym_play_area"), zone("z-k2", "Classrooms", ["sp-k2"], "rtu-1", { supply_cfm: 1000 }), zone("z-gym", "Gym", ["sp-gym"], "rtu-1", { supply_cfm: 4000 }), unit("rtu-1", "RTU-1", { outdoor_cfm: 2200 })]);
    const r = evaluateMultiZoneSystemFromModel(m.elements, asElementId("rtu-1"), { engine: new VentilationEngine({ uses: catalog }), standard: "imc" });
    expect(r.recirculation).toBeUndefined();
    expect(r.steps.some((s) => s.label === "Recirculation from exhausted rooms")).toBe(false);
  });

  it("reaches a script through mech.ventilation_multi_zone, and mech.pressurization says the art zone draws less exhaust than its 700 cfm", () => {
    const m = school(1000);
    withReader(new VentilationEngine({ uses: catalog }), () => {
      const registry = new CalcRegistry().register(ventilationMultiZoneCalc).register(pressurizationCalc);
      const mz = registry.run({ calc: "mech.ventilation_multi_zone", inputs: { unit_id: "rtu-1", standard: "imc" }, model: m });
      if (!mz.ok) throw new Error(mz.reason);
      expect(mz.run.issues.filter((i) => i.severity === "warning").map((i) => i.message)).toEqual([expect.stringMatching(/^RTU-1: up to 50% of its supply air can be air recirculated from 105 Art room/)]);
      const balance = registry.run({ calc: "mech.pressurization", inputs: { scope: "zone", zone_id: "z-art" }, model: m });
      if (!balance.ok) throw new Error(balance.reason);
      expect(balance.run.issues.map((i) => i.message)).toContain("Art draws less exhaust than its spaces require (700 cfm).");
    });
  });
});
