/**
 * @jest-environment node
 *
 * #1176: the venting checks see both fixtures on a double fitting.
 *
 * Numbers checked by hand (IPC 2021):
 *  - Table 909.1: a 1-1/4 in. trap is at most 5 ft from its vent.
 *  - 911.2: fixture drains that join at the same level share the vent at their interconnection
 *    (here the stack continuing up above the double sanitary tee).
 *  - 706.3: a double sanitary tee pattern takes no back-to-back water closets, unless each is at
 *    least 18 in. (horizontal developed length) from it (2018 and 2021 editions; a project setting).
 *  - Table 706.3: sanitary tee patterns turn flow horizontal to vertical only; wyes and
 *    combination wye & 1/8 bends any way.
 * Synthetic fixtures only.
 */
import { commandSchema, executeCommand, readSetStillValid, validateModel, withUpgradePolicy, type Command } from "@permitzip/bim-kernel";
import { PackSet, runPackLint } from "@permitzip/bim-pack";
import { installFirstPartyPacks } from "@permitzip/bim-kernel/packs";
import { analyzeVentLayout, checkVentLayout, PLUMBING_GAS_PACK } from "../src";
import { FT, IN, PVC, SAN, VENT, VentBuilding, fixtureType } from "./issue-1128-fixtures";

const LAV = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25 });
const WC = fixtureType("Water Closet", { dfu: 4, wasteIn: 3 });
const ARM_Z = -1 * FT;

/** A sanitary stack at the origin from 4 ft below the floor to 2 ft above it, vented above by a vent pipe through the roof. */
function stack(b: VentBuilding, sizeIn: number, vented = true): void {
  b.ok({ type: "route_run", idPrefix: "stack", levelId: "lvl-1", domain: "pipe", size: PVC(sizeIn), system: SAN, elevationMm: -4 * FT, points: [{ x: 0, y: 0, elevationMm: -4 * FT }, { x: 0, y: 0, elevationMm: 2 * FT }] });
  if (vented) b.ok({ type: "route_run", idPrefix: "vtr", levelId: "lvl-1", domain: "pipe", size: PVC(sizeIn), system: VENT, elevationMm: 2 * FT, points: [{ x: 0, y: 0, elevationMm: 2 * FT }, { x: 0, y: 0, elevationMm: 9 * FT }] });
}

/** A fixture `armFt` from the stack along x (east when positive); its drain falls 1/4 in. per ft into the stack, joining it at ARM_Z whatever its length. */
function backToBack(b: VentBuilding, id: string, typeId: string, type: ReturnType<typeof fixtureType>, armFt: number, sizeIn: number, extra: Partial<Extract<Command, { type: "route_run" }>> = {}): void {
  b.place(id, typeId, type, { x: armFt * FT, y: 0 }, 0);
  b.ok({
    type: "route_run",
    idPrefix: `${id}-d`,
    levelId: "lvl-1",
    domain: "pipe",
    size: PVC(sizeIn),
    system: SAN,
    elevationMm: ARM_Z + Math.abs(armFt) * 0.25 * IN,
    from: { kind: "run_branch", segmentId: "stack-s1" },
    points: [{ x: 0, y: 0 }, { x: armFt * FT, y: 0 }],
    to: { kind: "part", partId: id, connectorId: "waste" },
    ...extra,
  } as Command);
}

describe("#1176 venting sees both fixtures on a double fitting", () => {
  beforeAll(() => installFirstPartyPacks([PLUMBING_GAS_PACK]));

  it("two lavatories on a double sanitary tee share the stack's vent; each trap is measured to it", () => {
    const b = new VentBuilding();
    stack(b, 2);
    backToBack(b, "lav-1", "pt-lav", LAV, 2, 1.25);
    backToBack(b, "lav-2", "pt-lav", LAV, -7, 1.25);
    const tee = b.head.elements["lav-1-d-f2"];
    expect(tee?.kind === "run_fitting" && tee.family).toBe("dwv.double_sanitary_tee");

    const a = analyzeVentLayout(b.head);
    const lav1 = a.fixtures.find((f) => f.fixtureId === "lav-1");
    const lav2 = a.fixtures.find((f) => f.fixtureId === "lav-2");
    expect(lav1?.ventedBy).toBe("stack");
    expect(lav2?.ventedBy).toBe("stack");
    expect(lav1?.commonVent).toEqual({ fittingId: "lav-1-d-f2", withFixtureIds: ["lav-2"] });
    expect(lav2?.commonVent).toEqual({ fittingId: "lav-1-d-f2", withFixtureIds: ["lav-1"] });
    // Trap arms measured from each trap to the common vent at the double tee (an elbow's worth of the rise under each fixture included).
    expect((lav1?.trapArmMm ?? 0) / FT).toBeGreaterThan(2);
    expect((lav1?.trapArmMm ?? 0) / FT).toBeLessThan(3.5);
    expect((lav2?.trapArmMm ?? 0) / FT).toBeGreaterThan(7);

    // Only the far lavatory is beyond Table 909.1's 5 ft, and it says whose vent it shares.
    const arms = checkVentLayout(b.head).filter((f) => f.rule === "trap-arm-length");
    expect(arms.map((f) => f.elementIds[0])).toEqual(["lav-2"]);
    expect(arms[0]?.message).toMatch(/common vent with LAV-1; a 1-1\/4 in\. trap allows 5 ft/);
    expect(checkVentLayout(b.head).filter((f) => f.rule === "common-vent")).toEqual([]);
  });

  it.each([false, true])("a double connection alone is not a common vent (individual vents: %s)", (own) => {
    const b = new VentBuilding();
    stack(b, 2, false);
    const type = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25, vent: own });
    for (const [id, x] of [["lav-1", 2], ["lav-2", -2]] as const) {
      backToBack(b, id, "pt-lav", type, x, 1.25);
      if (own) b.ok({ type: "route_run", idPrefix: id + "-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 9 * FT, system: VENT, from: { kind: "part", partId: id, connectorId: "v" }, points: [{ x: x * FT, y: 0, elevationMm: 9 * FT }] });
    }
    const fixtures = analyzeVentLayout(b.head).fixtures;
    expect(fixtures).toHaveLength(2);
    for (const fixture of fixtures) {
      expect(fixture.ventedBy).toBe(own ? "own" : null);
      expect(fixture.commonVent).toBeNull();
    }
  });

  it("back-to-back water closets get the long-turn double fixture fitting by default; a lavatory opposite one keeps a double sanitary tee", () => {
    const wcs = new VentBuilding();
    stack(wcs, 4);
    // The longer turn needs about 16 1/2 in. of 3 in. arm.
    backToBack(wcs, "wc-1", "pt-wc", WC, 1.45, 3);
    backToBack(wcs, "wc-2", "pt-wc", WC, -1.45, 3);
    const f = wcs.head.elements["wc-1-d-f2"];
    expect(f?.kind === "run_fitting" && f.family).toBe("dwv.double_fixture_fitting");
    expect(checkVentLayout(wcs.head).filter((x) => x.rule === "common-vent")).toEqual([]);

    const mixed = new VentBuilding();
    stack(mixed, 4);
    backToBack(mixed, "wc-1", "pt-wc", WC, 2, 3);
    backToBack(mixed, "lav-1", "pt-lav", LAV, -2, 1.5);
    const g = mixed.head.elements["wc-1-d-f2"];
    expect(g?.kind === "run_fitting" && g.family).toBe("dwv.double_sanitary_tee");
  });

  it.each([true, false])("follows a split closet arm through its open end (stack first: %s)", (stackFirst) => {
    const b = new VentBuilding();
    stack(b, 4);
    backToBack(b, "wc-1", "pt-east", WC, 4, 3);
    b.place("wc-2", "pt-west", WC, { x: -4 * FT, y: 0 }, 0);
    // Both arms are 4 ft long at 1/4 in. per ft. Stop the west arm halfway.
    const pipe = { type: "route_run", levelId: "lvl-1", domain: "pipe", size: PVC(3), system: SAN, slopeInPerFt: 0.25 } as const;
    b.ok({
      ...pipe, idPrefix: "stub", elevationMm: ARM_Z + IN,
      from: { kind: "part", partId: "wc-2", connectorId: "waste" },
      points: [{ x: -2 * FT, y: 0 }],
    });
    const branch = { kind: "run_branch", segmentId: "stack-s1" } as const;
    const stub = { kind: "run_end", elementId: "stub-s2", port: "end" } as const;
    const join: Command = {
      ...pipe, idPrefix: "join", elevationMm: ARM_Z + 0.5 * IN,
      from: stackFirst ? branch : stub, to: stackFirst ? stub : branch,
      points: [{ x: 0, y: 0 }],
    };
    const before = b.head;
    const preview = withUpgradePolicy(() => true, () => executeCommand(before, join));
    if (!preview.ok) throw new Error(preview.error.message);
    expect(preview.model.elements["wc-1-d-f2"]).toMatchObject({ family: "dwv.double_fixture_fitting" });
    expect(readSetStillValid(before, preview.readSet)).toBe(true);
    for (const id of ["wc-1-d-f2", "wc-1-d-s1", "wc-1-d-f1", "wc-1-d-s2", "wc-1", "pt-east", "stub-s2", "stub-f1", "stub-s1", "wc-2", "pt-west"]) {
      const el = before.elements[id];
      if (!el) throw new Error(`missing fixture dependency ${id}`);
      const changed = { ...before, elements: { ...before.elements, [id]: { ...el, version: el.version + 1 } } };
      expect(readSetStillValid(changed, preview.readSet)).toBe(false);
    }
    b.ok(join);
    expect(b.head.elements["wc-1-d-f2"]).toMatchObject({ family: "dwv.double_fixture_fitting" });
    expect(b.head.elements["stub-s2"]).toMatchObject({ links: { end: { elementId: "join-s1", port: stackFirst ? "end" : "start" } } });
    expect(validateModel(b.head)).toEqual([]);
  });

  it("back-to-back water closets on a double sanitary tee asked for by name are reported under 18 in. each (IPC 706.3); the project can drop that exception", () => {
    const santee = { fittings: { drain_branch_hv: { family: "dwv.double_sanitary_tee" } } } as const;
    const near = new VentBuilding();
    stack(near, 4, false); // IPC 706.3 still applies without a common vent.
    backToBack(near, "wc-1", "pt-wc", WC, 1.3, 3);
    backToBack(near, "wc-2", "pt-wc", WC, -1.3, 3, santee);
    const lint = runPackLint(near.head, PackSet.create([PLUMBING_GAS_PACK]));
    expect(lint.find((f) => f.rule === "common-vent")).toMatchObject({ subject: "double_sanitary_tee_back_to_back_wc" });
    const found = checkVentLayout(near.head).filter((f) => f.rule === "common-vent");
    expect(found.map((f) => f.code)).toEqual(["double_sanitary_tee_back_to_back_wc"]);
    expect(found[0]?.elementIds).toEqual(expect.arrayContaining(["wc-1", "wc-2", "wc-1-d-f2"]));
    expect(found[0]?.message).toMatch(/\(IPC 706\.3\)$/);
    expect(found[0]?.fixHint).toMatch(/double fixture fitting.*18 in\./);

    const far = new VentBuilding();
    stack(far, 4);
    backToBack(far, "wc-1", "pt-wc", WC, 2, 3);
    backToBack(far, "wc-2", "pt-wc", WC, -2, 3, santee);
    expect(checkVentLayout(far.head).filter((x) => x.rule === "common-vent")).toEqual([]);
    // A code with no 18 in. exception: the project sets it to 0, and the same pair is reported.
    far.ok(commandSchema.parse({ type: "save_catalog_entry", entry: { type: "plumbing_settings", name: "Project", sizingMode: "check", codeRules: { codeBasis: "IPC 2021", venting: { backToBackWcMinIn: 0 } } } }) as Command);
    const strict = checkVentLayout(far.head).filter((x) => x.rule === "common-vent");
    expect(strict.map((x) => x.code)).toEqual(["double_sanitary_tee_back_to_back_wc"]);
    expect(strict[0]?.fixHint).toBe("use a double fixture fitting (long-turn)");
  });

  it.each([[-0.5, 1], [0, 0], [0.5, 0]] as const)("checks each closet against the full horizontal minimum (18 in. plus %s mm)", (offsetMm, count) => {
    const b = new VentBuilding();
    stack(b, 4, false);
    backToBack(b, "wc-1", "pt-wc", WC, (18 * IN + offsetMm) / FT, 3);
    backToBack(b, "wc-2", "pt-wc", WC, -2, 3, { fittings: { drain_branch_hv: { family: "dwv.double_sanitary_tee" } } });
    const findings = checkVentLayout(b.head).filter((f) => f.rule === "common-vent");
    expect(findings).toHaveLength(count);
    if (offsetMm < 0) expect(findings[0]?.message).toContain("WC-1 under 18 in.");
  });

  it("a single fixture on a sanitary tee has no common vent", () => {
    const b = new VentBuilding();
    stack(b, 2);
    backToBack(b, "lav-1", "pt-lav", LAV, 2, 1.25);
    expect(analyzeVentLayout(b.head).fixtures.find((f) => f.fixtureId === "lav-1")?.commonVent).toBeNull();
    expect(validateModel(b.head).filter((i) => i.elementIds.some((id) => id === "lav-1-d-f2"))).toEqual([]);
  });
});
