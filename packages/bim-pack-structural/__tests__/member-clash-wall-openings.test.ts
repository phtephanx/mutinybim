/**
 * @jest-environment node
 *
 * `struct.member_clash` measured a wall's solid without its openings. A
 * precast girder passing a CMU wall through a beam pocket (a
 * `building.wallOpening` cut full height, or from the girder's soffit up),
 * and a column standing in such a pocket, were reported as "overlap 8",
 * away from either one's end: not a joint". A member whose solid, inside the
 * wall's thickness, lies wholly in an opening nothing fills now meets no
 * wall: the same `solidInWallOpening` test the services' clash rules use for
 * a duct or a wall plenum. A pocket too narrow for the member still clashes
 * and says so, and the wall below a pocket's sill is still a beam end's seat.
 * c5x-member-checks-edit-scope (bim-first-party) cuts and fills the pocket in
 * an edit.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { ANALYTICAL_STAND_IN_KEY, DEFAULT_SETTINGS, ELEMENTS_CREATE_FEATURE, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, runScript, sliceModel, units, type ClashReport, type ScriptContext, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";

installFirstPartyAddOns();

const { ft, in: inch, mm } = units;
const READS = { levels: true, kinds: ["beam", "column", "wall", "slab", "opening"] };
/** A level 2 girder's top is the level; the CMU wall stands 305 mm above it. */
const WALL_HEIGHT_MM = 12 * 304.8 + 305;
/** An IT42/24's soffit above level 1: 12 ft less its 42 in. depth. */
const SOFFIT_MM = 12 * 304.8 - 42 * 25.4;
/** The wall is 40 m long, from y = -20 m to 20 m; the girder crosses it at mid-length. */
const ALONG_MM = 20_000;

const empty = (): ModelState => ({ modelId: "member-clash-pockets", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

function apply(model: ModelState, cmds: readonly Command[]): ModelState {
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

async function exec(model: ModelState, script: ScriptDefinition): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], [ELEMENTS_CREATE_FEATURE]);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:member-clash-pockets" }));
  return { output, model: output.kind === "edits" ? apply(model, output.batches) : model };
}

const reportOf = (output: ScriptOutput, label: string): ClashReport => {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}'`);
  return row.value as ClashReport;
};

type Finding = NonNullable<ClashReport["findings"]>[number];
const brief = (r: ClashReport) => (r.findings ?? []).map((f: Finding) => `${f.rule}: ${f.message}`).sort();

interface Bay {
  readonly l1: string;
  readonly l2: string;
  readonly wall: string;
}

/** An 8 in. CMU wall 40 m long along y at x = 20 ft, standing `wallBase` above level 1. */
function bay(ctx: ScriptContext, wallBase = 0, wallHeight = WALL_HEIGHT_MM, standIn = false): Bay {
  const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
  const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
  const wall = building.wall(ctx, {
    level: l1, from: { x: ft(20), y: mm(-ALONG_MM) }, to: { x: ft(20), y: mm(ALONG_MM) }, thickness: inch(8), height: mm(wallHeight),
    ...(wallBase ? { base: { offset: mm(wallBase) } } : {}), values: { mark: "CMU-1", ...(standIn ? { [ANALYTICAL_STAND_IN_KEY]: true } : {}) },
  });
  return { l1, l2, wall };
}

/** An IT42/24 girder from x = 0 to 40 ft on PC24X24 columns, crossing the wall at mid-length. */
function girder(ctx: ScriptContext, b: Bay): string {
  building.column(ctx, { level: b.l1, topLevel: b.l2, topOffset: inch(-42), at: { x: ft(0), y: ft(0) }, section: "PC24X24", mark: "C-1" });
  building.column(ctx, { level: b.l1, topLevel: b.l2, topOffset: inch(-42), at: { x: ft(40), y: ft(0) }, section: "PC24X24", mark: "C-2" });
  return building.beam(ctx, { level: b.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(40), y: ft(0) }, section: "IT42/24", mark: "IT-1" });
}

/** A pocket `width` mm wide where the girder crosses the wall (or `along` mm from its start); `sill` and `height` above the wall's base. */
const pocket = (ctx: ScriptContext, b: Bay, width: number, sill = 0, height = WALL_HEIGHT_MM, along = ALONG_MM) =>
  building.wallOpening(ctx, { wall: b.wall, along: mm(along), sill: mm(sill), width: mm(width), height: mm(height), mark: "BP-1" });

/** The structure check on what `build` draws. */
async function structure(build: (ctx: ScriptContext) => void): Promise<string[]> {
  const { output } = await exec(empty(), defineScript({
    kind: "layout", parameters: {}, reads: READS,
    run(ctx) {
      build(ctx);
      ctx.report("structure", checks.clashReport(ctx, { types: ["structure"], detail: "full", maxFindings: 100 }));
    },
  }));
  return brief(reportOf(output, "structure"));
}

describe("struct.member_clash reads a wall's openings", () => {
  it("without a pocket the girder through the CMU wall is a clash", async () => {
    expect(await structure((ctx) => girder(ctx, bay(ctx)))).toEqual([
      "struct.member_clash: IT-1 and CMU-1 overlap 8\", away from either one's end: not a joint",
    ]);
  });

  it("a girder through an analytical copy of the wall meets no physical member", async () => {
    expect(await structure((ctx) => {
      girder(ctx, bay(ctx, 0, WALL_HEIGHT_MM, true));
    })).toEqual([]);
  });

  it("a girder through a full-height pocket meets no wall, and the column in the pocket under it bears it", async () => {
    expect(await structure((ctx) => {
      const b = bay(ctx);
      girder(ctx, b);
      pocket(ctx, b, 36 * 25.4);
      building.column(ctx, { level: b.l1, topLevel: b.l2, topOffset: inch(-42), at: { x: ft(20), y: ft(0) }, section: "PC24X36", mark: "C-3" });
    })).toEqual([]);
  });

  it("a girder through a pocket cut from its soffit up meets no wall", async () => {
    expect(await structure((ctx) => {
      const b = bay(ctx);
      girder(ctx, b);
      pocket(ctx, b, 36 * 25.4, SOFFIT_MM, WALL_HEIGHT_MM - SOFFIT_MM);
    })).toEqual([]);
  });

  it("a pocket too narrow for the girder's ledges still clashes, and says how big it must be", async () => {
    const found = await structure((ctx) => {
      const b = bay(ctx);
      girder(ctx, b);
      // 30 in.: the stem passes, the 36 in. ledge clips both jambs.
      pocket(ctx, b, 30 * 25.4);
    });
    expect(found).toEqual([
      "struct.member_clash: IT-1 and CMU-1 overlap 8\": opening BP-1 is too small for IT-1 (needs 3'-0\" x 3'-6\" clear)",
    ]);
  });

  it("a pocket beside the girder is off its centre: the clash stays and names the offset", async () => {
    const found = await structure((ctx) => {
      const b = bay(ctx);
      girder(ctx, b);
      pocket(ctx, b, 40 * 25.4, 0, WALL_HEIGHT_MM, ALONG_MM + 6 * 25.4);
    });
    expect(found).toEqual(["struct.member_clash: IT-1 and CMU-1 overlap 8\": opening BP-1 is off IT-1's centre by 6\" along the wall"]);
  });

  it("a column through a wall away from its ends clashes; in a full-height pocket it meets no wall", async () => {
    // A 7 ft CMU wall on a 1 ft curb, so the column runs past its bottom and its top.
    const column = (ctx: ScriptContext, withPocket: boolean) => {
      const b = bay(ctx, 304.8, 7 * 304.8);
      building.column(ctx, { level: b.l1, topLevel: b.l2, at: { x: ft(20), y: ft(0) }, section: "PC24X36", mark: "C-3" });
      if (withPocket) pocket(ctx, b, 36 * 25.4, 0, 7 * 304.8);
    };
    expect(await structure((ctx) => column(ctx, false))).toEqual([
      "struct.member_clash: C-3 and CMU-1 overlap 8\", away from either one's end: not a joint",
    ]);
    expect(await structure((ctx) => column(ctx, true))).toEqual([]);
  });

  it("the wall below a pocket's sill is still the seat of a beam end set in it", async () => {
    // A 16 x 24 in. beam whose end sits in a pocket cut from its soffit up, `seatIn` into the 8 in. wall; its other end on C-1.
    const sill = 12 * 304.8 - 24 * 25.4;
    const seated = (seatIn: number, standIn = false) => structure((ctx) => {
      const b = bay(ctx, 0, WALL_HEIGHT_MM, standIn);
      building.column(ctx, { level: b.l1, topLevel: b.l2, topOffset: inch(-24), at: { x: ft(0), y: ft(10) }, width: inch(16), depth: inch(16), mark: "C-1" });
      const face = 20 * 12 - 4;
      building.beam(ctx, { level: b.l2, from: { x: ft(0), y: ft(10) }, to: { x: inch(face + seatIn), y: ft(10) }, width: inch(16), depth: inch(24), mark: "B-1" });
      building.wallOpening(ctx, { wall: b.wall, along: mm(ALONG_MM + 10 * 304.8), sill: mm(sill), width: inch(17), height: mm(WALL_HEIGHT_MM - sill), mark: "BP-2" });
    });
    expect(await seated(4)).toEqual([]);
    expect(await seated(4, true)).toEqual([expect.stringMatching(/^struct\.beam_end_unsupported: B-1 has no verified support at its end/)]);
    expect(await seated(1)).toEqual(["struct.bearing_length: B-1 bears 1\" on CMU-1 at its end; it needs 3\" (clear span/180, at least 3\")"]);
  });
});
