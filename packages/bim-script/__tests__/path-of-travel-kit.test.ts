/**
 * @jest-environment node
 *
 * `building.pathOfTravel`: routes across a level past what stands there. The
 * path-of-travel example routes every seat of a 32-seat dining room to the
 * nearest exit, empty and then full. Anything on the level can narrow a route,
 * so a script that reads less than the whole model is refused rather than
 * answered from a partial slice.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, lengthText, segmentOutlineDistance, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, defineScript, runScript, sliceModel, units, type PathOfTravelResult, type ScriptContext, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import { measureIn } from "@permitzip/bim-units";
import pathOfTravelExample from "../examples/path-of-travel";

installFirstPartyAddOns();

function runCmds(model: ModelState, cmds: readonly Command[]): ModelState {
  let cur = model;
  withUpgradePolicy(() => true, () => {
    for (const cmd of cmds) {
      const res = executeCommand(cur, cmd);
      if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
      cur = { ...res.model, revision: (cur.revision + 1) as Revision };
    }
  });
  return cur;
}

async function run(model: ModelState, script: ScriptDefinition): Promise<ScriptOutput> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  return withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:path-of-travel-kit" }));
}

const empty = (): ModelState => ({ modelId: "path-of-travel-kit", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

const report = <T>(output: ScriptOutput, label: string): T => {
  if (output.kind !== "edits") throw new Error(`Script failed: ${JSON.stringify(output)}`);
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}'`);
  return row.value as T;
};

const mm = units.mm;
const at = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

/** A 6 m by 4 m room, space 101, a 914 mm door in the south wall at x = 4000 and a table in the room's middle. */
function room(ctx: ScriptContext) {
  const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
  const walls = building.walls(ctx, { level, points: [at(0, 0), at(6000, 0), at(6000, 4000), at(0, 4000)], closed: true, thickness: mm(200), height: mm(3000) });
  building.door(ctx, { wall: walls.element(1), along: mm(4000), width: mm(914), height: mm(2134), mark: "D1" });
  building.spaceInWalls(ctx, { level, inside: at(1000, 1000), number: "101", name: "Office" });
  building.furniture(ctx, { level, at: at(3000, 2000), width: mm(1800), depth: mm(900), label: "Table" });
  return level;
}

describe("building.pathOfTravel", () => {
  let output: ScriptOutput;
  let model: ModelState;

  beforeAll(async () => {
    output = await run(empty(), pathOfTravelExample);
    if (output.kind !== "edits") throw new Error(`Script failed: ${JSON.stringify(output)}`);
    model = runCmds(empty(), output.batches);
  }, 180_000);

  it("routes every seat out of the empty room, and shuts in the side seats and the back row's north seats when it is full", () => {
    const both = report<{ empty: PathOfTravelResult["summary"]; full: PathOfTravelResult["summary"]; unread: string[] }>(output, "Empty and full");
    expect(both.empty).toMatchObject({ reached: 32, noRoute: 0, notFound: 0, notChecked: 0, overLimit: 0 });
    expect(both.full).toMatchObject({ reached: 16, notFound: 16 });
    expect(both.unread).toEqual([]);
    const shut = report<{ seat: string; status: string }[]>(output, "Seats with no route when full").map((r) => r.seat).sort();
    expect(shut).toEqual(["T1-E", "T2-E", "T2-W", "T3-E", "T3-W", "T4-W", "T5-E", "T5-N", "T6-E", "T6-N", "T6-W", "T7-E", "T7-N", "T7-W", "T8-N", "T8-W"]);
    const routes = report<{ seat: string; exit: string; through: string; between: string }[]>(output, "Routes when full");
    expect(routes.every((r) => r.through === r.exit)).toBe(true);
    // The pinch between the rows is between two seated guests.
    expect(routes.find((r) => r.seat === "T8-S")?.between).toBe("Seated T8-S | Seated T4-N");
  });

  it("draws the full room's routes on a plan placed on A-901", () => {
    const els = Object.values(model.elements);
    const sheet = els.find((e) => e.kind === "sheet");
    expect(sheet).toMatchObject({ number: "A-901" });
    const plan = els.find((e) => e.kind === "view" && e.viewType === "floor_plan");
    expect(els.some((e) => e.kind === "viewport" && e.sheetId === sheet!.id && e.viewId === plan!.id)).toBe(true);
    const lines = els.filter((e) => e.kind === "drawing_item" && e.ownerId === plan!.id);
    expect(lines.length).toBeGreaterThan(16);
  });

  it("starts a space from its most open spot, never under its table, and keeps every piece of the route clear", async () => {
    const script = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const level = room(ctx);
        ctx.report("result", building.pathOfTravel(ctx, { level, from: [{ space: "101" }], to: ["D1"], width: mm(760) }));
      },
    });
    const result = report<PathOfTravelResult>(await run(empty(), script), "result");
    const r = result.routes[0]!;
    expect(r).toMatchObject({ from: "101 Office", status: "reached", clear: true, to: "D1", through: ["D1"] });
    const pts = r.points!.map((p) => ({ x: measureIn(p.x, "mm"), y: measureIn(p.y, "mm") }));
    const table = [{ x: 2100, y: 1550 }, { x: 3900, y: 1550 }, { x: 3900, y: 2450 }, { x: 2100, y: 2450 }];
    expect(segmentOutlineDistance(pts[0]!, pts[0]!, table)).toBeGreaterThan(380);
    for (let k = 0; k + 1 < pts.length; k++) expect(segmentOutlineDistance(pts[k]!, pts[k + 1]!, table)).toBeGreaterThanOrEqual(380 - 1e-6);
    expect(pts[pts.length - 1]!.x).toBeCloseTo(4000, 3);
    expect(measureIn(r.minClearance!, "mm")).toBeGreaterThanOrEqual(380 - 0.1);
  });

  it("reports a finite lower bound for an open route on an empty level", async () => {
    const script = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
        ctx.report("open", building.pathOfTravel(ctx, {
          level, width: mm(800), from: [{ at: at(0, 0) }], to: [{ at: at(2000, 0) }],
          area: { min: at(-500, -500), max: at(2500, 500) },
        }));
      },
    });
    for (const unitSystem of ["imperial", "metric"] as const) {
      const seed = { ...empty(), settings: { ...DEFAULT_SETTINGS, unitSystem } };
      const route = report<PathOfTravelResult>(await run(seed, script), "open").routes[0]!;
      expect(route).toMatchObject({ status: "reached", clear: true, minClearanceIsLowerBound: true });
      expect(route.message).toContain(lengthText(2000, unitSystem));
      expect(measureIn(route.minClearance!, "mm")).toBeCloseTo(700, 6);
      expect(measureIn(route.length!, "mm")).toBeCloseTo(2000, 6);
    }
  });

  it("holds a door target to its doorway: a body wider than the door is refused there unless doorWidth lets it narrow", async () => {
    const script = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const level = room(ctx);
        const spec = { level, from: [{ at: at(1000, 1000), label: "desk" }], to: ["D1"], width: units.in(36) };
        ctx.report("wide", building.pathOfTravel(ctx, spec));
        ctx.report("narrowing", building.pathOfTravel(ctx, { ...spec, doorWidth: units.in(32) }));
      },
    });
    const out = await run(empty(), script);
    const wide = report<PathOfTravelResult>(out, "wide");
    expect(wide.blockedTargets).toEqual(["D1"]);
    expect(wide.routes[0]!.status).toBe("not_found");
    expect(report<PathOfTravelResult>(out, "narrowing").routes[0]).toMatchObject({ status: "reached", to: "D1" });
  });

  it("names the body a start stands in, and refuses what it cannot read or resolve", async () => {
    const inTable = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const level = room(ctx);
        ctx.report("r", building.pathOfTravel(ctx, { level, from: [{ at: at(3000, 2000) }], to: ["D1"], width: mm(600) }).routes[0]);
      },
    });
    expect(report(await run(empty(), inTable), "r")).toMatchObject({ status: "no_route", inside: "Table" });

    const bad = (spec: Record<string, unknown>) => defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const level = room(ctx);
        building.pathOfTravel(ctx, { level, from: [{ at: at(1000, 1000) }], to: ["D1"], width: mm(600), ...spec } as never);
      },
    });
    await expect(run(empty(), bad({ to: ["D9"] }))).rejects.toThrow('no door "D9"');
    await expect(run(empty(), bad({ doorWidth: mm(900) }))).rejects.toThrow("doorWidth");
    await expect(run(empty(), bad({ from: [{ space: "999" }] }))).rejects.toThrow('No space "999"');

    const partial = defineScript({
      kind: "layout", reads: { levels: true }, parameters: {},
      run(ctx) {
        building.pathOfTravel(ctx, { level: "Level 1", from: [{ at: at(0, 0) }], to: [{ at: at(10, 10) }], width: mm(600) });
      },
    });
    await expect(run(model, partial)).rejects.toThrow(/reads: \{ all: true \}/);
  });
});
