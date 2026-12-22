/**
 * @jest-environment node
 *
 * The door clearance check (`architecture.door_clearance`) through the script kit, as an agent runs it:
 * MEP elements and components in a door's leaf swing or landing, for native doors and for doors in a
 * linked IFC. The live-job case: a drain stack standing in front of an exterior entry door passes the hard
 * clash check (it never touches the door) and is reported here.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, type BimElement, type LinkedSurfaceSource, type ModelState } from "@permitzip/bim-kernel";
import type { Finding } from "@permitzip/bim-lint";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, checks, defineScript, equipment, modelSliceSchema, routes, runScript, searchReference, sliceModel, units, type CheckRuleInfo } from "../src";

const RULE = "architecture.door_clearance";
const EXT = "architecture.exterior_door_landing";
const RULES = [RULE, EXT];
const IN = 25.4;
const FT = 304.8;
const READS = { levels: true, linked: true, kinds: ["wall", "opening", "element_type", "beam", "part", "part_type", "run_segment", "run_fitting", "mep_system", "component"] };

function baseModel(): ModelState {
  const level = { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 } as unknown as BimElement;
  return { modelId: "door-clearance-test", revision: asRevision(1), elements: { L1: level }, connections: [], settings: DEFAULT_SETTINGS };
}

/** A linked architectural model with one 36 x 80 in. door in a 6 in. wall along +x at y = 0, centred at x = 20 ft. */
const LINKED_DOOR_X = 20 * FT;
const LINKED: readonly LinkedSurfaceSource[] = [
  {
    modelId: "ifc-arch-01",
    label: "Synthetic Architecture.ifc",
    discipline: "architecture",
    storeys: [{ name: "Level 1", elevationMm: 0 }],
    elements: [
      {
        globalId: "ifc-door-entry",
        name: "Single-Flush 36 x 80",
        ifcClass: "IfcDoor",
        kind: "door",
        storey: "Level 1",
        box: [LINKED_DOOR_X - 18 * IN, -3 * IN, 0, LINKED_DOOR_X + 18 * IN, 3 * IN, 80 * IN],
        hull: [LINKED_DOOR_X - 18 * IN, -3 * IN, LINKED_DOOR_X + 18 * IN, -3 * IN, LINKED_DOOR_X + 18 * IN, 3 * IN, LINKED_DOOR_X - 18 * IN, 3 * IN],
      },
    ],
  },
];

const mm = (v: number) => units.mm(Math.round(v));
const pipe = routes.pipe(units.in(2), "pvc");
const SAN = { id: "sys-san", kind: "sanitary" as const, name: "Sanitary" };

interface Run {
  readonly door: string;
  readonly interior: string;
  readonly ids: Readonly<Record<string, string>>;
  readonly found: readonly Finding[];
  readonly hard: readonly Finding[];
  readonly ibc: readonly Finding[];
  readonly kit: readonly Finding[];
  readonly legacy: readonly Finding[];
  readonly exception: readonly Finding[];
  readonly involvingSink: readonly Finding[];
  readonly kit48: readonly Finding[];
  readonly rules: readonly CheckRuleInfo[];
  readonly refusals: readonly string[];
}

async function run(linked: readonly LinkedSurfaceSource[] = []): Promise<Run> {
  const script = defineScript({
    kind: "layout",
    reads: READS,
    parameters: {},
    run(ctx) {
      const level = "L1";
      // An exterior wall along +x with an exterior 36 x 80 in. entry door at x = 6 ft that swings to +y.
      const wall = building.wall(ctx, { level, from: { x: mm(0), y: mm(0) }, to: { x: mm(12 * FT), y: mm(0) }, thickness: units.in(6), height: units.ft(9) });
      const door = building.door(ctx, { wall, along: units.ft(6), width: units.in(36), height: units.in(80), mark: "E-1", swing: "inward", external: true });
      // An interior wall 30 ft away with a door whose leaf swings over a sink it hits.
      const inner = building.wall(ctx, { level, from: { x: mm(0), y: mm(30 * FT) }, to: { x: mm(12 * FT), y: mm(30 * FT) }, thickness: units.in(4.5), height: units.ft(9) });
      const interior = building.door(ctx, { wall: inner, along: units.ft(6), width: units.in(36), height: units.in(96), mark: "I-1", swing: "inward", hinge: "left" });

      // 1. The drain stack 12 in. in front of the exterior door's face.
      const stack = routes.along(ctx, { id: "stack", level, domain: "pipe", size: pipe, system: SAN, height: units.ft(0), points: [{ x: mm(6 * FT + 4 * IN), y: mm(15 * IN), height: units.ft(0) }, { x: mm(6 * FT + 4 * IN), y: mm(15 * IN), height: units.ft(8.5) }] });
      // 2. A pipe above the 80 in. head, crossing in front of the door: clears it.
      const overhead = routes.along(ctx, { id: "overhead", level, domain: "pipe", size: pipe, system: SAN, height: units.ft(8.5), points: [{ x: mm(2 * FT), y: mm(24 * IN) }, { x: mm(10 * FT), y: mm(24 * IN) }] });
      // 3. A sink beside the door, 4 ft along the wall from its edge: outside both landings.
      const beside = equipment.place(ctx, { id: "beside", level, type: "builtin:plumbing-mop-sink@1", at: { x: mm(11 * FT), y: mm(18 * IN) }, mark: "MS-1" });
      // 4. A 24 in. sink whose near edge is 40 in. out from the wall face on the far (-y) side: past a 36 in. IRC landing, inside a 44 in. IBC one.
      const deep = equipment.place(ctx, { id: "deep", level, type: "builtin:plumbing-mop-sink@1", at: { x: mm(6 * FT), y: mm(-(3 + 40 + 12) * IN) }, mark: "MS-2" });
      // 5. A water heater in the interior door's swing (both the swing and the landing).
      const swing = equipment.place(ctx, { id: "swing", level, type: "builtin:plumbing-water-heater-tank@1", at: { x: mm(5.5 * FT), y: mm(30 * FT + 22 * IN) }, mark: "WH-1" });
      // The 96 in. leaf can strike a crossing pipe above the landing screen.
      const high = routes.along(ctx, { id: "high", level, domain: "pipe", size: pipe, system: SAN, height: units.in(87), points: [{ x: mm(2 * FT), y: mm(30 * FT + 17 * IN) }, { x: mm(10 * FT), y: mm(30 * FT + 17 * IN) }] });
      // 6. A 24 in. sink in front of the linked door, its near edge 10 in. out from the door's face.
      const linkedPart = equipment.place(ctx, { id: "linked-part", level, type: "builtin:plumbing-mop-sink@1", at: { x: mm(LINKED_DOOR_X), y: mm((3 + 10 + 12) * IN) }, mark: "MS-3" });

      // 7. A switch on the wall face beside the exterior door, 48 in. up: an allowed protruding object, not flagged.
      const wallSwitch = equipment.place(ctx, { id: "switch", level, type: "builtin:switch-single-pole@1", at: { x: mm(7.6 * FT), y: mm(3.5 * IN) }, height: units.in(48), mark: "S-1" });
      // 8. An overhead rolling door 60 ft away with a sink in front of it: no landing to check.
      const garage = building.wall(ctx, { level, from: { x: mm(60 * FT), y: mm(0) }, to: { x: mm(76 * FT), y: mm(0) }, thickness: units.in(6), height: units.ft(12) });
      building.door(ctx, { wall: garage, along: units.ft(8), width: units.ft(9), height: units.ft(8), mark: "G-1", operation: "ROLLINGUP" });
      const rolling = equipment.place(ctx, { id: "rolling", level, type: "builtin:plumbing-mop-sink@1", at: { x: mm(68 * FT), y: mm(24 * IN) }, mark: "MS-4" });

      const found = checks.clashes(ctx, { types: ["door_clearance"], scope: "all", maxFindings: 100 });
      const hard = checks.clashes(ctx, { types: ["hard"], scope: "all", maxFindings: 100 });
      const ibc = checks.clashes(ctx, { onlyRules: RULES, scope: "all", maxFindings: 100, ruleParams: { [RULE]: { code_basis: "IBC 1010.1.5" }, [EXT]: { code_basis: "IBC 1010.1.5" } } });
      const kit = checks.doorClearance(ctx, { codeBasis: "IBC 1010.1.5" });
      const legacy = checks.doorClearance(ctx, { codeBasis: "IBC 1010.1.6", ids: [deep.id], involving: true });
      const exception = checks.doorClearance(ctx, { codeBasis: "IBC 1010.1.5 Exception" });
      const involvingSink = checks.doorClearance(ctx, { codeBasis: "IBC 1010.1.5", ids: [deep.id], involving: true });
      const kit48 = checks.doorClearance(ctx, { landingDepth: units.in(30), includeLinked: false });
      const refusals: string[] = [];
      const bads: Readonly<Record<string, Readonly<Record<string, number>>>>[] = [{ [RULE]: { depth: 40 } }, { [RULE]: { landing_depth_in: 500 } }, { "no-such-rule": { x: 1 } }];
      for (const bad of bads) {
        try {
          checks.clashes(ctx, { onlyRules: [RULE], ruleParams: bad });
          refusals.push("accepted");
        } catch (e) {
          refusals.push((e as Error).message);
        }
      }
      ctx.report("out", {
        door, interior,
        ids: { high: high.segment(1), switch: wallSwitch.id, rolling: rolling.id, stack1: stack.segment(1), overhead: overhead.segment(1), beside: beside.id, deep: deep.id, swing: swing.id, linkedPart: linkedPart.id },
        found, hard, ibc, kit, legacy, exception, involvingSink, kit48, rules: checks.rules(ctx, { ids: RULES }), refusals,
      });
    },
  });
  const slice = modelSliceSchema.parse(sliceModel(baseModel(), script.manifest.reads, [], SERVER_FEATURES, {}, { linkedSources: linked }));
  const output = await runScript(script, { slice, values: {}, scriptHash: "door-clearance" });
  if (output.kind !== "edits") throw new Error(`script stopped: ${JSON.stringify(output)}`);
  return output.report?.find((r) => r.label === "out")?.value as Run;
}

const on = (fs: readonly Finding[], id: string) => fs.filter((f) => f.elementIds.includes(id));

describe("door clearance: MEP and components in a door's swing or landing", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("checks rotated landings and tall swings at the hosted sill, excluding beams removed before the door", async () => {
    const script = defineScript({
      kind: "layout", reads: READS, parameters: {},
      run(ctx) {
        const level = "L1";
        // Local +x points north. The beam at y = 15 in. crosses the leaf, the one at -15 in. only the landing.
        const at = (x: number, y: number) => ({ x: units.in(600 - y), y: units.in(240 + x) });
        const wall = building.wall(ctx, {
          level, from: at(0, 0), to: at(144, 0), thickness: units.in(6), height: units.ft(10), base: { offset: units.in(8) },
        });
        const door = building.door(ctx, {
          wall, along: units.ft(6), width: units.in(36), height: units.in(96), sill: units.in(4),
          swing: "inward", hinge: "left", external: true,
        });
        const beam = (id: string, y: number, top: number) => building.beam(ctx, {
          level, id, from: at(30, y), to: at(114, y), width: units.in(4), depth: units.in(4), baseOffset: units.in(top),
        });
        // Sill = 12 in., landing headroom plane = 92 in., leaf head = 108 in.
        beam("below", -15, 10);
        beam("landing", -15, 95);
        beam("above-landing", -15, 98);
        beam("leaf-only", 15, 111);
        beam("clear", 15, 114);
        const old = beam("removed", -15, 48);
        const temp = beam("temporary", -15, 60);
        ctx.edit({ type: "set_element_phases", ids: [old], phaseCreated: "phase-existing", phaseDemolished: "phase-new" });
        ctx.edit({ type: "set_element_phases", ids: [temp], phaseCreated: "phase-new", phaseDemolished: "phase-new" });
        const hits = checks.doorClearance(ctx);
        expect(on(hits, "removed")).toEqual([]);
        expect(on(hits, "temporary")).toHaveLength(1);
        expect(on(hits, "landing")).toEqual([expect.objectContaining({ rule: EXT, at: expect.objectContaining({ z_ft: expect.closeTo(1, 2) }) })]);
        expect(on(hits, "leaf-only")).toEqual([expect.objectContaining({ rule: RULE, message: expect.stringContaining("leaf swing below the head") })]);
        expect(on(hits, door)).toHaveLength(3);
        expect(checks.clashes(ctx, { types: ["door_clearance"], scope: "all" }).map((f) => f.id).sort()).toEqual(hits.map((f) => f.id).sort());
      },
    });
    const slice = modelSliceSchema.parse(sliceModel(baseModel(), script.manifest.reads, [], SERVER_FEATURES));
    const output = await runScript(script, { slice, values: {}, scriptHash: "door-clearance-rotated" });
    if (output.kind !== "edits") throw new Error(JSON.stringify(output));
  });

  it("checks the actual beam body against native and linked door landings", async () => {
    const script = defineScript({
      kind: "layout", reads: READS, parameters: {},
      run(ctx) {
        const level = "L1";
        const at = (x: number, y: number) => ({ x: units.in(x), y: units.in(y) });
        const wall = building.wall(ctx, { level, from: at(0, 0), to: at(144, 0), thickness: units.in(6), height: units.ft(10) });
        const door = building.door(ctx, { wall, along: units.ft(6), width: units.in(36), height: units.in(80), external: true });
        const beam = (id: string, x0: number, x1: number, z0: number, z1 = z0) => building.beam(ctx, {
          level, id, from: at(x0, -21), to: at(x1, -21), width: units.in(4), depth: units.in(4),
          startOffset: units.in(z0), endOffset: units.in(z1),
        });
        beam("girt", 30, 114, 36);
        beam("linked-girt", 200, 280, 36);
        beam("header", 30, 114, 88);
        beam("jamb", 93, 114, 36); // 18 in. half width plus the 3 in. jamb allowance
        // At the landing's left edge (51 in.), the underside is already over 80 in.
        beam("rising", 0, 120, 65, 125);
        beam("descending", 0, 120, 125, 65);
        const hits = checks.doorClearance(ctx);
        const grouped = checks.clashes(ctx, { types: ["door_clearance"], scope: "all" });
        const native = checks.doorClearance(ctx, { includeLinked: false });
        expect(grouped.map(f => f.id).sort()).toEqual(hits.map(f => f.id).sort());
        expect(hits).toHaveLength(3);
        expect(native).toHaveLength(2);
        for (const id of ["girt", "descending"]) {
          expect(on(native, id)).toEqual([expect.objectContaining({ rule: EXT, severity: "error", elementIds: expect.arrayContaining([door, id]) })]);
        }
        expect(on(hits, "linked-girt")).toEqual([expect.objectContaining({
          rule: RULE, severity: "warning", linked: [expect.objectContaining({ globalId: "ifc-door-entry" })],
        })]);
      },
    });
    const slice = modelSliceSchema.parse(sliceModel(baseModel(), script.manifest.reads, [], SERVER_FEATURES, {}, { linkedSources: LINKED }));
    const output = await runScript(script, { slice, values: {}, scriptHash: "door-clearance-beam" });
    if (output.kind !== "edits") throw new Error(JSON.stringify(output));
  });

  it("flags the drain stack in front of the exterior door as an error, citing the code basis, where the hard clash check passes", async () => {
    const r = await run();
    const stack = on(r.found, r.ids.stack1!);
    expect(stack).toHaveLength(1);
    // The error has its own rule id, so an accepted warning about this door never hides it.
    expect(stack[0]).toMatchObject({ rule: EXT, severity: "error" });
    expect(stack[0]!.elementIds).toEqual(expect.arrayContaining([r.door, r.ids.stack1]));
    expect(stack[0]!.message).toMatch(/Door E-1 \(exterior\)/);
    expect(stack[0]!.message).toMatch(/landing/);
    expect(stack[0]!.message).toMatch(/IRC R311\.3\/VRC 36 in\./);
    // The gap the live job found: no hard clash, because the pipe never touches the door.
    expect(on(r.hard, r.ids.stack1!).filter((f) => f.elementIds.includes(r.door))).toHaveLength(0);
  });

  it("does not flag a pipe above the door head or a sink beside the door outside the landing", async () => {
    const r = await run();
    expect(on(r.found, r.ids.overhead!)).toHaveLength(0);
    expect(on(r.found, r.ids.beside!)).toHaveLength(0);
  });

  it("leaves an allowed protruding object on the wall and the front of an overhead rolling door alone", async () => {
    const r = await run();
    expect(on(r.found, r.ids.switch!)).toHaveLength(0);
    expect(on(r.found, r.ids.rolling!)).toHaveLength(0);
  });

  it("reports the interior door's leaf swing as a warning", async () => {
    const r = await run();
    const swing = on(r.found, r.ids.swing!);
    expect(swing).toHaveLength(1);
    expect(swing[0]).toMatchObject({ rule: RULE, severity: "warning" });
    expect(swing[0]!.elementIds).toContain(r.interior);
    expect(swing[0]!.message).toMatch(/leaf swing and .*landing/);
  });

  it("uses the 44 in. IBC landing when ruleParams picks IBC 1010.1.5", async () => {
    const r = await run();
    expect(on(r.found, r.ids.deep!)).toHaveLength(0);
    const deep = on(r.ibc, r.ids.deep!);
    expect(deep).toHaveLength(1);
    // Only the selected sink is named, even with another obstruction at the same door.
    expect(r.involvingSink).toEqual(deep);
    expect(deep[0]!.message).toContain("2021 IBC 1010.1.5/VCC 44 in.");
    expect(r.legacy.map((f) => f.id)).toEqual([deep[0]!.id]);
    expect(r.legacy[0]!.message).toContain("IBC 1010.1.6 (legacy preset) 44 in.");
  });

  it("the IBC 1010.1.5 exception for R-3, U and in-unit R-2 doors stops the landing at 36 in. and names the exception", async () => {
    const r = await run();
    // The sink 40 in. out is past a 36 in. landing, as under the IRC preset.
    expect(on(r.exception, r.ids.deep!)).toHaveLength(0);
    expect(r.exception.map((f) => f.id).sort()).toEqual(r.found.filter((f) => RULES.includes(f.rule)).map((f) => f.id).sort());
    expect(r.exception.length).toBeGreaterThan(0);
    for (const f of r.exception) expect(f.message).toContain("2021 IBC 1010.1.5 Exc. (R-3, U, R-2 unit)/VCC 36 in.");
  });

  it("checks.doorClearance runs the rule alone, with its code basis and a depth of the project's own", async () => {
    const r = await run(LINKED);
    expect(r.kit.every((f) => RULES.includes(f.rule))).toBe(true);
    expect(r.kit.map((f) => f.id).sort()).toEqual(r.ibc.map((f) => f.id).sort());
    // A 30 in. landing: the sink 40 in. out is clear, the stack 12 in. out is not; includeLinked: false leaves the linked door out.
    expect(on(r.kit48, r.ids.deep!)).toHaveLength(0);
    expect(on(r.kit48, r.ids.stack1!)[0]?.message).toMatch(/30 in\. set \(basis IRC R311\.3\/VRC\)/);
    expect(on(r.kit48, r.ids.linkedPart!)).toHaveLength(0);
  });

  it("is found in the reference from the words a person would use", () => {
    const top = (query: string) => searchReference(query).slice(0, 5).map((h) => `${h.kind}:${h.name}`);
    expect(top("pipe in front of door")).toEqual(expect.arrayContaining(["function:checks.doorClearance"]));
    expect(top("girt blocking door")).toEqual(expect.arrayContaining(["function:checks.doorClearance"]));
    expect(top("door landing clearance IRC R311.3")).toEqual(expect.arrayContaining(["function:checks.doorClearance"]));
    expect(top("washer box blocking exterior door")).toEqual(expect.arrayContaining(["example:door-clearance-mep"]));
  });

  it("refuses an unknown parameter, an out-of-range value and an unknown rule", async () => {
    const r = await run();
    expect(r.refusals[0]).toMatch(/has no parameter "depth".*code_basis, landing_depth_in, width_allowance_in/);
    expect(r.refusals[1]).toMatch(/landing_depth_in/);
    expect(r.refusals[2]).toMatch(/"no-such-rule", which is no check rule/);
  });

  it("lists the two rules and their parameters in checks.rules: a warning and, under its own id, the exterior landing error", async () => {
    const r = await run();
    expect(r.rules.map((x) => [x.id, x.severity])).toEqual([[RULE, "warning"], [EXT, "error"]]);
    for (const rule of r.rules) {
      expect(rule).toMatchObject({ pack: "architecture", source: "addon" });
      expect(rule.rulesets).toEqual(expect.arrayContaining(["coordination", "default", "issue"]));
      expect(rule.parameters.map((p) => [p.name, p.value])).toEqual([["code_basis", "IRC R311.3"], ["landing_depth_in", 0], ["width_allowance_in", 3]]);
    }
  });

  it("checks the full leaf height even above the landing screen", async () => {
    const r = await run();
    const hits = on(r.found, r.ids.high!);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.message).toContain("leaf swing");
    expect(hits[0]?.message).not.toContain("landing");
  });

  it("keeps the translated centre when the short edge of a linked door comes first", async () => {
    const x = LINKED_DOOR_X - 25 * IN;
    const y = 25 * IN;
    const source = LINKED[0]!;
    const linked = { ...source.elements[0]!, box: [x - 3 * IN, y - 18 * IN, 0, x + 3 * IN, y + 18 * IN, 80 * IN] as const };
    const { hull: _hull, ...boxOnly } = linked;
    const r = await run([{ ...source, elements: [boxOnly] }]);
    const hits = on(r.found, r.ids.linkedPart!);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.at?.x_ft).toBeCloseTo(x / FT, 4);
    expect(hits[0]!.at?.y_ft).toBeCloseTo(y / FT, 4);
    expect(on(r.kit48, r.ids.linkedPart!)).toHaveLength(0);
  });

  it("flags a part in front of a linked IFC door, with the door's GlobalId", async () => {
    const r = await run(LINKED);
    const part = on(r.found, r.ids.linkedPart!);
    expect(part).toHaveLength(1);
    expect(part[0]).toMatchObject({ rule: RULE, severity: "warning" });
    expect(part[0]!.linked).toEqual([expect.objectContaining({ modelId: "ifc-arch-01", globalId: "ifc-door-entry", ifcClass: "IfcDoor" })]);
    expect(part[0]!.message).toMatch(/Linked door "Single-Flush 36 x 80"/);
    expect(part[0]!.message).toMatch(/landing/);
    // No linked model: nothing to check it against.
    const none = await run();
    expect(on(none.found, none.ids.linkedPart!)).toHaveLength(0);
  });
});
