/**
 * @jest-environment node
 *
 * Small air terminals in the built-in library (small ceiling diffusers,
 * sidewall registers, return filter grilles, hooded wall caps, a dryer cap and
 * intake hoods), `PartBuilder.terminalParams`, the refusal `equipment.place`
 * gives a value the type doesn't declare, and `mechanical.linkSystems` members
 * an air source can't serve.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { AIR_DEVICE_SCHEDULE } from "@permitzip/bim-pack-mechanical";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import {
  builtinPartType,
  DEFAULT_SETTINGS,
  connectorRoleOf,
  terminalFlowOf,
  executeCommand,
  partTypeIssues,
  resolveConnectors,
  scheduleV2Paper,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PartInstance,
  type Revision,
  type RunSegment,
} from "@permitzip/bim-kernel";
import { building, defineScript, equipment, mechanical, parts, routes, runScript, sliceModel, units, type ScriptContext, type ScriptOutput } from "../src";

installFirstPartyAddOns();

const ft = units.ft;
const inch = units.in;
const IN = 25.4;

const CEILING = ["supply-diffuser-10", "supply-diffuser-12", "return-filter-grille-14", "return-filter-grille-16", "return-filter-grille-20"];
const REGISTERS = ["sidewall-register-10x6", "sidewall-register-14x6"];
const CAPS = ["wall-cap-4", "wall-cap-6", "dryer-wall-cap-4", "intake-hood-6", "intake-hood-8"];
const ALL = [...CEILING, ...REGISTERS, ...CAPS].map((k) => `builtin:${k}@1`);

function emptyModel(): ModelState {
  const m: ModelState = { modelId: "small-air-terminals", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return withUpgradePolicy(() => true, () => {
    const r = executeCommand(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    if (!r.ok) throw new Error(r.error.message);
    return r.model;
  });
}

function apply(m: ModelState, output: ScriptOutput): ModelState {
  if (output.kind !== "edits") return m;
  let cur = m;
  withUpgradePolicy(() => true, () => {
    for (const b of output.batches) {
      for (const cmd of b.commands) {
        const r = executeCommand(cur, cmd);
        if (!r.ok) throw new Error(`${cmd.type}: ${r.error.message}`);
        cur = r.model;
      }
    }
  });
  return cur;
}

async function run(body: (ctx: ScriptContext) => void, start: ModelState = emptyModel()): Promise<{ output: ScriptOutput; model: ModelState }> {
  const s = defineScript({
    kind: "layout",
    reads: { levels: true, kinds: ["wall", "part_type", "part", "run_segment", "run_fitting", "mep_system", "service_link"] },
    parameters: {},
    run: body,
  });
  const output = await runScript(s, { slice: sliceModel(start, s.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: `sha256:${"7".repeat(64)}` });
  return { output, model: apply(start, output) };
}

const parts_ = (m: ModelState) => Object.values(m.elements).filter((e): e is PartInstance => e.kind === "part");
const byMark = (m: ModelState, mark: string) => {
  const p = parts_(m).find((e) => e.mark === mark);
  if (!p) throw new Error(`no part ${mark}`);
  return p;
};
const ductFlows = (m: ModelState) =>
  Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.domain === "duct").map((s) => s.flow);

it("routes one transfer flow between two grilles without a return system", async () => {
  const kind = "mechanical.transfer_air";
  expect(parts.systemKinds("duct").map((s) => s.id)).toContain(kind);
  expect(parts.systemKinds("pipe").map((s) => s.id)).not.toContain(kind);
  const { model } = await run((ctx) => {
    const terminals = (["out", "in"] as const).map((flowDirection, i) => {
      const type = "demo.grille-" + flowDirection;
      const g = parts.part("Transfer grille", { type, category: "air_terminal" });
      g.box({ length: inch(10), width: inch(10), height: inch(2) });
      g.connector("top", { id: "neck", label: "Neck", domain: "duct", systemKind: kind, shape: "round", diameter: inch(6), flowDirection });
      g.terminalParams();
      ctx.edit({ type: "save_part_types", types: [{ typeId: type, definition: g.build() }] });
      return equipment.place(ctx, { type, level: "L1", mark: "TG-" + i, at: { x: ft(2 + 6 * i), y: ft(4) }, height: ft(8), values: { airflow: 75 } });
    });
    routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(inch(6)), system: { id: "jumper", kind },
      from: terminals[0]!.connector("neck"), to: terminals[1]!.connector("neck"), height: ft(10),
      points: [{ x: ft(2), y: ft(4) }, { x: ft(8), y: ft(4) }] });
  });
  expect(model.elements.jumper).toMatchObject({ kind: "mep_system", systemKind: kind, domain: "duct" });
  expect(ductFlows(model)).toEqual([75, 75, 75]);
  const source = byMark(model, "TG-0");
  const delivery = byMark(model, "TG-1");
  expect(connectorRoleOf(model.elements, source, "neck")).toBe("source");
  expect(connectorRoleOf(model.elements, delivery, "neck")).toBe("load");
  expect(terminalFlowOf(model.elements, source, "neck")).toMatchObject({
    terminals: [{ partId: delivery.id, flow: 75 }], scheduledFlow: 75, connectedFlow: 75, state: "matches",
  });
  expect(JSON.stringify(scheduleV2Paper(model, AIR_DEVICE_SCHEDULE))).toContain('"75 CFM"');
  for (const mark of ["TG-0", "TG-1"]) expect(byMark(model, mark).links?.neck).toBeDefined();
});

describe("small air terminals in the built-in library", () => {
  it.each(ALL)("%s is a versioned air terminal with the builtin terminals' params, connectors, symbol and tags", (id) => {
    expect(id).toMatch(/^builtin:[a-z0-9-]+@1$/);
    const def = builtinPartType(id)?.definition;
    if (!def) throw new Error(`missing ${id}`);
    expect(def.category).toBe("air_terminal");
    expect(def.source).toEqual({ kind: "builtin", libraryVersion: expect.any(String) });
    expect(partTypeIssues(def)).toEqual([]);
    // The same instance parameters as builtin:supply-diffuser-24@1.
    const reference = builtinPartType("builtin:supply-diffuser-24@1")!.definition;
    expect(def.instanceParams.map((p) => [p.name, p.kind, p.unit ?? null])).toEqual(reference.instanceParams.map((p) => [p.name, p.kind, p.unit ?? null]));
    expect(def.tagFields).toEqual(["mark", "airflow"]);
    expect(def.symbol.length).toBeGreaterThanOrEqual(3);
    // One duct connector carries the part's airflow; at most one more is the opening to outdoors.
    const duct = def.connectors.filter((c) => c.domain === "duct" && !c.openAsDesigned);
    expect(duct).toHaveLength(1);
    expect(duct[0]!.flow).toEqual({ param: "airflow" });
    expect(duct[0]!.shape).toBe("round");
    expect(def.connectors.filter((c) => c.openAsDesigned).every((c) => c.endType === "mechanical.atmosphere" && c.flow === undefined)).toBe(true);
  });

  it("sizes the necks and services as named", () => {
    const neck = (id: string) => {
      const c = resolveConnectors(builtinPartType(`builtin:${id}@1`)!.definition).find((x) => !x.openAsDesigned)!;
      return [c.systemKind, Math.round((c.diameter ?? 0) / IN)];
    };
    expect(neck("supply-diffuser-10")).toEqual(["supply_air", 6]);
    expect(neck("supply-diffuser-12")).toEqual(["supply_air", 8]);
    expect(neck("sidewall-register-10x6")).toEqual(["supply_air", 6]);
    expect(neck("return-filter-grille-14")).toEqual(["return_air", 8]);
    expect(neck("return-filter-grille-20")).toEqual(["return_air", 12]);
    expect(neck("wall-cap-4")).toEqual(["exhaust_air", 4]);
    expect(neck("wall-cap-6")).toEqual(["exhaust_air", 6]);
    expect(neck("dryer-wall-cap-4")).toEqual(["exhaust_air", 4]);
    expect(neck("intake-hood-6")).toEqual(["outside_air", 6]);
  });

  it("gives wall caps a gravity damper and a bird screen, and the dryer cap no screen", () => {
    const values = (id: string) => builtinPartType(`builtin:${id}@1`)!.definition.typeValues;
    expect(values("wall-cap-4")).toMatchObject({ backdraft_damper: true, bird_screen: true });
    expect(values("wall-cap-6")).toMatchObject({ backdraft_damper: true, bird_screen: true });
    expect(values("dryer-wall-cap-4")).toMatchObject({ backdraft_damper: true, bird_screen: false });
    expect(values("intake-hood-6")).toMatchObject({ backdraft_damper: false, bird_screen: true });
    // The damper and the screen are drawn: one more solid each.
    const solids = (id: string) => builtinPartType(`builtin:${id}@1`)!.definition.geometry.length;
    expect(solids("wall-cap-4") - solids("dryer-wall-cap-4")).toBe(1);
    expect(solids("wall-cap-4") - solids("intake-hood-6")).toBe(1);
    // Wall caps and registers mount on a wall face.
    for (const id of [...REGISTERS, ...CAPS]) expect(builtinPartType(`builtin:${id}@1`)!.definition.hosting).toBe("wall_face");
  });

  it("places them with airflow and room, mounts a cap outside the facade and routes a duct into its collar", async () => {
    const { model: m } = await run((ctx) => {
      const facade = building.wall(ctx, { level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, thickness: inch(6), height: ft(10) });
      equipment.place(ctx, { level: "L1", type: "builtin:supply-diffuser-12@1", at: { x: ft(4), y: ft(8) }, height: ft(8), mark: "SD-1", values: { airflow: 140, room: "Living" } });
      equipment.place(ctx, { level: "L1", type: "builtin:sidewall-register-10x6@1", onWall: { wall: facade, along: ft(4), side: 1 }, height: ft(7), mark: "SR-1", values: { airflow: 60 } });
      const cap = equipment.place(ctx, { level: "L1", type: "builtin:wall-cap-6@1", onWall: { wall: facade, along: ft(10), side: -1 }, height: ft(9), mark: "WC-1", values: { airflow: 90, room: "Bath" } });
      routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(inch(6)), system: { id: "ea", kind: "exhaust_air", name: "Exhaust" }, points: [{ x: ft(10), y: ft(6) }], to: cap.connector("inlet") });
    });
    const sd = byMark(m, "SD-1");
    expect(sd.values).toEqual({ airflow: 140, room: "Living" });
    const cap = byMark(m, "WC-1");
    // On the outside face (y = -3 in.), facing out: local +y is world -y.
    expect(cap.position.y).toBeCloseTo(-3 * IN, 1);
    expect(cap.rotationDeg).toBe(180);
    expect(cap.host).toMatchObject({ kind: "wall_face", side: -1 });
    // The duct reached the collar 8 in. back from the face, 2 in. inside the wall's inner face, at the hood's mid-height, and carries the cap's airflow.
    const seg = Object.values(m.elements).find((e): e is RunSegment => e.kind === "run_segment")!;
    const ends = [seg.start, seg.end].sort((a, b) => a.y - b.y);
    expect(ends[0]!.y).toBeCloseTo(-3 * IN + 8 * IN, 0);
    expect(ends[0]!.z).toBeCloseTo(9 * 304.8 + 4.5 * IN, 0);
    expect(ductFlows(m)).toEqual([90]);
    // The air device schedule lists them with their CFM.
    const paper = JSON.stringify(scheduleV2Paper(m, AIR_DEVICE_SCHEDULE));
    for (const text of ["SD-1", "SR-1", "WC-1", '"140 CFM"', '"60 CFM"', '"90 CFM"', "Exterior wall cap, hooded", "Sidewall register"]) expect(paper).toContain(text);
  });
});

describe("intake hood as the outdoor air duct's source", () => {
  it("carries the unit's outdoor airflow from the hood to the unit, on every leg", async () => {
    const { model: m } = await run((ctx) => {
      const facade = building.wall(ctx, { level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, thickness: inch(6), height: ft(10) });
      const erv = parts.part("ERV", { type: "120", category: "mechanical_equipment" });
      erv.box({ length: inch(30), width: inch(20), height: inch(12) });
      erv.connector("back", { id: "oa", label: "Outdoor air", domain: "duct", systemKind: "outside_air", shape: "round", diameter: inch(6), flowDirection: "in", flow: 120 });
      ctx.edit({ type: "save_part_types", types: [{ typeId: "t.erv", definition: erv.build() }] });
      // The ERV's collar is 9'-6" up: its base at 9'-0", half its 12 in. height.
      const unit = equipment.place(ctx, { level: "L1", type: "t.erv", at: { x: ft(14), y: ft(6) }, height: ft(9), mark: "ERV-1" });
      const hood = equipment.place(ctx, { level: "L1", type: "builtin:intake-hood-6@1", onWall: { wall: facade, along: ft(4), side: -1 }, height: units.mm(9.5 * 304.8 - 5 * IN), mark: "IH-1" });
      routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(inch(6)), system: { id: "oa", kind: "outside_air", name: "Outdoor air" }, points: [{ x: ft(4), y: ft(6) }], from: hood.connector("outlet"), to: unit.connector("oa") });
    });
    const flows = ductFlows(m);
    expect(flows.length).toBeGreaterThanOrEqual(2);
    expect(flows.every((f) => f === 120)).toBe(true);
  });
});

describe("PartBuilder.terminalParams and equipment.place values", () => {
  const drawGrille = (terminal: boolean) => {
    const g = parts.part("Exhaust grille, ceiling", { type: "8x8", category: "air_terminal" });
    g.box({ length: inch(8), width: inch(8), height: inch(2) });
    g.connector("top", { id: "neck", label: "Neck", domain: "duct", systemKind: "exhaust_air", shape: "round", diameter: inch(6), flowDirection: "out" });
    if (terminal) g.terminalParams({ airflow: 50 });
    return g.build();
  };

  it("declares airflow and room, puts the airflow on the duct neck and tags it", () => {
    const def = drawGrille(true);
    expect(def.instanceParams).toEqual([
      expect.objectContaining({ name: "airflow", kind: "number", unit: "cfm", min: 0, default: 50 }),
      expect.objectContaining({ name: "room", kind: "text" }),
    ]);
    expect(def.connectors[0]!.flow).toEqual({ param: "airflow" });
    expect(def.tagFields).toEqual(["mark", "airflow"]);
    // Without it, a drawn grille has neither.
    const bare = drawGrille(false);
    expect(bare.instanceParams).toEqual([]);
    expect(bare.connectors[0]!.flow).toBeUndefined();
  });

  it("refuses a negative default and keeps a connector's own flow", () => {
    const g = parts.part("Grille", { type: "x", category: "air_terminal" });
    expect(() => g.terminalParams({ airflow: -1 })).toThrow(/airflow is a default in CFM from 0/);
    const fixed = parts.part("Grille", { type: "fixed", category: "air_terminal" });
    fixed.box({ length: inch(8), width: inch(8), height: inch(2) });
    fixed.connector("top", { id: "neck", label: "Neck", domain: "duct", systemKind: "exhaust_air", shape: "round", diameter: inch(6), flow: 30 });
    fixed.terminalParams();
    expect(fixed.build().connectors[0]!.flow).toBe(30);
  });

  it("lets equipment.place set airflow and room on the saved part, and the run carries the airflow", async () => {
    const { model: m } = await run((ctx) => {
      ctx.edit({ type: "save_part_types", types: [{ typeId: "t.grille", definition: drawGrille(true) }] });
      const ea = routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(inch(6)), system: { id: "ea", kind: "exhaust_air", name: "Exhaust" }, height: ft(10), points: [{ x: ft(0), y: ft(0) }, { x: ft(20), y: ft(0) }] });
      const g = equipment.place(ctx, { level: "L1", type: "t.grille", at: { x: ft(8), y: ft(4) }, height: ft(8), mark: "EG-1", values: { airflow: 70, room: "Bath" } });
      mechanical.connectDiffusers(ctx, { from: [g], into: ea.segment(1) });
    });
    expect(byMark(m, "EG-1").values).toEqual({ airflow: 70, room: "Bath" });
    expect(Math.max(...ductFlows(m))).toBe(70);
  });

  it("refuses airflow on a drawn grille without them, saying how to declare them", async () => {
    await expect(
      run((ctx) => {
        ctx.edit({ type: "save_part_types", types: [{ typeId: "t.bare", definition: drawGrille(false) }] });
        equipment.place(ctx, { level: "L1", type: "t.bare", at: { x: ft(8), y: ft(4) }, values: { airflow: 70 } });
      }),
    ).rejects.toThrow(/has no parameter "airflow"; it takes no values per placement\..*part\.terminalParams\(\{ airflow: 100 \}\).*"mechanical\.airflow": 120/s);
  });

  it("names the parameters a type takes for any other unknown value, and keeps the kernel's refusal of a type parameter", async () => {
    await expect(
      run((ctx) => equipment.place(ctx, { level: "L1", type: "builtin:supply-diffuser-12@1", at: { x: ft(8), y: ft(4) }, values: { cfm: 70 } })),
    ).rejects.toThrow(/has no parameter "cfm"; it takes airflow, room\. Declare it on the part with part\.instanceParam\("cfm"/);
    await expect(
      run((ctx) => equipment.place(ctx, { level: "L1", type: "builtin:supply-diffuser-12@1", at: { x: ft(8), y: ft(4) }, values: { face_size: 300 } })),
    ).rejects.toThrow(/face_size is a type parameter/);
  });

  it("says in the kernel what a type takes when place_part names a parameter it lacks", () => {
    const def = builtinPartType("builtin:supply-diffuser-12@1")!.definition;
    const cmd: Command = { type: "place_part", partId: "p1", typeId: "builtin:supply-diffuser-12@1", partType: def, levelId: "L1", position: { x: 0, y: 0 }, values: { cfm: 1 } };
    const r = withUpgradePolicy(() => true, () => executeCommand(emptyModel(), cmd));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/has no parameter cfm \(it takes airflow, room; add an instance parameter to the type to set another\)/);
  });
});

describe("mechanical.linkSystems from an air source", () => {
  const ervAndControl = (ctx: ScriptContext) => {
    const erv = parts.part("ERV", { type: "150", category: "mechanical_equipment" });
    erv.box({ length: inch(30), width: inch(20), height: inch(12) });
    erv.connector("front", { id: "ea_out", label: "Exhaust out", domain: "duct", systemKind: "exhaust_air", shape: "round", diameter: inch(6), flowDirection: "out" });
    erv.connector("back", { id: "oa", label: "Outdoor air", domain: "duct", systemKind: "outside_air", shape: "round", diameter: inch(6), flowDirection: "in" });
    const control = parts.part("Wall control", { type: "standard", category: "generic" });
    control.box({ length: inch(3), width: inch(1), height: inch(5) });
    ctx.edit({ type: "save_part_types", types: [{ typeId: "t.erv", definition: erv.build() }, { typeId: "t.control", definition: control.build() }] });
    return {
      erv: equipment.place(ctx, { level: "L1", type: "t.erv", at: { x: ft(10), y: ft(10) }, mark: "ERV-1" }),
      control: equipment.place(ctx, { level: "L1", type: "t.control", at: { x: ft(12), y: ft(10) }, mark: "C-1" }),
    };
  };

  it("links a wall cap and an intake hood through their duct collars, not their openings to outdoors", async () => {
    const { model: m, output } = await run((ctx) => {
      const facade = building.wall(ctx, { level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, thickness: inch(6), height: ft(10) });
      const { erv } = ervAndControl(ctx);
      const cap = equipment.place(ctx, { level: "L1", type: "builtin:wall-cap-6@1", onWall: { wall: facade, along: ft(4), side: -1 }, height: ft(9), mark: "WC-1" });
      const hood = equipment.place(ctx, { level: "L1", type: "builtin:intake-hood-6@1", onWall: { wall: facade, along: ft(16), side: -1 }, height: ft(9), mark: "IH-1" });
      const link = mechanical.linkSystems(ctx, { id: "erv-link", sourceId: erv, members: [cap, hood] });
      ctx.report("members", link.members);
    });
    const members = output.report?.find((r) => r.label === "members")?.value as { elementId: string; connector?: string }[];
    expect(members.map((x) => x.connector)).toEqual(["inlet", "outlet"]);
    const link = m.elements["erv-link"];
    expect(link?.kind).toBe("service_link");
    expect(byMark(m, "WC-1").served).toEqual({ inlet: "erv-link" });
  });

  it("selects the same collar in a direct model command without BIMScript choosing a port", async () => {
    const { model } = await run((ctx) => {
      const facade = building.wall(ctx, { level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, thickness: inch(6), height: ft(10) });
      ervAndControl(ctx);
      equipment.place(ctx, { level: "L1", type: "builtin:wall-cap-6@1", onWall: { wall: facade, along: ft(4), side: -1 }, height: ft(9), mark: "WC-1" });
    });
    const sourceId = byMark(model, "ERV-1").id;
    const elementId = byMark(model, "WC-1").id;
    const result = withUpgradePolicy(() => true, () => executeCommand(model, { type: "create_service_link", linkId: "direct", adapter: "mechanical", sourceId, members: [{ elementId }] }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(byMark(result.model, "WC-1").served).toEqual({ inlet: "direct" });
  });

  it("refuses a member with no air duct connector, saying which, what it has and the ways out", async () => {
    await expect(
      run((ctx) => {
        const { erv, control } = ervAndControl(ctx);
        mechanical.linkSystems(ctx, { sourceId: erv, members: [control] });
      }),
    ).rejects.toThrow(/C-1 \(members\[0\]\) has no air duct connector, so ERV-1 can't serve it\..*C-1's connectors: none\. Give C-1's type a duct connector.*take it off this link.*design: \{ kind: "control" \}/s);
  });

  it("refuses a connector the member doesn't have, listing its air connectors", async () => {
    await expect(
      run((ctx) => {
        const facade = building.wall(ctx, { level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, thickness: inch(6), height: ft(10) });
        const { erv } = ervAndControl(ctx);
        const cap = equipment.place(ctx, { level: "L1", type: "builtin:wall-cap-6@1", onWall: { wall: facade, along: ft(4), side: -1 }, height: ft(9), mark: "WC-1" });
        mechanical.linkSystems(ctx, { sourceId: erv, members: [{ part: cap, connector: "neck" }] });
      }),
    ).rejects.toThrow(/WC-1 \(members\[0\]\) has no air duct connector "neck"; its air duct connectors are inlet, mouth/);
  });

  it("still makes a logical link from a source that isn't an air source, unchecked", async () => {
    const { model: m } = await run((ctx) => {
      const { control } = ervAndControl(ctx);
      const ctl = parts.part("Controller", { type: "BMS", category: "generic" });
      ctl.box({ length: inch(6), width: inch(2), height: inch(8) });
      ctx.edit({ type: "save_part_types", types: [{ typeId: "t.bms", definition: ctl.build() }] });
      const bms = equipment.place(ctx, { level: "L1", type: "t.bms", at: { x: ft(2), y: ft(2) }, mark: "BMS-1" });
      mechanical.linkSystems(ctx, { id: "bms-link", sourceId: bms, members: [{ part: control, connector: "ctrl_in" }], design: { kind: "control", label: "Enable" } });
    });
    expect(m.elements["bms-link"]?.kind).toBe("service_link");
  });

  it("says in the kernel which connectors a member has when it has none the trade serves", () => {
    let m = emptyModel();
    const exec = (cmd: Command) => {
      const r = withUpgradePolicy(() => true, () => executeCommand(m, cmd));
      if (!r.ok) return r.error.message;
      m = r.model;
      return null;
    };
    const fan = builtinPartType("builtin:inline-fan-10@1")!.definition;
    const lav = builtinPartType("builtin:lavatory-wall@1")!.definition;
    expect(exec({ type: "place_part", partId: "fan", typeId: "builtin:inline-fan-10@1", partType: fan, levelId: "L1", position: { x: 0, y: 0 }, mark: "EF-1" })).toBeNull();
    expect(exec({ type: "place_part", partId: "lav", typeId: "builtin:lavatory-wall@1", partType: lav, levelId: "L1", position: { x: 2000, y: 0 }, mark: "L-1" })).toBeNull();
    expect(exec({ type: "create_service_link", linkId: "x", adapter: "mechanical", sourceId: "fan", members: [{ elementId: "lav" }] })).toMatch(
      /L-1 has no mechanical connector to serve \(its connectors are .*\); give its type one, or leave it off this link/,
    );
  });
});
