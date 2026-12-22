/**
 * @jest-environment node
 *
 * IDEA-38: standby sources on the one-line tree. `electrical.standby` lists
 * the generators, transfer switches, UPSs and inverters, says what one backs
 * up (everything below it, through the transfer switch's emergency side),
 * and checks every emergency or egress load: traced up its own links to a
 * standby source, on its own battery pack, or a finding in words (on no
 * circuit, or fed only from sources that are not standby). On main there is
 * no such read.
 */
import type { ModelState, PartTypeDefinition } from "@permitzip/bim-kernel";
import { ELECTRICAL_SCRIPT_READS, outageFrom, standbyKindOf, standbyReport } from "@permitzip/bim-pack-electrical";
import { Building, distributionType, loadType } from "../../bim-kernel/__tests__/fixtures/electrical-building";

const read = (id: string) => {
  const r = ELECTRICAL_SCRIPT_READS.find((x) => x.id === id);
  if (!r) throw new Error(`no read ${id}`);
  return r;
};

const GENERATOR = distributionType("Generator, diesel", "150 kW 480Y/277V", 480, "3", 0, 225, "");
const ATS: PartTypeDefinition = (() => {
  const base = distributionType("Automatic transfer switch", "400A 480Y/277V", 480, "3", 0, 400, "");
  const c = base.connectors[0]!;
  return { ...base, connectors: [{ ...c, id: "normal" }, { ...c, id: "emergency" }] };
})();
const INVERTER = distributionType("Emergency lighting inverter", "2 kVA 277V", 480, "3", 12, 20, "");
const LIGHT = loadType("Light fixture", "lighting_fixture", 1);

/**
 * MDP feeds H1 (1,3,5) and the ATS's normal side (2,4,6); GEN-1 feeds the
 * ATS's emergency side; the ATS feeds panel EM-1, which feeds two egress
 * lights. H1 feeds the inverter INV-1, which feeds two emergency lights, and
 * one emergency light straight off H1 (no battery). Exit sign EX-9 is on no
 * circuit; EX-8 is on no circuit but has a battery pack.
 */
function station(): { b: Building; model: () => ModelState } {
  const b = new Building();
  const place = (id: string, partType: PartTypeDefinition, typeId: string, values: Record<string, number | string | boolean>, mark = id) =>
    b.ok({ type: "place_part", partId: id, typeId, ...(b.head.elements[typeId] ? {} : { partType }), levelId: "lvl-1", position: { x: Object.keys(b.head.elements).length * 700, y: 0 }, mark, values });
  b.place("mdp", "switchboard", { panel_name: "MDP" });
  b.place("h1", "panel480", { panel_name: "H1" });
  b.place("em1", "panel480", { panel_name: "EM-1" });
  place("gen1", GENERATOR, "type-gen", { panel_name: "GEN-1" });
  place("ats1", ATS, "type-ats", { panel_name: "ATS-1" });
  place("inv1", INVERTER, "type-inv", { panel_name: "INV-1" });
  b.ok({ type: "create_service_link", linkId: "f-h1", sourceId: "mdp", positions: [1, 3, 5], members: [{ elementId: "h1" }] });
  b.ok({ type: "create_service_link", linkId: "f-ats-n", sourceId: "mdp", positions: [2, 4, 6], members: [{ elementId: "ats1", connector: "normal" }] });
  b.ok({ type: "create_service_link", linkId: "f-ats-e", sourceId: "gen1", members: [{ elementId: "ats1", connector: "emergency" }] });
  b.ok({ type: "create_service_link", linkId: "f-em1", sourceId: "ats1", members: [{ elementId: "em1" }] });
  b.ok({ type: "create_service_link", linkId: "f-inv1", sourceId: "h1", positions: [7, 9, 11], members: [{ elementId: "inv1" }] });
  for (const [id, mark] of [["eg1", "EG-1"], ["eg2", "EG-2"], ["iv1", "IV-1"], ["iv2", "IV-2"], ["f9", "F-9"], ["ex9", "EX-9"], ["ex8", "EX-8"], ["n1", "N-1"]] as const) place(id, LIGHT, "type-light", { voltage: 277, load_va: 40 }, mark);
  b.ok({ type: "create_service_link", linkId: "c-eg", sourceId: "em1", positions: [1], members: [{ elementId: "eg1" }, { elementId: "eg2" }] });
  b.ok({ type: "create_service_link", linkId: "c-iv", sourceId: "inv1", positions: [1], members: [{ elementId: "iv1" }, { elementId: "iv2" }] });
  b.ok({ type: "create_service_link", linkId: "c-h1", sourceId: "h1", positions: [13], members: [{ elementId: "f9" }, { elementId: "n1" }] });
  const model = (): ModelState => {
    const els = { ...b.head.elements };
    const mark = (id: string, values: Record<string, unknown>) => {
      const p = els[id];
      if (p?.kind !== "part") throw new Error(`no ${id}`);
      els[id] = { ...p, values: { ...p.values, ...values } as typeof p.values };
    };
    for (const id of ["eg1", "eg2"]) mark(id, { "electrical.egress_fixture": true });
    for (const id of ["iv1", "iv2"]) mark(id, { "electrical.emergency_mode": "inverter" });
    mark("f9", { emergency: true });
    mark("ex9", { emergency_mode: "unswitched" });
    mark("ex8", { "electrical.emergency_mode": "battery_pack" });
    return { ...b.head, elements: els };
  };
  return { b, model };
}

describe("electrical.standby: standby sources and traced life-safety loads (IDEA-38)", () => {
  it("names the generator, transfer switch and inverter by kind; plain panels are none", () => {
    const { model } = station();
    const els = model().elements;
    const kind = (id: string) => {
      const p = els[id];
      return p?.kind === "part" ? standbyKindOf(els, p) : "missing";
    };
    expect([kind("gen1"), kind("ats1"), kind("inv1"), kind("h1"), kind("mdp")]).toEqual(["generator", "transfer_switch", "inverter", null, null]);
  });

  it("checks a custom luminaire flagged by the control-zone pack parameter", () => {
    const els = station().model().elements;
    const fixture = els.ex9;
    if (fixture?.kind !== "part") throw new Error("no fixture");
    const elements = { ...els, ex9: { ...fixture, values: { "electrical.control_emergency_mode": "switched" } } };
    expect(standbyReport(elements, null).lifeSafety.findings.map((f) => f.name)).toContain("EX-9");
  });

  it("opening a generator accessory branch leaves the generator feeders intact", () => {
    const els = station().model().elements;
    const branch = els["c-h1"];
    const gen = els.gen1;
    if (branch?.kind !== "service_link" || gen?.kind !== "part") throw new Error("missing circuit or generator");
    const elements = {
      ...els,
      gen1: { ...gen, served: { ...gen.served, heater: branch.id } },
      [branch.id]: { ...branch, members: [...branch.members, { elementId: gen.id, connector: "heater" }] },
    };
    for (const throughHeld of [false, true]) {
      const r = outageFrom(elements, { linkId: branch.id }, { throughHeld });
      expect(r?.linksDown.map((l) => l.id)).toEqual([branch.id]);
      expect(r?.equipmentDown).toEqual([]);
      expect(r?.held).toContainEqual(expect.objectContaining({ id: gen.id, via: "H1-13", note: expect.stringMatching(/accessor/) }));
    }
  });

  it("excludes grid-tied PV inverters, mechanical equipment and UPS battery cabinets from standby sources", () => {
    const els = station().model().elements;
    const type = els["type-inv"];
    const part = els.inv1;
    if (type?.kind !== "part_type" || part?.kind !== "part") throw new Error("no inverter");
    for (const definition of [
      { ...type.definition, familyName: "Grid-tied solar PV inverter", typeName: "20 kW" },
      { ...type.definition, category: "mechanical_equipment" as const, familyName: "Inverter heat pump" },
      { ...type.definition, familyName: "Power accessories", typeName: "UPS battery cabinet" },
    ]) {
      const elements = { ...els, "type-inv": { ...type, definition } };
      expect(standbyKindOf(elements, part)).toBeNull();
      expect(standbyReport(elements, null).lifeSafety.traced).toBe(2);
    }
  });

  it("uses the declared role for generic sources without promising continued power during a feeder outage", () => {
    const m = station().model();
    const inv = m.elements.inv1;
    const type = m.elements["type-inv"];
    if (inv?.kind !== "part" || type?.kind !== "part_type") throw new Error("Missing inverter");
    const generic = { ...type, definition: { ...type.definition, familyName: "Inverter" } };
    const elements = { ...m.elements, "type-inv": generic };
    expect(standbyKindOf(elements, inv)).toBeNull();
    const declared = { ...elements, inv1: { ...inv, values: { ...inv.values, "electrical.standby_role": "inverter" } } };
    const r = read("electrical.standby").run({ ...m, elements: declared }, { source: inv.id });
    expect(r).toMatchObject({ backedUp: { source: { id: inv.id, kind: "inverter", declared: true } }, lifeSafety: { traced: 4 } });
    const feeder = m.elements["f-inv1"];
    if (feeder?.kind !== "service_link") throw new Error("Missing inverter feeder");
    const outage = outageFrom(declared, { linkId: feeder.id });
    expect(outage?.equipmentDown).toContainEqual(expect.objectContaining({ id: inv.id, declaredStandbyRole: "inverter" }));
    expect(outage?.lost.map(p => p.id)).toEqual(["iv1", "iv2"]);
    expect(outage?.held).toEqual([]);
  });

  it("allows an explicit exclusion and rejects unsupported roles, loads and false standby names", () => {
    const { elements } = station().model();
    const inv = elements.inv1;
    const type = elements["type-inv"];
    if (inv?.kind !== "part" || type?.kind !== "part_type") throw new Error("Missing inverter");
    const role = (value: string) => ({ ...inv, values: { ...inv.values, "electrical.standby_role": value } });
    for (const value of ["none", "bad"]) {
      expect(standbyKindOf(elements, role(value))).toBeNull();
      expect(standbyReport({ ...elements, inv1: role(value) }, null).lifeSafety.traced).toBe(2);
    }
    expect(standbyKindOf(elements, role("auto"))).toBe("inverter");
    expect(standbyKindOf(elements, role("ups"))).toBe("ups");
    const pv = { ...type, definition: { ...type.definition, familyName: "Grid-tied PV lighting inverter" } };
    expect(standbyKindOf({ ...elements, "type-inv": pv }, inv)).toBeNull();
    const light = elements.iv1;
    if (light?.kind !== "part") throw new Error("Missing light");
    expect(standbyKindOf(elements, { ...light, values: { ...light.values, "electrical.standby_role": "ups" } })).toBeNull();
  });

  it("requires an id for a generator name shared by two sources", () => {
    const m = station().model();
    const gen = m.elements.gen1;
    if (gen?.kind !== "part") throw new Error("no generator");
    const two = { ...m, elements: { ...m.elements, gen2: { ...gen, id: "gen2" as typeof gen.id, feeds: [] } } };
    const run = read("electrical.standby").run;
    expect(run(two, { source: "GEN-1" })).toEqual({ refused: expect.stringContaining("id") });
    expect(run(two, { source: "gen1" })).toMatchObject({ backedUp: { source: { id: "gen1" } } });
  });

  it("GEN-1 backs up the ATS, EM-1 and its two egress lights, through the ATS's emergency side", () => {
    const { model } = station();
    const r = read("electrical.standby").run(model(), { source: "gen-1" }) as ReturnType<typeof standbyReport>;
    expect(r.sources.map((s) => [s.name, s.kind])).toEqual([["ATS-1", "transfer_switch"], ["GEN-1", "generator"], ["INV-1", "inverter"]]);
    expect(r.backedUp?.source.name).toBe("GEN-1");
    expect(r.backedUp?.equipment.map((p) => p.name)).toEqual(["EM-1"]);
    expect(r.backedUp?.loads.map((p) => p.name)).toEqual(["EG-1", "EG-2"]);
    // The ATS is also on the normal side from MDP: listed with the reason, and the walk goes on through it.
    expect(r.backedUp?.alsoServed.map((p) => [p.name, p.note])).toEqual([["ATS-1", "still served by MDP-2,4,6"]]);
  });

  it("traces the egress and inverter lights, counts the battery exit sign, and finds the two that nothing standby reaches", () => {
    const { model } = station();
    const r = standbyReport(model().elements, null);
    expect(r.backedUp).toBeNull();
    expect(r.lifeSafety.traced).toBe(4);
    expect(r.lifeSafety.onOwnBattery).toBe(1);
    expect(r.lifeSafety.findings.map((f) => [f.name, f.says])).toEqual([
      ["EX-9", "EX-9 is marked emergency but is on no circuit, and no battery pack is recorded (electrical.emergency_mode). Check the supply connections."],
      ["F-9", "F-9 is marked emergency but is fed from MDP only (H1-13); no generator, UPS or inverter could be traced, and no battery pack is recorded (electrical.emergency_mode)"],
    ]);
  });

  it("does not count the switch itself when its generator feed is missing", () => {
    const elements = { ...station().model().elements };
    delete elements["f-ats-e"];
    const { lifeSafety } = standbyReport(elements, null);
    expect(lifeSafety.findings.map((f) => f.name)).toEqual(expect.arrayContaining(["EG-1", "EG-2"]));
    expect(lifeSafety.traced).toBe(2);
  });

  it("refuses an unknown source and a slice without links, in words", () => {
    const { model } = station();
    const run = read("electrical.standby").run;
    expect(run(model(), { source: "GEN-9" })).toEqual({ refused: 'No generator, transfer switch, UPS or inverter "GEN-9". Standby sources here: ATS-1, GEN-1, INV-1.' });
    expect(run(model(), {}, { holdsAll: (k: string) => k !== "service_link" })).toEqual({ refused: expect.stringContaining('Add "service_link" to reads.kinds') });
  });
});
