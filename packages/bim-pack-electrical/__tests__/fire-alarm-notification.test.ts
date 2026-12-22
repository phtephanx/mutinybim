/**
 * @jest-environment node
 *
 * The notification inventory by space. Every rating below belongs to this
 * test (not a product or code figure). The point of the suite is what the
 * inventory refuses to say: it never reports coverage, never treats a missing
 * rating as zero, and keeps visual and audible apart.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { defineScript, runScript, sliceModel } from "@permitzip/bim-script";
import { FIRE_ALARM_AUDIBLE_DBA_PARAM, FIRE_ALARM_VISUAL_CD_PARAM, fireAlarmStarterTypes, isNotificationAppliance, notificationInventory } from "../src";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";

installFirstPartyAddOns();

const TYPES = Object.fromEntries(fireAlarmStarterTypes("test").map((t) => [t.id.replace("builtin:fire-alarm-", "").replace("@1", ""), t.definition]));
type Kind = "smoke-detector" | "horn-strobe";
const seen = new WeakMap<Building, Set<Kind>>();

function place(b: Building, id: string, kind: Kind, at: { x: number; y: number }, values: Readonly<Record<string, number>> = {}): void {
  const def = TYPES[kind];
  if (!def) throw new Error(kind);
  const placed = seen.get(b) ?? new Set<Kind>();
  seen.set(b, placed);
  const first = !placed.has(kind);
  placed.add(kind);
  b.ok({ type: "place_part", partId: id, typeId: `type-fa-${kind}`, ...(first ? { partType: def } : {}), levelId: "lvl-1", position: at, mark: id.toUpperCase(), values });
}
function space(b: Building, id: string, number: string, name: string, x0: number, x1: number): void {
  b.ok({ type: "create_space", spaces: [{ spaceId: id, number, name, levelId: "lvl-1", outline: [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 10000 }, { x: x0, y: 10000 }] }] } as Command);
}

/** Two rooms side by side (0-10 m, 10-20 m), one horn/strobe in each, one stray outside, a detector that is not an appliance. */
function building(): Building {
  const b = new Building();
  space(b, "sp-a", "101", "Office", 0, 10000);
  space(b, "sp-b", "102", "Corridor", 10000, 20000);
  place(b, "hs-a", "horn-strobe", { x: 2000, y: 2000 }, { [FIRE_ALARM_VISUAL_CD_PARAM]: 75, [FIRE_ALARM_AUDIBLE_DBA_PARAM]: 85 });
  place(b, "hs-b", "horn-strobe", { x: 12000, y: 2000 }, { [FIRE_ALARM_VISUAL_CD_PARAM]: 15 });
  place(b, "hs-out", "horn-strobe", { x: 40000, y: 2000 });
  place(b, "sd-a", "smoke-detector", { x: 3000, y: 5000 });
  return b;
}

describe("notification inventory", () => {
  it("lists each appliance in the space it stands in, and those in no space apart", () => {
    const inv = notificationInventory(building().head.elements);
    expect(inv.spaces.map((s) => [s.space, s.appliances.map((a) => a.mark)])).toEqual([["101 Office", ["HS-A"]], ["102 Corridor", ["HS-B"]]]);
    expect(inv.outsideAnySpace.map((a) => a.mark)).toEqual(["HS-OUT"]);
  });

  it("keeps visual and audible apart: a space counts what was declared of each, and names what was not", () => {
    const [office, corridor] = notificationInventory(building().head.elements).spaces;
    expect([office?.visual, office?.audible]).toEqual([{ declared: 1, undeclared: [] }, { declared: 1, undeclared: [] }]);
    // HS-B declares a visual output only: it counts toward visual and is named as having no audible rating.
    expect([corridor?.visual, corridor?.audible]).toEqual([{ declared: 1, undeclared: [] }, { declared: 0, undeclared: ["HS-B"] }]);
    expect(corridor?.appliances[0]).toMatchObject({ visualCd: 15, audibleDba: null });
  });

  it("never reports coverage: every space is unverified, with or without appliances and ratings", () => {
    const b = building();
    space(b, "sp-c", "103", "Closet", 20000, 30000);
    const inv = notificationInventory(b.head.elements);
    expect(inv.spaces.map((s) => s.coverage)).toEqual(["unverified", "unverified", "unverified"]);
    expect(inv.spaces[2]).toMatchObject({ appliances: [], visual: { declared: 0, undeclared: [] }, audible: { declared: 0, undeclared: [] } });
    expect(inv.note).toMatch(/unverified/);
  });

  it("an appliance with no declared rating is listed as having none, not as zero", () => {
    const inv = notificationInventory(building().head.elements);
    expect(inv.withoutRatings).toEqual(["HS-OUT"]);
    expect(inv.outsideAnySpace[0]).toMatchObject({ visualCd: null, audibleDba: null });
  });

  it("keeps planned devices out of placed counts even with a space hint", () => {
    const b = building();
    b.ok({ type: "plan_part", partId: "hs-plan", typeId: "type-fa-horn-strobe", spaceHint: "sp-a", mark: "HS-P" });
    const inv = notificationInventory(b.head.elements);
    expect(inv.planned.map((a) => a.id)).toEqual(["hs-plan"]);
    expect(inv.spaces[0]?.appliances.map((a) => a.id)).toEqual(["hs-a"]);
    expect(inv.outsideAnySpace.map((a) => a.id)).toEqual(["hs-out"]);
    expect(inv.withoutRatings).toContain("HS-P");
  });

  it("a part is an appliance as a horn/strobe, or by declaring an output; a smoke detector is not", () => {
    const b = building();
    // A project's own product type that states a sounder output (the starter smoke detector declares none).
    const base = TYPES["smoke-detector"];
    if (!base) throw new Error("starter");
    const sounder = { ...base, typeName: "Sounder base", instanceParams: [...base.instanceParams, { name: FIRE_ALARM_AUDIBLE_DBA_PARAM, label: "Audible output", kind: "number" as const, unit: "none" as const, min: 0 }] };
    b.ok({ type: "place_part", partId: "sb-1", typeId: "type-sounder", partType: sounder, levelId: "lvl-1", position: { x: 4000, y: 5000 }, mark: "SB-1", values: { [FIRE_ALARM_AUDIBLE_DBA_PARAM]: 70 } });
    const { elements } = b.head;
    const flag = (id: string) => {
      const el = elements[id];
      return el?.kind === "part" && isNotificationAppliance(elements, el);
    };
    expect([flag("hs-a"), flag("sd-a"), flag("sb-1")]).toEqual([true, false, true]);
    const [office] = notificationInventory(elements).spaces;
    expect([office?.visual, office?.audible]).toEqual([{ declared: 1, undeclared: ["SB-1"] }, { declared: 2, undeclared: [] }]);
  });

  it("the starter horn/strobe declares the two outputs and gives them no value", () => {
    const def = TYPES["horn-strobe"];
    for (const k of [FIRE_ALARM_VISUAL_CD_PARAM, FIRE_ALARM_AUDIBLE_DBA_PARAM]) {
      expect(def?.instanceParams.some((p) => p.name === k)).toBe(true);
      expect(def?.typeValues[k]).toBeUndefined();
    }
    expect(TYPES["smoke-detector"]?.instanceParams.some((p) => p.name === FIRE_ALARM_VISUAL_CD_PARAM)).toBe(false);
  });

  it("is empty for a model with no appliances", () => {
    const b = new Building();
    space(b, "sp-a", "101", "Office", 0, 10000);
    expect(notificationInventory(b.head.elements)).toMatchObject({ outsideAnySpace: [], withoutRatings: [], spaces: [{ appliances: [] }] });
  });
});

describe("fire_alarm.notification", () => {
  async function read(input: unknown, reads: { all: true } | { kinds: string[] } = { all: true }, b = building()) {
    let out: unknown;
    const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) { out = ctx.read("fire_alarm.notification", input); ctx.report("fire_alarm", out); } });
    const head: ModelState = { ...b.head, revision: 0 as Revision, settings: DEFAULT_SETTINGS };
    await runScript(script, { slice: sliceModel(head, script.manifest.reads, [], []), values: {}, scriptHash: "fa-notification" });
    return out;
  }

  it("answers for every space, or one by name", async () => {
    expect(await read({})).toMatchObject({ spaces: [{ space: "101 Office" }, { space: "102 Corridor" }], outsideAnySpace: [{ mark: "HS-OUT" }] });
    expect(await read({ space: "Corridor" })).toMatchObject({ spaces: [{ space: "102 Corridor" }] });
    expect(await read({ space: "102" })).toMatchObject({ spaces: [{ space: "102 Corridor" }] });
  });

  it("does not transfer another space's missing ratings by mark or assume a unique name", async () => {
    const b = building();
    space(b, "sp-c", "103", "Office", 20000, 30000);
    b.ok({ type: "place_part", partId: "hs-c", typeId: "type-fa-horn-strobe", position: { x: 25000, y: 2000 }, levelId: "lvl-1", mark: "HS-A" });
    await expect(read({ space: "Office" }, { all: true }, b)).rejects.toThrow(/More than one space/);
    await expect(read({ space: "   " }, { all: true }, b)).rejects.toThrow();
    expect(await read({ space: "sp-a" }, { all: true }, b)).toMatchObject({ spaces: [{ spaceId: "sp-a" }], withoutRatings: [] });
    expect(await read({ space: "103 Office" }, { all: true }, b)).toMatchObject({ spaces: [{ spaceId: "sp-c" }], withoutRatings: ["HS-A"] });
  });

  it("refuses an unknown space, input it does not take, and a slice that cannot place the appliances", async () => {
    await expect(read({ space: "Atrium" })).rejects.toThrow(/No space/);
    await expect(read({ radius: 30 })).rejects.toThrow();
    await expect(read({}, { kinds: ["part"] })).rejects.toThrow(/level/);
  });
});
