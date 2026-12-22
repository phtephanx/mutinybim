/**
 * @jest-environment node
 *
 * Sheet M-305: how each Showcase HVAC unit is modelled in the epJSON export
 * (hvacMode auto): its system object, zones, terminals, control zone and
 * sizing source, compiled at seed time.
 */
import { sheetProof } from "@permitzip/bim-kernel";
import { reviewRtu } from "@permitzip/bim-pack-mechanical";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { HVAC_ZONES_NOTE, HVAC_ZONES_SHEET, showcaseHvacZones } from "../src/seed/showcase-hvac-zones";

const model = createShowcaseDemoModel();

describe("Showcase M-305: HVAC systems in the energy model", () => {
  it("draws the sheet cleanly", () => {
    expect(model.elements[HVAC_ZONES_SHEET]).toMatchObject({ kind: "sheet", number: "M-305" });
    expect(sheetProof(model, HVAC_ZONES_SHEET, { projectName: "MutinyBIM Showcase" }).findings).toEqual([]);
  });

  it("lists every unit the compiler saw, mapped to zones or with the reason it is left out", () => {
    const { mapped, unmapped } = showcaseHvacZones(model);
    expect(mapped.length).toBeGreaterThan(0);
    for (const e of mapped) expect(e.mappedBy).toBeDefined();
    for (const e of unmapped) expect(e.unmapped).toMatch(/\S/);
    const note = JSON.stringify(model.elements[HVAC_ZONES_NOTE]);
    expect(note).toContain(`IN THE SIMULATION (${mapped.length})`);
    expect(note).toContain(`NOT IN THE SIMULATION (${unmapped.length})`);
    for (const e of mapped) expect(note).toContain(`${e.equipmentMark || e.equipmentId} (${e.kind.toUpperCase()})`);
  });

  it("shows each air loop's system object, terminals, control zone and where every size came from", () => {
    const { mapped } = showcaseHvacZones(model);
    const rtu = mapped.find((e) => e.equipmentMark === "RTU-1");
    // RTU-1 serves several rooms: one unitary air loop with a terminal in each, sized once from its schedule data.
    expect(rtu).toMatchObject({ systemObject: "AirLoopHVAC:UnitarySystem", heating: { type: "gas" }, sizing: { coolingCapacity: { source: "product_data" }, airflow: { source: "product_data" } } });
    expect(rtu?.terminals?.length).toBe(rtu?.zoneNames.length);
    expect(rtu?.terminals).toHaveLength(7);
    expect(rtu?.controlZone).toBeDefined();
    expect(reviewRtu(model.elements, "rtu-1")?.spaceId).toBe("sp-104");
    const note = JSON.stringify(model.elements[HVAC_ZONES_NOTE]);
    expect(note).toContain("RTU-1 (RTU) = AirLoopHVAC:UnitarySystem");
    expect(note).toContain(`Terminals (${rtu!.terminals!.length}, AirTerminal:SingleDuct:ConstantVolume:NoReheat)`);
    expect(note).toContain("Control zone: ");
    expect(note).toContain(`cooling capacity product data (${rtu?.sizing?.coolingCapacity?.detail})`);
    expect(note).not.toContain("heat-pump proxy");
    for (const e of mapped) expect(e.sizing).toBeDefined();
  });

  it("shows a six-ton candidate awaiting selection", () => {
    const unit = model.elements["rtu-1"];
    if (unit?.kind !== "part") throw new Error("Missing rooftop unit");
    const type = model.elements[unit.typeId];
    if (type?.kind !== "part_type") throw new Error("Missing equipment type");
    const def = type.definition;
    expect(def.typeValues).toMatchObject({
      manufacturer: "Trane", model: "YHK072A4S0M", cooling_tons: 6,
      supply_cfm: 2000, outdoor_cfm: 400,
    });
    expect(def.description).toContain("Design candidate only");
    expect(JSON.stringify(model.elements["note-m301-basis"])).toContain("6-TON, 2,000 CFM CANDIDATE");
    expect(JSON.stringify(model.elements["note-m301-selection"])).toContain("HOLD FOR SELECTION");
    expect(def.connectors.find(c => c.id === "power")).toMatchObject({ voltage: 480, poles: 3, flow: 14400 });
    expect(def.sections?.some(s => s.role === "heat_recovery")).toBe(false);
    expect(def.clearances?.map(c => c.depth)).toEqual([36, 48, 36, 36, 72].map(inches => inches * 25.4));
    expect(model.elements["deck-roof-east"]).toMatchObject({ placement: { holes: expect.any(Array) } });
  });

  it("balances the proposed terminal flows against connected return and exhaust on each floor", () => {
    const review = reviewRtu(model.elements, "rtu-1");
    if (!review) throw new Error("Missing RTU-1 controls");
    expect(review.issues).toEqual([]);
    expect(review.integration).toMatchObject({ exhaustId: "ef-1", exhaustCfm: 300 });
    const result = review.airflow;
    expect(result).toMatchObject({ ratedCfm: 2000, connectedCfm: 2000, outdoorCfm: 400, differenceCfm: 0, assumed: [] });
    expect(result.outlets).toHaveLength(9);
    const delivered = new Map<string, number>();
    for (const outlet of result.outlets) {
      if (!outlet.spaceId || outlet.cfm === null) throw new Error(`Unresolved outlet ${outlet.id}`);
      delivered.set(outlet.spaceId, (delivered.get(outlet.spaceId) ?? 0) + outlet.cfm);
    }
    expect(Object.fromEntries(delivered)).toEqual({
      "sp-102": 120, "sp-103": 340, "sp-104": 640, "sp-105": 120,
      "sp-201": 260, "sp-202": 100, "sp-203": 420,
    });
    expect(model.elements["sa-main-s1"]).toMatchObject({ flow: 2000 });
    expect(result.returnCfm).toBe(1700);
    expect(result.grilles.map(g => [g.id, g.levelId, g.cfm])).toEqual([
      ["rg-1", "L1", 760], ["rg-2", "L1", 310], ["rg-3", "L2", 370], ["rg-4", "L2", 260],
    ]);
    for (const level of ["L1", "L2"]) {
      const supply = result.outlets.filter(o => o.levelId === level).reduce((n, o) => n + o.cfm!, 0);
      const returned = result.grilles.filter(g => g.levelId === level).reduce((n, g) => n + g.cfm!, 0);
      expect(supply - returned).toBe(150);
    }
    expect(model.elements["ra-curb-s1"]).toMatchObject({ flow: 1700 });
    expect(model.elements["ra-main-s1"]).toMatchObject({ flow: 940 });
    expect(model.elements["ra-riser-s1"]).toMatchObject({ flow: 630 });
    expect(model.elements["ra-loft-s1"]).toMatchObject({ flow: 630 });
    expect(model.elements["ea-l2-s1"]).toMatchObject({ flow: 300 });
  });

  it("lists room 219 as held by its sub-rooms 219A and 219B, never a zone of its own", () => {
    const { splitRooms, zoneCount, roomOfZone } = showcaseHvacZones(model);
    const room219 = splitRooms.find((r) => r.spaceId === "sp-219");
    expect(room219?.zoneNames.map((z) => roomOfZone.get(z))).toEqual(["219A OPS OFFICE & BREAK", "219B OPS OFFICE & BREAK"]);
    expect([...roomOfZone.values()]).not.toContain("219 OPS OFFICE & BREAK");
    expect(roomOfZone.size).toBe(20);
    expect(zoneCount).toBe(roomOfZone.size + 1); // PL-1 is a zone but has no room load.
    expect([...roomOfZone.values()]).not.toContain("PL-1 RETURN PLENUM");
    const note = JSON.stringify(model.elements[HVAC_ZONES_NOTE]);
    expect(note).toContain(`ROOMS SPLIT INTO SUB-ROOMS (${splitRooms.length})`);
    expect(note).toContain("219 OPS OFFICE & BREAK: zones of 219A OPS OFFICE & BREAK and 219B OPS OFFICE & BREAK; not a zone of its own.");
    expect(note).toContain(`${zoneCount} zones. Of these, ${roomOfZone.size} represent rooms or sub-rooms`);
  });

  it("states the outdoor air the export carries and what a native run's loads cover", () => {
    const { outdoorAir, roomOfZone } = showcaseHvacZones(model);
    // Nearly every Showcase room has a governing ventilation rate, and the export writes it.
    expect(outdoorAir.fromVentilationCalc).toBeGreaterThan(roomOfZone.size / 2);
    expect(outdoorAir.fromVentilationCalc).toBeLessThanOrEqual(roomOfZone.size);
    expect(outdoorAir.totalCfm).toBeGreaterThan(0);
    const note = JSON.stringify(model.elements[HVAC_ZONES_NOTE]);
    expect(note).toContain("LOADS FROM A NATIVE ENERGYPLUS RUN");
    expect(note).toContain(`Outdoor air: ${outdoorAir.fromVentilationCalc} of ${roomOfZone.size} room zones take the governing ventilation result (Voz)`);
    expect(note).toContain(`${outdoorAir.totalCfm.toLocaleString("en-US")} cfm in all`);
    expect(note).toContain("loadBasis coil_with_ventilation");
    expect(note).toContain("never estimated");
  });

  it("carries the roof assemblies as roof types", () => {
    for (const id of ["type-roof-flat-concrete", "type-roof-standing-seam"]) {
      expect(model.elements[id]).toMatchObject({ forKinds: ["architecture.roof"] });
    }
    const typed = Object.values(model.elements).filter((e) => (e.kind as string) === "architecture.roof" && (e as { typeId?: string }).typeId);
    expect(typed.length).toBeGreaterThanOrEqual(2);
  });
});
