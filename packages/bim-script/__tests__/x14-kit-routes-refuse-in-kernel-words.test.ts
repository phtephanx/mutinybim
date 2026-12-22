/**
 * @jest-environment node
 *
 * Round 14 lane X14 slice 2: the kit's `parts` and `routes` helpers. They
 * build the kernel's own part-type definitions and `route_run` commands, so
 * a refusal is the kernel's sentence, word for word. Fails on round 13 (the
 * kit has no `parts` / `routes`).
 */
import { DEFAULT_SETTINGS, executeCommand, partTypeIssues, resolveConnectors, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PartBuildError, ScriptRunError, checkScriptOutput, defineScript, parts, routes, runScript, sliceModel, units, type ScriptContext } from "../src";

function model(): ModelState {
  const els: BimElement[] = [
    { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 } as unknown as BimElement,
    { id: "L2", version: 1, authoredRev: {}, kind: "level", name: "Level 2", elevationMm: 4000 } as unknown as BimElement,
  ];
  return { modelId: "x14-kit", revision: 3 as Revision, elements: Object.fromEntries(els.map((e) => [e.id, e])), connections: [], settings: DEFAULT_SETTINGS };
}

/** The commands a helper sends, without running them. */
function recorder(m: ModelState): { ctx: ScriptContext; sent: Command[] } {
  const sent: Command[] = [];
  const slice = sliceModel(m, { levels: true });
  const ctx: ScriptContext = {
    kind: "route",
    partTravelContact: () => { throw new Error("Unexpected travel query in routing test"); },
    history: { begin: jest.fn(), commit: jest.fn(), undo: jest.fn() },
    model: { get: (id) => { const e = slice.elements[id]; if (!e) throw new Error(id); return e; }, find: (id) => slice.elements[id], ofKind: () => [], levels: () => Object.values(slice.elements).filter((e) => e.kind === "level"), selection: () => [], partTypes: () => [], libraryPart: () => undefined, linkedModels: () => [], linkedPointSamples: () => [], linkedWalls: () => [], linkedOpenings: () => [], linkedSpaces: () => [], linkedElements: () => [], snapToLinkedWall: () => null, revision: slice.revision },
    id: (p) => `${p ?? "x"}-1`,
    random: () => 0.5,
    edit: (c) => void sent.push(c as Command),
    label: () => undefined,
    report: () => undefined,
    render: () => undefined,
    export: () => undefined,
    analyze: () => undefined,
    reads: () => [],
    read: () => { throw new Error("not in this recorder"); },
    proposers: () => [],
    propose: () => { throw new Error("not in this recorder"); },
    acceptGhosts: () => undefined,
    editSteps: (c) => void sent.push(c as Command),
    parts: { define: () => undefined },
    calcs: () => [],
    calc: () => ({ ok: false, reason: "not in this recorder" }),
    note: () => undefined,
    reviewActions: () => undefined,
    consequences: () => { throw new Error("not in this recorder"); },
    decisions: {
      record: () => "det-1",
      supersede: () => "det-2",
      query: () => [],
      storybook: () => ({ strictProvenance: false, activeCount: 0, supersededCount: 0, total: 0, returned: 0, more: 0, entries: [] }),
      why: (t) => ({ target: typeof t === "string" ? { kind: "element", id: t } : t, requirements: { items: [], more: 0 }, storybook: [] }),
      dependsOn: () => ({ targetIds: [], requirements: { items: [], more: 0, quantityDeltas: [] }, decisions: [], detailImpacts: [], serviceLinks: [] }),
    },
  };
  return { ctx, sent };
}

const SUPPLY = { id: "sys-supply", kind: "supply_air", name: "Supply" } as const;

async function run(body: (ctx: ScriptContext) => void, reads = { levels: true }) {
  const script = defineScript({ kind: "route", reads, parameters: {}, run: (ctx) => body(ctx) });
  const m = model();
  return { m, out: runScript(script, { slice: sliceModel(m, script.manifest.reads), values: {}, scriptHash: "sha256:x14" }) };
}

describe("x14 kit helpers", () => {
  it("parts: a box with a round connector on top is the kernel's definition, and the connector follows the height parameter", () => {
    const p = parts.part("Plenum", { type: "24x12", category: "duct_accessory" });
    const H = p.param("height", { label: "Height", value: units.in(12) });
    p.box({ length: units.in(24), width: units.in(12), height: H });
    p.connector("top", { id: "outlet", label: "Outlet", domain: "duct", systemKind: "supply_air", shape: "round", diameter: units.in(10), flowDirection: "out" });
    p.connector("back", { id: "inlet", label: "Inlet", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(12), height: H });
    const { definition, warnings } = p.check();
    expect(partTypeIssues(definition)).toEqual([]);
    expect(warnings).toEqual([]);
    const [outlet] = resolveConnectors(definition);
    expect(outlet?.position).toEqual([0, 0, 304.8]);
    expect(outlet?.direction).toEqual([0, 0, 1]);
    const taller = resolveConnectors({ ...definition, typeValues: { ...definition.typeValues, height: 600 } });
    expect(taller[0]?.position[2]).toBe(600);
    expect(taller[1]?.position).toEqual([-304.8, 0, 300]);
    // Open, keyed parameters (fabrication rule 2) and the script's own ids.
    expect(definition.typeParams.map((x) => x.name)).toEqual(["height"]);
  });

  it("parts: refusals are the kernel's part rules, in its words", () => {
    expect(() => parts.part("Bare", { type: "x", category: "generic" }).connector("top", { id: "c", label: "C", domain: "duct", systemKind: "supply_air", shape: "round", diameter: units.in(4) })).toThrow(new PartBuildError("Connector c goes on a face of the part: draw a box, cylinder or transition first."));
    const p = parts.part("Bad formula", { type: "x", category: "generic" });
    p.box({ length: units.in(10), width: { formula: "missing_param * 2" }, height: units.in(10) });
    const issue = partTypeIssues(p.draft())[0];
    if (!issue) throw new Error("the kernel accepted a formula over a parameter that doesn't exist");
    expect(() => p.check()).toThrow(new PartBuildError(`Bad formula x: ${issue.message}`));
  });

  it("routes.along: one route_run the kernel routes; the kit's preflight checks it", async () => {
    const { m, out } = await run((ctx) => {
      routes.along(ctx, { id: "r1", level: "L1", domain: "duct", size: routes.rect(units.in(12), units.in(8)), system: SUPPLY, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }, { x: units.ft(20), y: units.ft(10) }] });
    });
    const output = await out;
    expect(output.kind === "edits" && output.batches[0]?.commands[0]?.type).toBe("route_run");
    const check = checkScriptOutput(m, JSON.parse(JSON.stringify(output)));
    expect(check.ok).toBe(true);
  });

  it("x14-kit-routes-refuse-in-kernel-words: a leg too short and a branch on another system are refused in the kernel's own sentence", async () => {
    const short = (ctx: ScriptContext) => routes.along(ctx, { id: "r1", level: "L1", domain: "duct", size: routes.rect(units.in(12), units.in(8)), system: SUPPLY, height: units.ft(9), points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(20), y: units.mm(0) }] });
    const rec = recorder(model());
    short(rec.ctx);
    const [cmd] = rec.sent;
    if (!cmd) throw new Error("nothing sent");
    const kernel = executeCommand(model(), cmd);
    if (kernel.ok) throw new Error("the kernel routed a 20 mm leg");
    const { out } = await run(short);
    await expect(out).rejects.toThrow(new ScriptRunError(`Step 1 (route_run) was refused: ${kernel.error.message}`));

    const twoSystems = (ctx: ScriptContext) => {
      const trunk = routes.along(ctx, { id: "t", level: "L1", domain: "duct", size: routes.rect(units.in(24), units.in(12)), system: SUPPLY, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }] });
      routes.branch(ctx, { id: "b", trunk: trunk.segment(1), level: "L1", domain: "duct", size: routes.rect(units.in(8), units.in(8)), system: { id: "sys-return", kind: "return_air", name: "Return" }, height: units.ft(9), points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(10), y: units.ft(8) }] });
    };
    const { out: branched } = await run(twoSystems);
    await expect(branched).rejects.toThrow(/^Step 2 \(route_run\) was refused: .*branch it on that system$/);
  });

  it("routes.along forwards turnAtStart while omission keeps the existing default", () => {
    const { ctx, sent } = recorder(model());
    const spec = {
      id: "turn", level: "L1", domain: "duct" as const,
      size: routes.round(units.in(10)), system: SUPPLY,
      from: routes.atRunEnd("A-s1", "end"),
      points: [{ x: units.ft(20), y: units.ft(15) }],
    };
    routes.along(ctx, spec);
    expect(sent[0]).toMatchObject({ type: "route_run", from: spec.from });
    expect(sent[0]).not.toHaveProperty("turnAtStart");
    const withElbow = { ...spec, turnAtStart: true };
    routes.along(ctx, withElbow);
    expect(sent[1]).toMatchObject({ type: "route_run", from: spec.from, turnAtStart: true });
  });

  it("routes.along with turnAtStart: the kernel puts the elbow on the open end; without it the run must leave straight out", async () => {
    const continueNorth = (turnAtStart?: boolean) => (ctx: ScriptContext) => {
      const a = routes.along(ctx, { id: "A", level: "L1", domain: "duct", size: routes.round(units.in(10)), system: SUPPLY, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });
      routes.along(ctx, { id: "B", level: "L1", domain: "duct", size: routes.round(units.in(10)), system: SUPPLY, from: routes.atRunEnd(a.segment(1), "end"), points: [{ x: units.ft(20), y: units.ft(15) }], ...(turnAtStart === undefined ? {} : { turnAtStart }) });
    };
    const { out: straight } = await run(continueNorth());
    await expect(straight).rejects.toThrow(/^Step 2 \(route_run\) was refused: .*straight out/);
    const { m, out } = await run(continueNorth(true));
    const output = await out;
    expect(checkScriptOutput(m, JSON.parse(JSON.stringify(output))).ok).toBe(true);

    // The same commands through the kernel: one elbow, on A's end, joining A to B, with no straight piece first.
    const rec = recorder(model());
    continueNorth(true)(rec.ctx);
    let after = model();
    for (const cmd of rec.sent) {
      const step = executeCommand(after, cmd);
      if (!step.ok) throw new Error(step.error.message);
      after = step.model;
    }
    const a = after.elements["A-s1"];
    const b = after.elements["B-s1"];
    const elbows = Object.values(after.elements).filter((e) => e.kind === "run_fitting" && e.fittingType === "elbow");
    if (a?.kind !== "run_segment" || b?.kind !== "run_segment") throw new Error("A or B was not routed");
    expect(elbows).toHaveLength(1);
    expect(elbows[0]?.kind === "run_fitting" && elbows[0].position).toEqual(a.end);
    expect(a.end).toEqual({ x: 20 * 304.8, y: 0, z: 10 * 304.8 });
    expect(a.links.end?.elementId).toBe(elbows[0]?.id);
    expect(b.start).toEqual(a.end);
  });

  it("routes.branch preserves both face offsets and lateral angles on the branch endpoint", () => {
    const { ctx, sent } = recorder(model());
    routes.branch(ctx, {
      level: "L1", domain: "duct", size: routes.round(units.in(8)), system: SUPPLY,
      trunk: "duct-s1", face: "bottom", offset: units.in(-2), height: units.ft(9),
      points: [{ x: units.ft(10), y: units.in(2) }, { x: units.ft(10), y: units.ft(8) }],
    });
    routes.branch(ctx, {
      level: "L1", domain: "pipe", size: routes.pipe(units.in(2), "pvc"), system: { id: "drain", kind: "sanitary" },
      trunk: "drain-s1", angleDeg: 45,
      points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(5), y: units.ft(5) }],
    });
    expect(sent[0]).toMatchObject({ from: { kind: "run_branch", segmentId: "duct-s1", face: "bottom", t: -50.8 } });
    expect(sent[1]).toMatchObject({ from: { kind: "run_branch", segmentId: "drain-s1", angleDeg: 45 } });
    expect(sent[0]).not.toHaveProperty("from.angleDeg");
    expect(sent[1]).not.toHaveProperty("from.t");
  });

  it("routes.branch never sends turnAtStart, even from a spread RouteSpec that carries it", () => {
    const { ctx, sent } = recorder(model());
    const spec = { level: "L1", domain: "duct" as const, size: routes.round(units.in(8)), system: SUPPLY, height: units.ft(9), turnAtStart: true, points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(10), y: units.ft(8) }] };
    routes.branch(ctx, { ...spec, id: "b", trunk: "t-s1" });
    expect(sent[0]).toMatchObject({ type: "route_run", from: { kind: "run_branch", segmentId: "t-s1" } });
    expect(sent[0]).not.toHaveProperty("turnAtStart");
  });

  it("routes.branch and routes.drop: a branch at a trunk's side and a run that drops to the level below", async () => {
    const { out } = await run((ctx) => {
      const trunk = routes.along(ctx, { id: "t", level: "L2", domain: "duct", size: routes.rect(units.in(24), units.in(12)), system: SUPPLY, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }] });
      routes.branch(ctx, { id: "b", trunk: trunk.segment(1), level: "L2", domain: "duct", size: routes.rect(units.in(10), units.in(8)), system: SUPPLY, height: units.ft(9), points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(10), y: units.ft(8) }] });
      routes.drop(ctx, { id: "d", level: "L2", toLevel: "L1", heightAbove: units.ft(9), domain: "duct", size: routes.round(units.in(10)), system: { id: "sys-2", kind: "supply_air", name: "Supply 2" }, height: units.ft(9), points: [{ x: units.ft(40), y: units.ft(0) }, { x: units.ft(50), y: units.ft(0) }] });
    });
    const output = await out;
    if (output.kind !== "edits") throw new Error("no edits");
    const drop = output.batches[0]?.commands[2];
    expect(drop?.type === "route_run" && drop.points[1]?.elevationMm).toBeCloseTo(-4000 + 9 * 304.8, 3);
  });
});
