/**
 * @jest-environment node
 *
 * Sheet M-305: how each Showcase HVAC unit is modelled in the epJSON export
 * (hvacMode auto): its system object, zones, terminals, control zone and
 * sizing source, compiled at seed time.
 */
import { sheetProof } from "@permitzip/bim-kernel";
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
    expect(rtu?.controlZone).toBeDefined();
    const note = JSON.stringify(model.elements[HVAC_ZONES_NOTE]);
    expect(note).toContain("RTU-1 (RTU) = AirLoopHVAC:UnitarySystem");
    expect(note).toContain(`Terminals (${rtu!.terminals!.length}, AirTerminal:SingleDuct:ConstantVolume:NoReheat)`);
    expect(note).toContain("Control zone: ");
    expect(note).toContain("cooling capacity product data (60,000 Btu/h net");
    expect(note).not.toContain("heat-pump proxy");
    for (const e of mapped) expect(e.sizing).toBeDefined();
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
