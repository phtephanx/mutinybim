/**
 * @jest-environment node
 *
 * #1128 items 1 to 8: where vents connect and how they are laid out. Each rule has a
 * model it reports and the same model put right, which it must leave alone.
 *
 * The numbers checked by hand (IPC 2021):
 *  - Table 909.1: a 1-1/2 in. trap is at most 6 ft from its vent, a 2 in. trap 8 ft; a water closet is not limited.
 *  - 909.2: a fixture drain falls no more than its own diameter between trap and vent (1-1/2 in. at 1/4 in. per ft is 6 ft).
 *  - 912.2.1: one wet-vented fixture drain at most upstream of the dry-vented fixture drain connection.
 *  - 905.4 / 905.5: 6 in. above the flood level rim before a dry vent turns level or joins other vent piping.
 *  - 918.4: an air admittance valve at least 4 in. above the fixture drain it vents.
 *  - Table 906.1, 3 in. stack, 21 DFU row: 1-1/2 in. vent to 32 ft, 2 in. to 110 ft.
 */
import { commandSchema, type Command, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { analyzeVentLayout, checkVentLayout, plumbingRules, ventLayoutRules, VENT_LAYOUT_RULES, type VentLayoutFinding, type VentLayoutRule } from "../src";
import { ventByTable } from "../src/calc/plumbing/vent-table";
import { FT, IN, PVC, SAN, VENT, VentBuilding, aavType, fixtureType } from "./issue-1128-fixtures";

/** The branch every scene hangs on: a 3 in. drain 1 ft under the floor, falling 1/4 in. per ft towards +x, open at its low end. */
function trunk(b: VentBuilding): void {
  b.ok({ type: "route_run", idPrefix: "trunk", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: -12 * IN, slopeInPerFt: 0.25, system: SAN, points: [{ x: 0, y: 0 }, { x: 30 * FT, y: 0 }] });
}

/** The trunk's centre line height at `x`. */
const trunkZ = (x: number): number => -12 * IN - (x / FT) * 0.25 * IN;

const LAV = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25, vent: true, ventZMm: 0, rimMm: 150 });
const LAV_NO_VENT = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25, rimMm: 150 });
const TUB = fixtureType("Bathtub", { dfu: 2, wasteIn: 1.5 });
const TUB_2 = fixtureType("Bathtub", { dfu: 2, wasteIn: 2 });
const WC = fixtureType("Water Closet", { dfu: 4, wasteIn: 3 });
const SINK = fixtureType("Kitchen Sink", { dfu: 2, wasteIn: 1.5, vent: true, ventZMm: 0, rimMm: 300 });

/** A fixture whose drain drops straight down (its tailpiece, when the fixture is on the floor) and runs `armFt` to the trunk at `x`. */
function onTrunk(b: VentBuilding, id: string, typeId: string, type: ReturnType<typeof fixtureType>, x: number, armFt: number, opts: { readonly sizeIn?: number; readonly slope?: number; readonly offsetMm?: number } = {}): void {
  b.place(id, typeId, type, { x, y: -armFt * FT }, opts.offsetMm ?? 0);
  b.ok({ type: "route_run", idPrefix: `${id}-d`, levelId: "lvl-1", domain: "pipe", size: PVC(opts.sizeIn ?? 1.5), elevationMm: trunkZ(x) + armFt * (opts.slope ?? 0.25) * IN, slopeInPerFt: opts.slope ?? 0.25, system: SAN, from: { kind: "part", partId: id, connectorId: "waste" }, points: [{ x, y: -armFt * FT }, { x, y: 0 }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
}

/** A lavatory 2 ft from the trunk at `x`, with its own dry vent: up to `levelAtMm`, 4 ft over, then up through the roof. */
function dryVentedLav(b: VentBuilding, id: string, x: number, levelAtMm = 7 * FT, end: "free" | "cap" | "closed-part" | "vtr" = "free"): void {
  b.place(id, "pt-lav", LAV, { x, y: -2 * FT }, 2.5 * FT);
  b.ok({ type: "route_run", idPrefix: `${id}-d`, levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: trunkZ(x) + 0.5 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: id, connectorId: "waste" }, points: [{ x, y: -2 * FT }, { x, y: 0 }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
  const at = { x, y: -6 * FT };
  const attached = end === "closed-part" || end === "vtr";
  if (attached) {
    // Reuse the fixture's one downward-facing vent inlet, without the valve role.
    b.place("outlet", "pt-outlet", {
      ...aavType(),
      familyName: end === "vtr" ? "Vent through roof" : "Closed test cap",
      typeValues: end === "vtr" ? { default_connection_type: "VTR" } : {},
    }, at, 9 * FT);
  }
  const points = [{ x, y: -2 * FT, elevationMm: levelAtMm }, { ...at, elevationMm: levelAtMm }];
  if (!attached) points.push({ ...at, elevationMm: 9 * FT });
  b.ok({
    type: "route_run", idPrefix: `${id}-v`, levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: levelAtMm,
    system: VENT, from: { kind: "part", partId: id, connectorId: "v" }, points,
    ...(attached ? { to: { kind: "part" as const, partId: "outlet", connectorId: "vent_in" } } : { capEnd: end === "cap" }),
  });
}

const of = (findings: readonly VentLayoutFinding[], rule: VentLayoutRule): readonly VentLayoutFinding[] => findings.filter((f) => f.rule === rule);
const codes = (model: ModelState, rule: VentLayoutRule): string[] => of(checkVentLayout(model), rule).map((f) => f.code);

function lint(model: ModelState): Finding[] {
  const e = new LintEngine(plumbingRules);
  e.build(model);
  return e.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } });
}

function configure(b: VentBuilding, venting: Record<string, unknown>, codeBasis = "IPC 2021"): void {
  // Validate at the same command boundary as the host and Script API.
  b.ok(commandSchema.parse({ type: "save_catalog_entry", entry: { type: "plumbing_settings", name: "Project", sizingMode: "check", codeRules: { venting, codeBasis } } }) as Command);
}

describe("the rules as lint sees them", () => {
  it("each rule has its own id, a version and a clause in its title", () => {
    expect(ventLayoutRules.map((r) => r.id)).toEqual([...VENT_LAYOUT_RULES]);
    for (const r of ventLayoutRules) {
      expect(r.version).toBe(1);
      // The roof terminal rule applies no code clause: it only compares an outlet with the modeled roof.
      expect(r.title).toMatch(r.id === "common-vent" ? /IPC 706\.3/ : r.id === "vent-roof-terminal" ? /roof/ : /IPC (Table )?9\d\d/);
      expect(r.scope).toBe("system");
    }
  });

  it("a finding comes out of the lint engine under the fixture's own drain system, with the clause in its words", () => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    onTrunk(b, "tub-1", "pt-tub", TUB, 10 * FT, 6.4);
    const hits = lint(b.head).filter((f) => f.rule === "trap-arm-length");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.elementIds).toContain("tub-1");
    expect(hits[0]?.message).toContain("IPC Table 909.1");
    expect(hits[0]?.severity).toBe("error");
  });
});

describe("a finding's sentence is shown at 160 characters at most, and always ends with its clause", () => {
  it("a long sentence loses words from its middle, never the clause (found on the live check: the fall rule's clause was cut)", () => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    // Long marks make long sentences.
    b.place("tub-1", "pt-tub", TUB, { x: 10 * FT, y: -7 * FT }, 0, "lvl-1", "SOAKING-TUB-MASTER-BATH-NORTH-WING-LEVEL-01-UNIT-A-TYPICAL");
    b.ok({ type: "route_run", idPrefix: "tub-1-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: trunkZ(10 * FT) + 7 * 0.5 * IN, slopeInPerFt: 0.5, system: SAN, from: { kind: "part", partId: "tub-1", connectorId: "waste" }, points: [{ x: 10 * FT, y: -7 * FT }, { x: 10 * FT, y: 0 }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    const direct = checkVentLayout(b.head).filter((f) => f.rule === "trap-arm-length" || f.rule === "trap-arm-fall");
    expect(direct.map((f) => f.rule).sort()).toEqual(["trap-arm-fall", "trap-arm-length"]);
    const shown = lint(b.head).filter((f) => f.rule === "trap-arm-length" || f.rule === "trap-arm-fall");
    expect(shown).toHaveLength(2);
    for (const f of [...direct, ...shown]) {
      expect(f.message.length).toBeLessThanOrEqual(160);
      expect(f.message).toMatch(/\(IPC (Table 909\.1|909\.2)\)$/);
    }
  });
});

describe("trap-arm-length (IPC Table 909.1)", () => {
  const scene = (armFt: number, type = TUB, sizeIn = 1.5) => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    onTrunk(b, "tub-1", sizeIn === 2 ? "pt-tub2" : "pt-tub", type, 10 * FT, armFt, { sizeIn });
    return b;
  };

  it("a 1-1/2 in. tub trap 6.4 ft from the wet vent is reported; the walk measured 6.4 ft", () => {
    const b = scene(6.4);
    const found = of(checkVentLayout(b.head), "trap-arm-length");
    expect(found.map((f) => f.code)).toEqual(["trap_arm_too_long"]);
    expect(found[0]?.elementIds).toContain("tub-1");
    expect(found[0]?.message).toMatch(/1-1\/2 in\. trap allows 6 ft/);
    const tub = analyzeVentLayout(b.head).fixtures.find((f) => f.fixtureId === "tub-1");
    expect(tub?.ventedBy).toBe("wet");
    expect(Math.round(((tub?.trapArmMm ?? 0) / FT) * 10) / 10).toBe(6.4);
    expect(tub?.limitMm).toBe(Math.round(6 * FT));
  });

  it("the same tub 5.5 ft away is left alone", () => {
    expect(codes(scene(5.5).head, "trap-arm-length")).toEqual([]);
  });

  it("a 2 in. trap 7.2 ft away is within its 8 ft", () => {
    expect(codes(scene(7.2, TUB_2, 2).head, "trap-arm-length")).toEqual([]);
  });

  it("a water closet is not limited (the 909.1 exception)", () => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    onTrunk(b, "wc-1", "pt-wc", WC, 10 * FT, 14, { sizeIn: 3 });
    const all = checkVentLayout(b.head);
    expect(of(all, "trap-arm-length")).toEqual([]);
    expect(of(all, "trap-arm-fall")).toEqual([]);
  });

  it.each([true, false])("respects the declared self_siphoning value %s ahead of the water closet name", (selfSiphoning) => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    const wc: typeof WC = {
      ...WC,
      typeParams: [...WC.typeParams, { name: "self_siphoning", label: "Self-siphoning", kind: "boolean" }],
      typeValues: { ...WC.typeValues, self_siphoning: selfSiphoning },
    };
    onTrunk(b, "wc-1", "pt-wc", wc, 10 * FT, 14, { sizeIn: 3 });
    expect(codes(b.head, "trap-arm-length")).toEqual(selfSiphoning ? [] : ["trap_arm_too_long"]);
    const fixture = analyzeVentLayout(b.head).fixtures.find((f) => f.fixtureId === "wc-1");
    expect(fixture?.limitMm).toBe(selfSiphoning ? null : Math.round(12 * FT));
  });

  it("labels a long fixture vent connector lead as an estimate, not a measured trap weir", () => {
    const b = new VentBuilding();
    trunk(b);
    const lav: typeof LAV = {
      ...LAV,
      connectors: LAV.connectors.map((c) => c.id === "v" ? { ...c, direction: [0, -1, 0] } : c),
    };
    const x = 6 * FT;
    b.place("lav", "pt-side-vent", lav, { x, y: -2 * FT }, 2.5 * FT);
    b.ok({ type: "route_run", idPrefix: "lav-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: trunkZ(x) + 0.5 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: "lav", connectorId: "waste" }, points: [{ x, y: -2 * FT }, { x, y: 0 }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    b.ok({ type: "route_run", idPrefix: "lav-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 2.5 * FT, system: VENT, from: { kind: "part", partId: "lav", connectorId: "v" }, points: [{ x, y: -8 * FT }, { x, y: -8 * FT, elevationMm: 9 * FT }] });
    const [hit] = of(checkVentLayout(b.head), "trap-arm-length");
    expect(hit).toMatchObject({ severity: "warning", message: expect.stringContaining("Estimated") });
    expect(hit?.fixHint).toContain("trap weir");
  });

  it.each([
    {},
    { "1-1/2": 6 },
    { "0": 5 },
    { "-1": 5 },
    { "1.5": 6, "1.50": 8 },
    { "1.25": 5, "two": 8 },
  ])("refuses an unusable replacement trap table %j without losing a finding", (table) => {
    const b = scene(6.4);
    const before = b.head;
    expect(() => configure(b, { trapToVentMaxFtByTrapIn: table })).toThrow(/trap size/i);
    expect(b.head).toBe(before);
    expect(codes(b.head, "trap-arm-length")).toEqual(["trap_arm_too_long"]);
  });

  it("accepts a single decimal trap size and uses its specified length", () => {
    const b = scene(6.4);
    configure(b, { trapToVentMaxFtByTrapIn: { "1.50": 7 } });
    const hits = of(checkVentLayout(b.head), "trap-arm-length");
    expect(hits.map((f) => f.anchorId)).toEqual(["lav-1"]); // Only the 1-1/4 in. lavatory lacks a row.
    expect(analyzeVentLayout(b.head).fixtures.find((f) => f.fixtureId === "tub-1")?.limitMm).toBe(Math.round(7 * FT));
  });

  it.each([{ "2": 8 }, { "1.25": 5 }])("requires review for a 1-1/2 in. trap missing from %j, even with a smaller row", (table) => {
    const b = scene(6.4);
    configure(b, { trapToVentMaxFtByTrapIn: table }, "Local 2024");
    const result = analyzeVentLayout(b.head);
    expect(result.fixtures.find((f) => f.fixtureId === "tub-1")?.limitMm).toBeNull();
    const tub = of(result.findings, "trap-arm-length").filter((f) => f.anchorId === "tub-1");
    expect(tub).toHaveLength(1);
    expect(tub[0]).toMatchObject({ code: "trap_arm_limit_unknown", severity: "warning", cite: expect.stringContaining("Local 2024") });
    expect(lint(b.head).find((f) => f.rule === "trap-arm-length" && f.elementIds.includes("tub-1"))).toMatchObject({ severity: "warning", subject: "trap_arm_limit_unknown" });
    expect(codes(b.head, "trap-arm-fall")).toContain("trap_arm_fall");
  });

  it("uses the project limit and identifies its basis instead of attributing a local limit to IPC", () => {
    const b = scene(5.5);
    configure(b, { trapToVentMaxFtByTrapIn: { "1.25": 5, "1.5": 5 } }, "Local 2024");
    const [finding] = of(checkVentLayout(b.head), "trap-arm-length");
    expect(finding).toMatchObject({ code: "trap_arm_too_long", severity: "error", cite: expect.stringContaining("Local 2024") });
    expect(finding?.message).toContain("5 ft");
    expect(finding?.message).not.toContain("IPC");
  });

  it("the project's own table decides: 7 ft for a 1-1/2 in. trap passes the 6.4 ft tub", () => {
    const b = scene(6.4);
    configure(b, { trapToVentMaxFtByTrapIn: { "1.25": 5, "1.5": 7, "2": 8 } });
    expect(codes(b.head, "trap-arm-length")).toEqual([]);
  });
});

describe("trap-arm-fall (IPC 909.2)", () => {
  const scene = (slope: number) => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    onTrunk(b, "tub-1", "pt-tub", TUB, 10 * FT, 5, { slope });
    return b;
  };

  it("5 ft at 1/2 in. per ft falls 2-1/2 in., more than the 1-1/2 in. drain: reported, though the length is fine", () => {
    const all = checkVentLayout(scene(0.5).head);
    expect(of(all, "trap-arm-fall").map((f) => f.code)).toEqual(["trap_arm_fall"]);
    expect(of(all, "trap-arm-fall")[0]?.message).toContain("IPC 909.2");
    expect(of(all, "trap-arm-length")).toEqual([]);
  });

  it("reports the configured fall ratio under the project basis", () => {
    const b = scene(0.25);
    configure(b, { trapArmMaxFallDiameters: 0.5 }, "Local 2024");
    const [hit] = of(checkVentLayout(b.head), "trap-arm-fall");
    expect(hit?.message).toContain("0.5 times");
    expect(hit?.message).not.toContain("IPC");
    expect(hit?.cite).toContain("Local 2024");
  });

  it("the same 5 ft at 1/4 in. per ft falls 1-1/4 in.: left alone", () => {
    expect(codes(scene(0.25).head, "trap-arm-fall")).toEqual([]);
  });
});

describe("fixture-drain-vertical-before-vent (IPC 909.2 / 1002.1)", () => {
  /** A lavatory whose drain leaves level, then drops through the floor before it reaches the wet-vented trunk. */
  const scene = (ownVent: boolean) => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    const type = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25, waste: "side", sideZMm: 0, vent: ownVent, ventZMm: 100, rimMm: 150 });
    b.place("lav-2", ownVent ? "pt-lav-side-v" : "pt-lav-side", type, { x: 10 * FT, y: -3 * FT }, 1.5 * FT);
    b.ok({ type: "route_run", idPrefix: "lav-2-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 1.5 * FT, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: "lav-2", connectorId: "waste" }, points: [{ x: 10 * FT, y: -2 * FT, elevationMm: 1.5 * FT }, { x: 10 * FT, y: -2 * FT, elevationMm: trunkZ(10 * FT) }, { x: 10 * FT, y: 0, elevationMm: trunkZ(10 * FT) }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    if (ownVent) b.ok({ type: "route_run", idPrefix: "lav-2-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 9 * FT, system: VENT, from: { kind: "part", partId: "lav-2", connectorId: "v" }, points: [{ x: 10 * FT, y: -3 * FT, elevationMm: 9 * FT }] });
    return b;
  };

  it("a drain that runs level, then turns down through the floor before any vent, is reported as a trap that can siphon", () => {
    const model = scene(false).head;
    const found = of(checkVentLayout(model), "fixture-drain-vertical-before-vent");
    expect(lint(model).find((f) => f.rule === "fixture-drain-vertical-before-vent")?.subject).toBe(found[0]?.code);
    expect(found.map((f) => f.code)).toEqual(["drain_vertical_before_vent"]);
    expect(found[0]?.elementIds).toContain("lav-2");
    expect(found[0]?.message).toMatch(/IPC 909\.2/);
  });

  it("the same lavatory vented at the fixture, before the drop, is left alone", () => {
    expect(codes(scene(true).head, "fixture-drain-vertical-before-vent")).toEqual([]);
  });

  it("a drop straight out of the fixture is its tailpiece up to 24 in. (IPC 1002.1), and a drop beyond that is not", () => {
    const build = (offsetMm: number) => {
      const b = new VentBuilding();
      trunk(b);
      dryVentedLav(b, "lav-1", 5 * FT);
      onTrunk(b, "lav-2", "pt-lav-nv", LAV_NO_VENT, 10 * FT, 3, { offsetMm });
      return b;
    };
    // About 14 in. under the floor from a fixture on the floor: a tailpiece.
    expect(codes(build(0).head, "fixture-drain-vertical-before-vent")).toEqual([]);
    // The same fixture 2 ft 6 in. above the floor: about 44 in. of drop, well past a tailpiece.
    expect(codes(build(2.5 * FT).head, "fixture-drain-vertical-before-vent")).toEqual(["drain_vertical_before_vent"]);
    const relaxed = build(2.5 * FT);
    configure(relaxed, { fixtureOutletToTrapMaxIn: 48 });
    expect(codes(relaxed.head, "fixture-drain-vertical-before-vent")).toEqual([]);
  });

  /**
   * #1229: a lavatory's 1-1/4 in. trap arm runs level into a tee on a 2 in. drain riser about 19 in.
   * above the floor. The riser goes on up, dry, to about 29 in., where a vent pipe carries it 4 in. on
   * up to an air admittance valve. The riser's dry continuation is the lavatory's vent at the tee.
   */
  const riserScene = (opts: { readonly valve: boolean }) => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    const x = 10 * FT;
    const teeZ = 19 * IN;
    const topZ = 29 * IN;
    b.ok({ type: "route_run", idPrefix: "rsr", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: topZ, flow: "with_points", system: SAN, points: [{ x, y: -2 * FT, elevationMm: topZ }, { x, y: -2 * FT, elevationMm: trunkZ(x) }, { x, y: 0, elevationMm: trunkZ(x) }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    if (opts.valve) {
      b.place("aav-2", "pt-aav", aavType(), { x, y: -2 * FT }, topZ + 4 * IN);
      b.ok({ type: "route_run", idPrefix: "rsr-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: topZ + 4 * IN, system: VENT, from: { kind: "run_end", elementId: "rsr-s1", port: "start" }, points: [], to: { kind: "part", partId: "aav-2", connectorId: "vent_in" } });
    }
    const type = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25, waste: "side", sideZMm: 0, rimMm: 150 });
    b.place("lav-2", "pt-lav-side", type, { x, y: -3 * FT }, teeZ + 0.25 * IN);
    b.ok({ type: "route_run", idPrefix: "lav-2-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.25), elevationMm: teeZ + 0.25 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: "lav-2", connectorId: "waste" }, points: [{ x, y: -3 * FT }, { x, y: -2 * FT }], to: { kind: "run_branch", segmentId: "rsr-s1" } });
    return b;
  };

  it("a lavatory teed into a drain riser that goes on up dry to an air admittance valve is vented at the tee (#1229)", () => {
    const b = riserScene({ valve: true });
    expect(codes(b.head, "fixture-drain-vertical-before-vent")).toEqual([]);
    const lav = analyzeVentLayout(b.head).fixtures.find((f) => f.fixtureId === "lav-2");
    expect(lav?.ventedBy).toBe("stack");
    expect(lav?.verticalDropMm).toBe(0);
  });

  it("the same riser dead-ended above the tee, with no vent on its top, still leaves the trap unvented", () => {
    expect(codes(riserScene({ valve: false }).head, "fixture-drain-vertical-before-vent")).toEqual(["drain_vertical_before_vent"]);
  });
});

describe("wet-vent-order (IPC 912.2.1)", () => {
  const scene = (lavAtFt: number) => {
    const b = new VentBuilding();
    trunk(b);
    onTrunk(b, "wc-1", "pt-wc", WC, 5 * FT, 3, { sizeIn: 3 });
    onTrunk(b, "tub-1", "pt-tub", TUB, 8 * FT, 3);
    dryVentedLav(b, "lav-1", lavAtFt * FT);
    return b;
  };

  it("a water closet and a tub both upstream of the dry-vented lavatory connection are reported together", () => {
    const model = scene(12).head;
    const found = of(checkVentLayout(model), "wet-vent-order");
    expect(lint(model).find((f) => f.rule === "wet-vent-order")?.subject).toBe(found[0]?.code);
    expect(found.map((f) => f.code)).toEqual(["wet_vent_too_many_upstream"]);
    expect([...(found[0]?.elementIds ?? [])].sort()).toEqual(["lav-1", "tub-1", "wc-1"]);
    expect(found[0]?.message).toContain("IPC 912.2.1");
  });

  it("with the lavatory between them, one fixture drain is upstream: left alone", () => {
    expect(codes(scene(6.5).head, "wet-vent-order")).toEqual([]);
  });

  it("the limit is the project's: two upstream allowed passes the first scene", () => {
    const b = scene(12);
    configure(b, { wetVentMaxUpstreamFixtures: 2 });
    expect(codes(b.head, "wet-vent-order")).toEqual([]);
  });
});

describe("wet-vent-connections (IPC 912.1)", () => {
  it.each([6, 18])("a P-trap on the arm dry vented at %i ft preserves the other floor sink's wet-vent finding", (first) => {
    const b = new VentBuilding();
    trunk(b);
    const sink = fixtureType("Floor sink", { dfu: 2, wasteIn: 3 });
    for (const x of [6, 18]) {
      onTrunk(b, `sink-${x}`, "pt-floor-sink", sink, x * FT, 5, { sizeIn: 3 });
      b.ok({ type: "place_run_accessory", accessoryId: `trap-${x}`, segmentId: `sink-${x}-d-s2`, atMm: 20 * IN, family: "dwv.p_trap" });
    }
    const vent = (x: number) => b.ok({
      type: "route_run", idPrefix: `vent-${x}`, levelId: "lvl-1", domain: "pipe", size: PVC(2), system: VENT, elevationMm: 12 * FT,
      from: { kind: "run_branch", segmentId: `sink-${x}-d-s2`, face: "top" }, points: [{ x: x * FT, y: -2 * FT, elevationMm: 12 * FT }],
    });
    const other = first === 6 ? 18 : 6;
    vent(first);
    const found = of(checkVentLayout(b.head), "wet-vent-connections");
    expect(found.map((f) => f.anchorId).sort()).toEqual(["sink-18", "sink-6"]);
    expect(lint(b.head).filter((f) => f.rule === "wet-vent-connections")).toHaveLength(2);
    vent(other);
    expect(codes(b.head, "wet-vent-connections")).toEqual([]);
  });

  it("two fixture drains that join each other before the wet vent are reported; each on its own is not", () => {
    const shared = new VentBuilding();
    trunk(shared);
    dryVentedLav(shared, "lav-1", 5 * FT);
    onTrunk(shared, "wc-1", "pt-wc", WC, 10 * FT, 5, { sizeIn: 3 });
    // The tub runs over to the water closet's drain instead of the trunk.
    shared.place("tub-1", "pt-tub", TUB, { x: 13 * FT, y: -2.5 * FT }, 0);
    shared.ok({ type: "route_run", idPrefix: "tub-1-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: trunkZ(10 * FT) + (2.5 + 3) * 0.25 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: "tub-1", connectorId: "waste" }, points: [{ x: 13 * FT, y: -2.5 * FT }, { x: 10 * FT, y: -2.5 * FT }], to: { kind: "run_branch", segmentId: "wc-1-d-s2" } });
    const found = of(checkVentLayout(shared.head), "wet-vent-connections");
    expect(found.map((f) => f.code)).toEqual(["wet_vent_shared_connection"]);
    expect(found[0]?.elementIds).toEqual(expect.arrayContaining(["tub-1", "wc-1"]));
    expect(found[0]?.message).toContain("IPC 912.1");

    const apart = new VentBuilding();
    trunk(apart);
    dryVentedLav(apart, "lav-1", 5 * FT);
    onTrunk(apart, "wc-1", "pt-wc", WC, 10 * FT, 5, { sizeIn: 3 });
    onTrunk(apart, "tub-1", "pt-tub", TUB, 13 * FT, 2.5);
    expect(codes(apart.head, "wet-vent-connections")).toEqual([]);
  });

  /** A kitchen sink, with its own vent, on the branch whose wet vent serves a water closet. */
  const withSink = (sinkAtFt: number) => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    onTrunk(b, "wc-1", "pt-wc", WC, 10 * FT, 3, { sizeIn: 3 });
    b.place("ks-1", "pt-sink", SINK, { x: sinkAtFt * FT, y: -2 * FT }, 2 * FT);
    b.ok({ type: "route_run", idPrefix: "ks-1-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: trunkZ(sinkAtFt * FT) + 0.5 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: "ks-1", connectorId: "waste" }, points: [{ x: sinkAtFt * FT, y: -2 * FT }, { x: sinkAtFt * FT, y: 0 }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    b.ok({ type: "route_run", idPrefix: "ks-1-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 9 * FT, system: VENT, from: { kind: "part", partId: "ks-1", connectorId: "v" }, points: [{ x: sinkAtFt * FT, y: -2 * FT, elevationMm: 9 * FT }] });
    return b;
  };

  it("a kitchen sink draining into the wet vent is reported; downstream of the last wet-vented fixture it is not", () => {
    const found = of(checkVentLayout(withSink(2).head), "wet-vent-connections");
    expect(found.map((f) => f.code)).toEqual(["wet_vent_other_fixture"]);
    expect(found[0]?.anchorId).toBe("ks-1");
    expect(found[0]?.message).toMatch(/only bathroom group fixtures.*IPC 912\.1/);
    expect(codes(withSink(15).head, "wet-vent-connections")).toEqual([]);
  });
});

describe("dry-vent-rise (IPC 905.4 / 905.5)", () => {
  // The lavatory's rim is 2 ft 6 in. + 150 mm = 912 mm above the floor; 6 in. above it is 1064 mm.
  it("a dry vent that turns level 2 in. above the rim is reported; 12 in. above it is not", () => {
    const low = new VentBuilding();
    trunk(low);
    dryVentedLav(low, "lav-1", 5 * FT, 912 + 2 * IN);
    const model = low.head;
    const found = of(checkVentLayout(model), "dry-vent-rise");
    expect(lint(model).find((f) => f.rule === "dry-vent-rise")?.subject).toBe(found[0]?.code);
    expect(found.map((f) => f.code)).toEqual(["dry_vent_level_below_rim"]);
    expect(found[0]?.anchorId).toBe("lav-1");
    expect(found[0]?.message).toContain("IPC 905.4");

    const high = new VentBuilding();
    trunk(high);
    dryVentedLav(high, "lav-1", 5 * FT, 912 + 12 * IN);
    expect(codes(high.head, "dry-vent-rise")).toEqual([]);
  });

  /** The lavatory's vent runs over into a vent stack that stands on the trunk. */
  const intoStack = (joinAtMm: number) => {
    const b = new VentBuilding();
    trunk(b);
    b.ok({ type: "route_run", idPrefix: "vs", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: -12 * IN, system: VENT, points: [{ x: 5 * FT, y: -6 * FT, elevationMm: 1 * FT }, { x: 5 * FT, y: -6 * FT, elevationMm: 9 * FT }] });
    b.place("lav-1", "pt-lav", LAV, { x: 5 * FT, y: -2 * FT }, 2.5 * FT);
    b.ok({ type: "route_run", idPrefix: "lav-1-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: trunkZ(5 * FT) + 0.5 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: "lav-1", connectorId: "waste" }, points: [{ x: 5 * FT, y: -2 * FT }, { x: 5 * FT, y: 0 }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    b.ok({ type: "route_run", idPrefix: "lav-1-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: joinAtMm, system: VENT, from: { kind: "part", partId: "lav-1", connectorId: "v" }, points: [{ x: 5 * FT, y: -2 * FT, elevationMm: joinAtMm }, { x: 5 * FT, y: -6 * FT, elevationMm: joinAtMm }], to: { kind: "run_branch", segmentId: "vs-s1" } });
    return b;
  };

  it("a vent that joins the vent stack 2 in. above the rim is reported under 905.5; 12 in. above it is not", () => {
    const found = of(checkVentLayout(intoStack(912 + 2 * IN).head), "dry-vent-rise");
    expect(found.map((f) => f.code)).toEqual(["dry_vent_joins_below_rim"]);
    expect(found[0]?.message).toContain("IPC 905.5");
    expect(codes(intoStack(912 + 12 * IN).head, "dry-vent-rise")).toEqual([]);
  });

  it("the height is the project's: 1 in. passes the low vent", () => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT, 912 + 2 * IN);
    configure(b, { dryVentMinRiseAboveFloodRimIn: 1 });
    expect(codes(b.head, "dry-vent-rise")).toEqual([]);
  });
});

describe("vent-drain-back (IPC 905.2)", () => {
  it("a vent riser joined to no drain is reported; a vent that falls back to its fixture is not", () => {
    const b = new VentBuilding();
    trunk(b);
    dryVentedLav(b, "lav-1", 5 * FT);
    expect(codes(b.head, "vent-drain-back")).toEqual([]);
    // A riser beside it, capped at the bottom and joined to nothing.
    b.ok({ type: "route_run", idPrefix: "orphan", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 9 * FT, system: VENT, points: [{ x: 20 * FT, y: -5 * FT, elevationMm: 9 * FT }, { x: 20 * FT, y: -5 * FT, elevationMm: 1 * FT }], capEnd: true });
    const found = of(checkVentLayout(b.head), "vent-drain-back");
    expect(lint(b.head).find((f) => f.rule === "vent-drain-back")).toMatchObject({ subject: "vent_no_drain", elementIds: ["orphan-s1"] });
    expect(found.map((f) => f.code)).toEqual(["vent_no_drain"]);
    expect(found[0]?.elementIds).toEqual(["orphan-s1"]);
    expect(found[0]?.severity).toBe("error");
    expect(found[0]?.message).toContain("IPC 905.2");
  });

  it("a vent stack that hangs 2 ft below the only vent joined to it, capped, is reported as a leg that cannot drain", () => {
    const b = new VentBuilding();
    trunk(b);
    // The stack stands free of the drain: 5 ft to 9 ft, and the lavatory's vent joins it at 7 ft.
    b.ok({ type: "route_run", idPrefix: "vs", levelId: "lvl-1", domain: "pipe", size: PVC(2), elevationMm: 9 * FT, system: VENT, points: [{ x: 5 * FT, y: -6 * FT, elevationMm: 9 * FT }, { x: 5 * FT, y: -6 * FT, elevationMm: 5 * FT }], capEnd: true });
    b.place("lav-1", "pt-lav", LAV, { x: 5 * FT, y: -2 * FT }, 2.5 * FT);
    b.ok({ type: "route_run", idPrefix: "lav-1-d", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: trunkZ(5 * FT) + 0.5 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: "lav-1", connectorId: "waste" }, points: [{ x: 5 * FT, y: -2 * FT }, { x: 5 * FT, y: 0 }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    b.ok({ type: "route_run", idPrefix: "lav-1-v", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 7 * FT, system: VENT, from: { kind: "part", partId: "lav-1", connectorId: "v" }, points: [{ x: 5 * FT, y: -2 * FT, elevationMm: 7 * FT }, { x: 5 * FT, y: -6 * FT, elevationMm: 7 * FT }], to: { kind: "run_branch", segmentId: "vs-s1" } });
    const found = of(checkVentLayout(b.head), "vent-drain-back");
    expect(found.map((f) => f.code)).toEqual(["vent_cannot_drain"]);
    expect(found[0]?.elementIds).toEqual(["vs-s1"]);
    expect(found[0]?.severity).toBe("warning");
  });
});

function roofAt(b: VentBuilding, x: number, y: number, baseFt: number): void {
  b.ok({
    type: "create_element", elementId: "roof", kind: "architecture.roof", levelId: "lvl-1",
    placement: { kind: "area", outline: [
      { x: x - FT, y: y - FT }, { x: x + FT, y: y - FT }, { x: x + FT, y: y + FT }, { x: x - FT, y: y + FT },
    ] },
    size: { thicknessMm: 200 }, values: { "architecture.base_offset_mm": baseFt * FT },
  });
}

describe("air-admittance-valve-check (IPC 918.3.1 / 918.4 / 918.7)", () => {
  /**
   * A bar sink 1 ft 6 in. above the floor, its drain leaving level `drainMm` above its base and its
   * vent port `portMm` above its base. The vent rises 200 mm, runs 1 ft over and rises 200 mm into the
   * valve, so the valve's inlet is `portMm + 400 - drainMm` above the fixture drain.
   */
  const scene = (opts: { readonly drainMm: number; readonly portMm: number; readonly openAir?: boolean; readonly omitRoof?: boolean; readonly valveLevel?: string; readonly ventIn?: number; readonly wasteIn?: number }) => {
    const b = new VentBuilding();
    trunk(b);
    if (opts.openAir !== false) {
      dryVentedLav(b, "lav-1", 5 * FT);
      if (!opts.omitRoof) roofAt(b, 5 * FT, -6 * FT, 8);
    }
    const wasteIn = opts.wasteIn ?? 1.5;
    const type = fixtureType("Bar Sink", { dfu: 2, wasteIn, waste: "side", sideZMm: opts.drainMm, vent: true, ventZMm: opts.portMm, rimMm: 600 });
    b.place("bs-1", `pt-bar-${wasteIn}-${opts.drainMm}-${opts.portMm}`, type, { x: 12 * FT, y: -4 * FT }, 1.5 * FT);
    const drainZ = 1.5 * FT + opts.drainMm;
    b.ok({ type: "route_run", idPrefix: "bs-1-d", levelId: "lvl-1", domain: "pipe", size: PVC(wasteIn), elevationMm: drainZ, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: "bs-1", connectorId: "waste" }, points: [{ x: 12 * FT, y: -3 * FT, elevationMm: drainZ }, { x: 12 * FT, y: -3 * FT, elevationMm: trunkZ(12 * FT) }, { x: 12 * FT, y: 0, elevationMm: trunkZ(12 * FT) }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    const levelAt = 1.5 * FT + opts.portMm + 200;
    const upstairs = opts.valveLevel === "lvl-2";
    const valveZ = upstairs ? 10 * FT + 300 : levelAt + 200;
    b.place("aav-1", "pt-aav", aavType(), { x: 12 * FT, y: -5 * FT }, valveZ - (upstairs ? 10 * FT : 0), upstairs ? "lvl-2" : "lvl-1");
    const runAt = upstairs ? valveZ - 300 : levelAt;
    b.ok({ type: "route_run", idPrefix: "bs-1-v", levelId: "lvl-1", domain: "pipe", size: PVC(opts.ventIn ?? 1.5), elevationMm: runAt, system: VENT, from: { kind: "part", partId: "bs-1", connectorId: "v" }, points: [{ x: 12 * FT, y: -4 * FT, elevationMm: runAt }, { x: 12 * FT, y: -5 * FT, elevationMm: runAt }], to: { kind: "part", partId: "aav-1", connectorId: "vent_in" } });
    return b;
  };
  /** The valve's inlet 250 mm (about 10 in.) above the fixture drain. */
  const HIGH = { drainMm: 300, portMm: 150 };
  /** The valve's inlet 100 mm below the fixture drain. */
  const LOW = { drainMm: 500, portMm: 0 };

  it("a valve below the drain it vents is reported; about 10 in. above it is not, until the project asks for 12 in. (918.4)", () => {
    const found = of(checkVentLayout(scene(LOW).head), "air-admittance-valve-check");
    expect(found.map((f) => f.code)).toEqual(["aav_too_low"]);
    expect(found[0]?.anchorId).toBe("aav-1");
    expect(found[0]?.message).toContain("IPC 918.4");
    expect(codes(scene(HIGH).head, "air-admittance-valve-check")).toEqual([]);
    const strict = scene(HIGH);
    configure(strict, { aavMinAboveDrainIn: 12 });
    expect(codes(strict.head, "air-admittance-valve-check")).toEqual(["aav_too_low"]);
  });

  it("a system vented only by valves is reported; one vent to the open air clears it (918.7)", () => {
    const found = of(checkVentLayout(scene({ ...HIGH, openAir: false }).head), "air-admittance-valve-check");
    expect(found.map((f) => f.code)).toEqual(["aav_no_open_air_vent"]);
    expect(found[0]?.message).toContain("IPC 918.7");
    const relaxed = scene({ ...HIGH, openAir: false });
    configure(relaxed, { aavRequireOpenAirVent: false });
    expect(codes(relaxed.head, "air-admittance-valve-check")).toEqual([]);
  });

  it.each([undefined, 5])("asks for review when roof evidence is absent at the terminal (roof offset %s)", (shiftFt) => {
    const b = scene({ ...HIGH, omitRoof: true });
    if (shiftFt) roofAt(b, (5 + shiftFt) * FT, -6 * FT, 10);
    const rule = "air-admittance-valve-check";
    expect(of(checkVentLayout(b.head), rule)).toMatchObject([{ code: "aav_open_air_unverified", severity: "warning" }]);
    expect(lint(b.head).filter((f) => f.rule === rule)).toMatchObject([{ subject: "aav_open_air_unverified", severity: "warning" }]);
    configure(b, { aavRequireOpenAirVent: false });
    expect(codes(b.head, rule)).toEqual([]);
  });

  it.each([
    { roofBaseFt: 10, blocked: true },
    { roofBaseFt: 8.5, blocked: true },
    { roofBaseFt: 8, blocked: false },
  ])("checks the 9 ft vent end against the local roof top (base $roofBaseFt ft)", ({ roofBaseFt, blocked }) => {
    const b = scene({ ...HIGH, omitRoof: true });
    roofAt(b, 5 * FT, -6 * FT, roofBaseFt);
    const rule = "air-admittance-valve-check";
    expect(codes(b.head, rule)).toEqual(blocked ? ["aav_no_open_air_vent"] : []);
    expect(lint(b.head).filter((f) => f.rule === rule)).toHaveLength(blocked ? 1 : 0);
  });

  it.each(["free", "cap", "closed-part", "vtr"] as const)("checks an above-roof vent ending in %s (918.7)", (end) => {
    const b = scene({ ...HIGH, openAir: false });
    dryVentedLav(b, "lav-1", 5 * FT, 7 * FT, end);
    roofAt(b, 5 * FT, -6 * FT, 8);
    const rule = "air-admittance-valve-check";
    const expected = end === "cap" ? ["aav_no_open_air_vent"] : end === "closed-part" ? ["aav_open_air_unverified"] : [];
    expect(codes(b.head, rule)).toEqual(expected);
    expect(lint(b.head).filter((f) => f.rule === rule).map((f) => f.subject)).toEqual(expected);
  });

  it("one confirmed outdoor path clears another terminal with no roof evidence on the same drain", () => {
    const b = scene({ ...HIGH, omitRoof: true });
    dryVentedLav(b, "lav-2", 20 * FT);
    roofAt(b, 20 * FT, -6 * FT, 8);
    expect(codes(b.head, "air-admittance-valve-check")).toEqual([]);
  });

  it("a valve on the floor above its fixture is reported (918.3.1)", () => {
    const found = of(checkVentLayout(scene({ ...HIGH, valveLevel: "lvl-2" }).head), "air-admittance-valve-check");
    expect(found.map((f) => f.code)).toEqual(["aav_other_floor"]);
    expect(found[0]?.message).toContain("IPC 918.3.1");
  });

  it("keeps independent findings and acceptances for two violations on the same valve and fixture", () => {
    const b = scene({ ...HIGH, valveLevel: "lvl-2" });
    // This fixture puts the inlet 102 inches above the drain. The synthetic project requires more.
    configure(b, { aavMinAboveDrainIn: 110 });
    const rule = "air-admittance-valve-check";
    expect(codes(b.head, rule).sort()).toEqual(["aav_other_floor", "aav_too_low"]);

    const engine = new LintEngine(ventLayoutRules);
    engine.build(b.head);
    const options = { config: DEFAULT_LINT_CONFIG, onlyRules: [rule] };
    const hits = engine.check(options);
    expect(hits).toHaveLength(2);
    expect(hits.map((f) => f.subject).sort()).toEqual(["aav_other_floor", "aav_too_low"]);
    for (const hit of hits) {
      expect(hit.elementIds).toEqual(["aav-1", "bs-1"]);
      const remaining = engine.check({ ...options, accepted: new Set([hit.id]) });
      expect(remaining).toEqual(hits.filter((other) => other.subject !== hit.subject));
    }
  });

  it("a 1-1/4 in. vent to the valve off a 3 in. drain is under half the drain: reported; 1-1/2 in. is not (918.4 / 906.2)", () => {
    const found = of(checkVentLayout(scene({ ...HIGH, wasteIn: 3, ventIn: 1.25 }).head), "air-admittance-valve-check");
    expect(found.map((f) => f.code)).toEqual(["aav_vent_undersized"]);
    expect(found[0]?.message).toMatch(/1-1\/2 in\. is the least/);
    expect(codes(scene({ ...HIGH, wasteIn: 3, ventIn: 1.5 }).head, "air-admittance-valve-check")).toEqual([]);
  });
});

describe("air admittance valves on a bath group, a standpipe and a kitchen sink, with the soil stack open to the air (IPC 918.3 / 918.7)", () => {
  /** A fixture 2 ft from the trunk at `x` whose own vent ends in an air admittance valve about 16 in. above its base, on its own floor. */
  const valveVented = (b: VentBuilding, id: string, typeId: string, type: ReturnType<typeof fixtureType>, x: number, drainIn = 1.5) => {
    b.place(id, typeId, type, { x, y: -2 * FT }, 2.5 * FT);
    b.ok({ type: "route_run", idPrefix: `${id}-d`, levelId: "lvl-1", domain: "pipe", size: PVC(drainIn), elevationMm: trunkZ(x) + 0.5 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: id, connectorId: "waste" }, points: [{ x, y: -2 * FT }, { x, y: 0 }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
    const runAt = 2.5 * FT + 200;
    b.place(`${id}-aav`, "pt-aav", aavType(), { x, y: -3 * FT }, runAt + 200);
    b.ok({ type: "route_run", idPrefix: `${id}-v`, levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: runAt, system: VENT, from: { kind: "part", partId: id, connectorId: "v" }, points: [{ x, y: -2 * FT, elevationMm: runAt }, { x, y: -3 * FT, elevationMm: runAt }], to: { kind: "part", partId: `${id}-aav`, connectorId: "vent_in" } });
  };
  const STANDPIPE = fixtureType("Laundry Standpipe", { dfu: 2, wasteIn: 2, vent: true, ventZMm: 0, rimMm: 450 });

  /**
   * Water closet, lavatory, tub in a row on a 3 in. branch: the lavatory's individual vent ends in a valve and
   * its drain is the horizontal wet vent for the other two. A standpipe and a kitchen sink further down have
   * their own valves. With `stack`, a 3 in. soil stack joins the branch and goes on up through the roof.
   */
  const scene = (stack: boolean) => {
    const b = new VentBuilding();
    trunk(b);
    onTrunk(b, "wc-1", "pt-wc", WC, 5 * FT, 3, { sizeIn: 3 });
    valveVented(b, "lav-1", "pt-lav", LAV, 6.5 * FT);
    onTrunk(b, "tub-1", "pt-tub", TUB, 8 * FT, 3);
    valveVented(b, "sp-1", "pt-standpipe", STANDPIPE, 12 * FT, 2);
    valveVented(b, "ks-1", "pt-sink", SINK, 15 * FT);
    if (stack) {
      const at = 20 * FT;
      roofAt(b, at, 4 * FT, 11);
      b.ok({ type: "route_run", idPrefix: "stk", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: 9 * FT, flow: "with_points", system: SAN, points: [{ x: at, y: 4 * FT, elevationMm: 9 * FT }, { x: at, y: 4 * FT, elevationMm: trunkZ(at) }, { x: at, y: 0, elevationMm: trunkZ(at) }], to: { kind: "run_branch", segmentId: "trunk-s1" } });
      const riser = b.head.elements["stk-s1"];
      const top = riser?.kind === "run_segment" ? Math.max(riser.start.z, riser.end.z) : 9 * FT;
      b.ok({ type: "route_run", idPrefix: "sv", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: top, system: VENT, points: [{ x: at, y: 4 * FT, elevationMm: top }, { x: at, y: 4 * FT, elevationMm: 12 * FT }] });
    }
    return b;
  };

  it("the valve ends the lavatory's individual vent, the lavatory wet-vents the water closet and tub, and the stack to the open air satisfies 918.7: nothing is reported", () => {
    const analysis = analyzeVentLayout(scene(true).head);
    expect(analysis.findings.map((f) => `${f.rule}/${f.code}`)).toEqual([]);
    const by = Object.fromEntries(analysis.fixtures.map((f) => [f.fixtureId, f.ventedBy]));
    expect(by).toMatchObject({ "lav-1": "own", "wc-1": "wet", "tub-1": "wet", "sp-1": "own", "ks-1": "own" });
  });

  it("without the stack, the same valves are reported once: no vent reaches the open air (918.7); the wet vent itself is still accepted", () => {
    const found = checkVentLayout(scene(false).head);
    expect(found.map((f) => `${f.rule}/${f.code}`)).toEqual(["air-admittance-valve-check/aav_no_open_air_vent"]);
    expect([...(found[0]?.elementIds ?? [])].sort()).toEqual(["ks-1-aav", "lav-1-aav", "sp-1-aav"]);
    expect(found[0]?.message).toContain("IPC 918.7");
  });
});

describe("vent-header-sizing (IPC 904.5 / Table 906.1)", () => {
  /**
   * Two 3 in. stacks, 13 ft tall, two water closets (4 DFU each) on each: 16 DFU in all.
   * Their stack vents rise 2 ft, join in a level header and go out through one riser.
   * The longest way from a stack's base to the open air is 13 + 2 + 25 + 3 = 43 ft:
   * Table 906.1 (3 in. stack, 21 DFU row) allows a 1-1/2 in. vent 32 ft and a 2 in. vent 110 ft.
   */
  const scene = (headerIn: number, terminalFt = 14) => {
    const b = new VentBuilding();
    b.ok({ type: "route_run", idPrefix: "stk-a", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: 9 * FT, flow: "with_points", system: SAN, points: [{ x: 0, y: 0, elevationMm: 9 * FT }, { x: 0, y: 0, elevationMm: -4 * FT }, { x: 40 * FT, y: 0, elevationMm: -4 * FT }] });
    b.ok({ type: "route_run", idPrefix: "stk-b", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: 9 * FT, flow: "with_points", system: SAN, points: [{ x: 20 * FT, y: 5 * FT, elevationMm: 9 * FT }, { x: 20 * FT, y: 5 * FT, elevationMm: -4 * FT }, { x: 20 * FT, y: 0, elevationMm: -4 * FT }], to: { kind: "run_branch", segmentId: "stk-a-s2" } });
    const wc = (id: string, x: number, y: number, stack: string) => {
      b.place(id, "pt-wc", WC, { x: x - 4 * FT, y }, 0);
      b.ok({ type: "route_run", idPrefix: `${id}-d`, levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: -1 * FT, system: SAN, from: { kind: "part", partId: id, connectorId: "waste" }, points: [{ x: x - 4 * FT, y, elevationMm: -1 * FT }, { x, y, elevationMm: -1 * FT }], to: { kind: "run_branch", segmentId: stack } });
    };
    wc("wc-a1", 0, 0, "stk-a-s1");
    wc("wc-b1", 20 * FT, 5 * FT, "stk-b-s1");
    b.place("wc-a2", "pt-wc", WC, { x: 0, y: 4 * FT }, 0);
    b.ok({ type: "route_run", idPrefix: "wc-a2-d", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: -2.5 * FT, system: SAN, from: { kind: "part", partId: "wc-a2", connectorId: "waste" }, points: [{ x: 0, y: 4 * FT, elevationMm: -2.5 * FT }, { x: 0, y: 0, elevationMm: -2.5 * FT }], to: { kind: "run_branch", segmentId: "stk-a-s1" } });
    b.place("wc-b2", "pt-wc", WC, { x: 20 * FT, y: 9 * FT }, 0);
    b.ok({ type: "route_run", idPrefix: "wc-b2-d", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: -2.5 * FT, system: SAN, from: { kind: "part", partId: "wc-b2", connectorId: "waste" }, points: [{ x: 20 * FT, y: 9 * FT, elevationMm: -2.5 * FT }, { x: 20 * FT, y: 5 * FT, elevationMm: -2.5 * FT }], to: { kind: "run_branch", segmentId: "stk-b-s1" } });
    // Stack vent A: up from the top of stack A, across to x = 10 ft, and out through the roof.
    b.ok({ type: "route_run", idPrefix: "sv-a", levelId: "lvl-1", domain: "pipe", size: PVC(headerIn), elevationMm: 9 * FT, system: VENT, points: [{ x: 0, y: 0, elevationMm: 9 * FT }, { x: 0, y: 0, elevationMm: 11 * FT }, { x: 10 * FT, y: 0, elevationMm: 11 * FT }, { x: 10 * FT, y: 0, elevationMm: terminalFt * FT }] });
    const header = Object.values(b.head.elements).find((el) => el.kind === "run_segment" && el.id.startsWith("sv-a") && Math.abs(el.end.x - el.start.x) > 1000);
    // Stack vent B: up from the top of stack B (the route let it settle a little to meet the drain's fall), over to the header.
    const stackB = b.head.elements["stk-b-s1"];
    const topB = stackB?.kind === "run_segment" ? Math.max(stackB.start.z, stackB.end.z) : 9 * FT;
    b.ok({ type: "route_run", idPrefix: "sv-b", levelId: "lvl-1", domain: "pipe", size: PVC(headerIn), elevationMm: topB, system: VENT, points: [{ x: 20 * FT, y: 5 * FT, elevationMm: topB }, { x: 20 * FT, y: 5 * FT, elevationMm: 11 * FT }, { x: 5 * FT, y: 5 * FT, elevationMm: 11 * FT }, { x: 5 * FT, y: 0, elevationMm: 11 * FT }], to: { kind: "run_branch", segmentId: header?.id ?? "" } });
    return b;
  };

  it("holds the 3 in. stack row at 21 DFU and 810 ft, and never borrows a 4 in. row above 102 DFU", () => {
    expect(ventByTable(3, 21, 810)).toMatchObject({ inches: 3, row: { stackIn: 3, dfu: 21 } });
    expect(ventByTable(3, 21, 810.1)).toHaveProperty("reason");
    expect(ventByTable(3, 103, 20)).toHaveProperty("reason");
    expect(ventByTable(4, 103, 20)).toMatchObject({ inches: 2, row: { stackIn: 4, dfu: 140 } });
  });

  it.each([900, 1600])("asks for review beyond the 3 in., 21 DFU row without borrowing a larger stack row (%i ft terminal)", (ft) => {
    const b = scene(2, ft);
    const rule = "vent-header-sizing";
    expect(of(checkVentLayout(b.head), rule)).toMatchObject([{ code: "vent_header_limit_unknown", severity: "warning", message: expect.stringContaining("Table 906.1") }]);
    expect(lint(b.head).filter((f) => f.rule === rule)).toMatchObject([{ subject: "vent_header_limit_unknown", severity: "warning" }]);
  });

  it("a 1-1/2 in. header on two stacks is reported with the summed units and the longest length; 2 in. is left alone", () => {
    const model = scene(1.5).head;
    const found = of(checkVentLayout(model), "vent-header-sizing");
    expect(lint(model).find((f) => f.rule === "vent-header-sizing")?.subject).toBe("vent_header_undersized");
    expect(found.map((f) => f.code)).toEqual(["vent_header_undersized"]);
    expect(found[0]?.message).toMatch(/joins 2 stacks carrying 16 DFU/);
    expect(found[0]?.message).toMatch(/needs 2 in\. \(IPC 904\.5 \/ Table 906\.1\)/);
    expect(codes(scene(2).head, "vent-header-sizing")).toEqual([]);
  });
});
