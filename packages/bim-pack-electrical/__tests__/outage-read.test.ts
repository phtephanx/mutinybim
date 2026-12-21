/**
 * @jest-environment node
 *
 * IDEA-14: what loses power when a breaker opens. `electrical.outage` starts
 * at the opened link, follows each fed panel's and disconnect's own links
 * down, and lists the equipment and loads that go dark and the rooms they
 * stand in. A part stays on only for a reason the model records: another of
 * its power connectors is served by a link the outage does not reach (a
 * transfer switch's second input), or its `electrical.emergency_mode` is
 * `battery_pack`. On main there is no such read: the id is unknown.
 */
import type { ModelState, PartTypeDefinition, Room } from "@permitzip/bim-kernel";
import { ELECTRICAL_SCRIPT_READS, outageFrom } from "@permitzip/bim-pack-electrical";
import { Building, loadType } from "../../bim-kernel/__tests__/fixtures/electrical-building";

const read = (id: string) => {
  const r = ELECTRICAL_SCRIPT_READS.find((x) => x.id === id);
  if (!r) throw new Error(`no read ${id}`);
  return r;
};

const room = (id: string, number: string, name: string, x0: number, x1: number): Room => ({
  id: id as Room["id"],
  version: 1,
  authoredRev: {},
  partition: { level: "lvl-1", zone: "Z1", discipline: "architecture" },
  kind: "room",
  number,
  name,
  outline: [
    { x: x0, y: -2000 },
    { x: x1, y: -2000 },
    { x: x1, y: 2000 },
    { x: x0, y: 2000 },
  ],
  areaSqM: ((x1 - x0) * 4) / 1000,
});

/** A transfer-switch-like load with two power inputs: normal and standby. */
const DUAL: PartTypeDefinition = (() => {
  const one = loadType("Boiler", "mechanical_equipment", 1);
  const c = one.connectors[0]!;
  return { ...one, typeName: "dual-input", connectors: [{ ...c, id: "normal" }, { ...c, id: "standby" }] };
})();

/**
 * MDP feeds H1 (1,3,5) and H2 (2,4,6). H1 feeds RTU-1 and a light circuit
 * (one light, one battery-pack light); H2 feeds a boiler's standby input; H1
 * circuit 9 feeds the same boiler's normal input. Room 101 Mechanical holds
 * RTU-1 and the boiler; Room 102 Office holds the lights; H1 stands in no room.
 */
function station(): { b: Building; model: () => ModelState } {
  const b = new Building();
  const at = (x: number) => ({ x, y: 0 });
  b.place("mdp", "switchboard", { panel_name: "MDP" }, "mdp", at(-9000));
  b.place("h1", "panel480", { panel_name: "H1" }, "h1", at(-6000));
  b.place("h2", "panel480", { panel_name: "H2" }, "h2", at(-5000));
  b.ok({ type: "create_service_link", linkId: "f-h1", sourceId: "mdp", positions: [1, 3, 5], members: [{ elementId: "h1" }] });
  b.ok({ type: "create_service_link", linkId: "f-h2", sourceId: "mdp", positions: [2, 4, 6], members: [{ elementId: "h2" }] });
  b.place("rtu1", "mech3", { voltage: 460, load_va: 24_000 }, "RTU-1", at(500));
  b.ok({ type: "create_service_link", linkId: "c-rtu1", sourceId: "h1", positions: [1, 3, 5], members: [{ elementId: "rtu1" }] });
  b.place("lt1", "light", { voltage: 277, load_va: 40 }, "F-1", at(4500));
  b.place("lt2", "light", { voltage: 277, load_va: 40 }, "F-2", at(5500));
  b.ok({ type: "create_service_link", linkId: "c-lt", sourceId: "h1", positions: [7], members: [{ elementId: "lt1" }, { elementId: "lt2" }], description: "Office lighting" });
  b.ok({ type: "place_part", partId: "blr1", typeId: "type-dual", partType: DUAL, levelId: "lvl-1", position: at(1500), mark: "B-1", values: { voltage: 277, load_va: 900 } });
  b.ok({ type: "create_service_link", linkId: "c-blr-n", sourceId: "h1", positions: [9], members: [{ elementId: "blr1", connector: "normal" }] });
  b.ok({ type: "create_service_link", linkId: "c-blr-s", sourceId: "h2", positions: [1], members: [{ elementId: "blr1", connector: "standby" }] });
  const model = (): ModelState => {
    const head = b.head;
    const lt2 = head.elements.lt2;
    if (lt2?.kind !== "part") throw new Error("no lt2");
    return {
      ...head,
      elements: {
        ...head.elements,
        // The battery pack, as an instance value (the Showcase sets it on the type).
        lt2: { ...lt2, values: { ...lt2.values, "electrical.emergency_mode": "battery_pack" } },
        "room-101": room("room-101", "101", "Mechanical", 0, 3000),
        "room-102": room("room-102", "102", "Office", 3000, 7000),
      },
    };
  };
  return { b, model };
}

describe("electrical.outage: what loses power when a breaker opens (IDEA-14)", () => {
  it("opening H1's feeder darkens H1, RTU-1 and the office light, keeps the battery light and the dual-fed boiler, and names the rooms", () => {
    const { model } = station();
    const r = outageFrom(model().elements, { linkId: "f-h1" as never });
    expect(r?.opened).toEqual({ id: "f-h1", name: "MDP-1,3,5", kind: "link" });
    expect(r?.linksDown.map((l) => l.id)).toEqual(["f-h1", "c-rtu1", "c-lt", "c-blr-n"]);
    expect(r?.equipmentDown.map((p) => p.name)).toEqual(["H1"]);
    expect(r?.lost.map((p) => [p.name, p.category, p.via, p.room])).toEqual([
      ["RTU-1", "mechanical_equipment", "H1-1,3,5", "101 Mechanical"],
      ["F-1", "lighting_fixture", "H1-7", "102 Office"],
    ]);
    expect(r?.held.map((p) => [p.name, p.note])).toEqual([
      ["F-2", "on its battery pack (electrical.emergency_mode)"],
      ["B-1", "still served by H2-1"],
    ]);
    expect(r?.rooms).toEqual([
      { roomId: "room-101", room: "101 Mechanical", lost: ["RTU-1"], categories: ["mechanical_equipment"] },
      { roomId: "room-102", room: "102 Office", lost: ["F-1"], categories: ["lighting_fixture"] },
    ]);
    expect(r?.outsideRooms).toEqual(["H1"]);
  });

  it("opening the whole MDP also takes the boiler's standby input, so the boiler is lost too", () => {
    const { model } = station();
    const r = read("electrical.outage").run(model(), { panel: "MDP" }) as ReturnType<typeof outageFrom>;
    expect(r?.opened).toEqual({ id: "mdp", name: "MDP", kind: "panel" });
    expect(r?.equipmentDown.map((p) => p.name).sort()).toEqual(["H1", "H2"]);
    expect(r?.lost.map((p) => p.name).sort()).toEqual(["B-1", "F-1", "RTU-1"]);
    expect(r?.held.map((p) => p.name)).toEqual(["F-2"]);
    expect([...(r?.rooms.find((x) => x.roomId === "room-101")?.lost ?? [])].sort()).toEqual(["B-1", "RTU-1"]);
  });

  it("finds the breaker by its drawn name, and refuses an unknown one, both inputs, or a slice without rooms, in words", () => {
    const { model } = station();
    const run = read("electrical.outage").run;
    const byName = run(model(), { breaker: "h1-1,3,5" }) as ReturnType<typeof outageFrom>;
    expect(byName?.opened.id).toBe("c-rtu1");
    expect(byName?.lost.map((p) => p.name)).toEqual(["RTU-1"]);
    expect(run(model(), { breaker: "H9-1" })).toEqual({ refused: expect.stringContaining('No electrical circuit or feeder "H9-1"') });
    expect(run(model(), { breaker: "f-h1", panel: "MDP" })).toEqual({ refused: expect.stringContaining("not both") });
    const noRooms = run(model(), { breaker: "f-h1" }, { holdsAll: (k: string) => k !== "room" });
    expect(noRooms).toEqual({ refused: expect.stringContaining('Add "room" to reads.kinds') });
  });

  it("refuses a light id as a panel and requires an id when two panels or breakers share a drawn name", () => {
    const m = station().model();
    const h2 = m.elements.h2;
    if (h2?.kind !== "part") throw new Error("no h2");
    const duplicate = { ...m, elements: { ...m.elements, h2: { ...h2, values: { ...h2.values, panel_name: "H1" } } } };
    const run = read("electrical.outage").run;
    expect(run(m, { panel: "lt1" })).toEqual({ refused: expect.stringContaining("No panel") });
    expect(run(duplicate, { panel: "H1" })).toEqual({ refused: expect.stringContaining("id") });
    expect(run(duplicate, { panel: "h1" })).toMatchObject({ opened: { id: "h1" } });
    const other = m.elements["c-blr-s"];
    if (other?.kind !== "service_link") throw new Error("no c-blr-s");
    const sameBreaker = { ...duplicate, elements: { ...duplicate.elements, "c-blr-s": { ...other, source: { ...other.source, positions: [7] } } } };
    expect(run(sameBreaker, { breaker: "H1-7" })).toEqual({ refused: expect.stringContaining("id") });
    expect(run(sameBreaker, { breaker: "c-lt" })).toMatchObject({ opened: { id: "c-lt" } });
  });

  it("names a light marked emergency with no battery or second source as lost, and says so", () => {
    const { model } = station();
    const m = model();
    const lt1 = m.elements.lt1;
    if (lt1?.kind !== "part") throw new Error("no lt1");
    const marked: ModelState = { ...m, elements: { ...m.elements, lt1: { ...lt1, values: { ...lt1.values, emergency: true } } } };
    const r = outageFrom(marked.elements, { linkId: "c-lt" as never });
    expect(r?.lost.map((p) => [p.name, p.note])).toEqual([["F-1", "marked emergency, but no battery pack or second source is modelled"]]);
  });
});
