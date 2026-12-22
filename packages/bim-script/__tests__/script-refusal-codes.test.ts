/**
 * @jest-environment node
 *
 * A refused step's code and element ids reach whoever runs the script, beside
 * the sentence (upstream #247). Before, `ScriptRunError` kept only the
 * sentence: the kernel's `code` and `elementIds` were dropped at `ctx.edit`,
 * so "this id already exists" and "this unit can't feed anything" could only
 * be told apart by reading prose.
 *
 * The public kit exposes the kernel's refusal and keeps its original words.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import type { ScriptReads } from "@permitzip/bim-library";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import {
  ScriptReadError,
  ScriptRunError,
  building,
  checkScriptOutput,
  defineScript,
  equipment,
  routes,
  runScript,
  scriptRefusalOf,
  sliceModel,
  units,
  type ScriptContext,
  type ScriptOutput,
  type ScriptRefusal,
} from "../src";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);

function modelWithLevel(): ModelState {
  const empty: ModelState = { modelId: "refusal-codes", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = withFeatures(() => executeCommand(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }));
  if (!made.ok) throw new Error(made.error.message);
  return made.model;
}

const READS: ScriptReads = { levels: true, kinds: ["wall", "opening", "part", "part_type", "service_link", "run_segment", "run_fitting"] };

interface Stopped {
  readonly err: unknown;
  readonly message: string;
  readonly refusal: ScriptRefusal | undefined;
}

/** Runs `body` as a script and returns what stopped it. */
async function stoppedBy(body: (ctx: ScriptContext) => void, reads: ScriptReads = READS, model = modelWithLevel()): Promise<Stopped> {
  const script = defineScript({ kind: "layout", reads, parameters: {}, run: (ctx) => body(ctx) });
  try {
    await withFeatures(() => runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:refusal-codes" }));
  } catch (err) {
    return { err, message: err instanceof Error ? err.message : String(err), refusal: scriptRefusalOf(err) };
  }
  throw new Error("The script was expected to stop, and it ran.");
}

const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });

describe("script-refusal-codes: a step the kernel refuses carries its code and element ids", () => {
  it.each(["start", "end", "auto"] as const)("refuses keepSide %s before an axis edit can move the wrong end", async (keepSide) => {
    const got = await stoppedBy((ctx) => routes.trimExtend(ctx, {
      mode: "axis", primaryId: "riser", by: units.ft(1), keepSide,
    }));
    expect(got.err).toBeInstanceOf(ScriptRunError);
    expect(got.message).toMatch(/end.*axis.*keepSide/);
  });

  it("a duplicate id: already_exists, naming the element that has the id", async () => {
    const got = await stoppedBy((ctx) => {
      ctx.edit({ type: "create_level", levelId: "L1", name: "Again", elevationMm: 3000 });
    });
    expect(got.err).toBeInstanceOf(ScriptRunError);
    expect(got.message).toBe("Step 1 (create_level) was refused: L1 already exists; choose a new id");
    expect(got.refusal).toEqual({ kernel_code: "already_exists", element_ids: ["L1"] });
  });

  it("a source that can't feed anything: wrong_kind, naming the source", async () => {
    let sourceId = "";
    const got = await stoppedBy((ctx) => {
      const source = equipment.place(ctx, { level: "L1", type: "builtin:duplex-receptacle@1", at: at(10, 10), mark: "R-1" });
      sourceId = source.id;
      ctx.edit({ type: "create_service_link", linkId: "ckt-1", sourceId: source.id, positions: [1, 3, 5], members: [], description: "Spare", electrical: { ratingA: 40 } });
    });
    expect(got.message).toBe("Step 2 (create_service_link) was refused: R-1 can't feed anything: it isn't distribution equipment with a readable voltage (a panel needs a voltage and phases)");
    expect(got.refusal).toEqual({ kernel_code: "wrong_kind", element_ids: [sourceId] });
  });

  it.each(["builtin:rtu-5-ton@1", "builtin:rtu-5-ton@3"])("%s with runs connected can't be rotated: anchored_would_move, naming the part", async (type) => {
    let unitId = "";
    let steps = 0;
    const got = await stoppedBy((ctx) => {
      const unit = equipment.place(ctx, { level: "L1", type, at: at(30, 15), height: units.ft(14), mark: "RTU-1" });
      unitId = unit.id;
      const counted: ScriptContext = { ...ctx, edit: (c) => (steps++, ctx.edit(c)) };
      routes.along(counted, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air", name: "Supply air" }, height: units.ft(11), from: unit.connector("supply"), points: [at(15, 15), at(8, 15)] });
      ctx.edit({ type: "rotate_elements", ids: [unit.id], angleDeg: 90 });
    });
    const [reason, ...reports] = got.message.split(". What it reported before stopping: ");
    expect(reason).toBe(`Step ${steps + 2} (rotate_elements) was refused: RTU-1 has runs connected to it; disconnect them before rotating it`);
    if (type.endsWith("@1")) {
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatch(/^Earlier part type version: "builtin:rtu-5-ton@1 is an earlier version.*offers builtin:rtu-5-ton@3 /);
    } else expect(reports).toEqual([]);
    expect(got.refusal).toEqual({ kernel_code: "anchored_would_move", element_ids: [unitId] });
  });

  it("a conduit bent past 360° between pull points: unsupported_geometry, and no element to name", async () => {
    const got = await stoppedBy((ctx) => {
      routes.along(ctx, { level: "L1", domain: "conduit", size: routes.conduit(units.in(1), "emt"), system: { id: "pw-1", kind: "power" }, height: units.ft(9), points: [at(0, 0), at(20, 0), at(20, 20), at(0, 20), at(0, 5), at(10, 5), at(10, 15)] });
    });
    expect(got.message).toMatch(/^Step 1 \(route_run\) was refused: This run turns 450° in all, more than 360°: conduit may bend at most 360° between pull points/);
    expect(got.refusal).toEqual({ kernel_code: "unsupported_geometry", element_ids: [] });
  });

  it("a door that doesn't fit its wall: invalid_value, naming the wall", async () => {
    let wallId = "";
    const got = await stoppedBy((ctx) => {
      const walls = building.walls(ctx, { level: "L1", points: [at(0, 0), at(10, 0)], thickness: units.in(6), height: units.ft(9) });
      wallId = walls.element(1);
      building.door(ctx, { wall: wallId, along: units.ft(9.5), width: units.in(36) });
    });
    expect(got.message).toBe(`Step 2 (create_hosted) was refused: The door is 3'-0" wide and doesn't fit there: the wall is 10'-0" long. Move it along the wall or make it narrower`);
    expect(got.refusal).toEqual({ kernel_code: "invalid_value", element_ids: [wallId] });
    expect(wallId).not.toBe("");
  });

  it.each([
    { code: "locked", phaseId: "phase-new", words: /locked group "Existing to remain"/ },
    { code: "invalid_value", phaseId: "phase-existing", words: /demolished in "Existing".*created in "New construction"/ },
  ])("matches the kernel's $code refusal without saving an earlier script edit", async ({ code, phaseId, words }) => {
    let head = createDemoModel("refusal-phases");
    if (code === "locked") {
      const setup: Command[] = [
        { type: "assign_elements_to_group", ids: ["seg-trunk"], groupId: "grp-existing" },
        { type: "lock_group", groupId: "grp-existing", locked: true },
      ];
      for (const command of setup) {
        const result = withFeatures(() => executeCommand(head, command));
        if (!result.ok) throw new Error(result.error.message);
        head = result.model;
      }
    }
    const command = { type: "demolish_elements", ids: ["seg-trunk"], phaseId } satisfies Command;
    const direct = withFeatures(() => executeCommand(head, command));
    if (direct.ok) throw new Error("expected the kernel to refuse demolition");
    expect(direct.error).toMatchObject({ code, elementIds: ["seg-trunk"], message: expect.stringMatching(words) });

    const before = JSON.stringify(head);
    const got = await stoppedBy((ctx) => {
      ctx.edit({ type: "create_level", levelId: "draft-level", name: "Draft level", elevationMm: 5000 });
      expect(ctx.model.levels().map((level) => level.id)).toContain("draft-level");
      ctx.edit(command);
    }, { levels: true, kinds: ["duct_segment", "organization"] }, head);
    expect(got.err).toBeInstanceOf(ScriptRunError);
    expect(got.message).toBe(`Step 2 (demolish_elements) was refused: ${direct.error.message}`);
    expect(got.refusal).toEqual({ kernel_code: direct.error.code, element_ids: direct.error.elementIds });
    expect(head.elements["draft-level"]).toBeUndefined();
    expect(JSON.stringify(head)).toBe(before);
  });

  it("a script may catch a refusal, branch on its code and go on: the refused step left no trace", async () => {
    const script = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        let id = "L1";
        try {
          ctx.edit({ type: "create_level", levelId: id, name: "Roof", elevationMm: 9000 });
        } catch (err) {
          if (scriptRefusalOf(err)?.kernel_code !== "already_exists") throw err;
          id = ctx.id("level");
          ctx.edit({ type: "create_level", levelId: id, name: "Roof", elevationMm: 9000 });
        }
        ctx.report("roof", id);
      },
    });
    const model = modelWithLevel();
    const output: ScriptOutput = await withFeatures(() => runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:refusal-codes" }));
    expect(output).toMatchObject({ kind: "edits", steps: 1 });
    expect(withFeatures(() => checkScriptOutput(model, output, { features: SERVER_FEATURES }))).toMatchObject({ ok: true });
  });
});

describe("script-refusal-codes: kit errors keep their messages", () => {
  it("rejects a nested batch at the kit boundary", async () => {
    const got = await stoppedBy((ctx) => {
      ctx.edit({ type: "batch_edits", label: "nested", commands: [] } as never);
    });
    expect(got.message).toBe('Step 1: "batch_edits" is a batch; a script\'s steps are single edits, and the kit makes the batches.');
    expect(got.refusal).toBeUndefined();
  });

  it("names the requested ID in the message for a read outside the slice", async () => {
    const got = await stoppedBy((ctx) => {
      ctx.model.get("wall-not-read");
    });
    expect(got.err).toBeInstanceOf(ScriptReadError);
    expect(got.message).toBe('This script read wall-not-read, which isn\'t in what it reads. Add "wall-not-read" to reads.ids, or its kind to reads.kinds.');
    expect(got.refusal).toBeUndefined();
  });

  it("rejects listing a kind the script did not declare", async () => {
    const got = await stoppedBy((ctx) => void ctx.model.ofKind("wall"), { levels: true });
    expect(got.refusal).toBeUndefined();
  });

  it("names the proposer when it is unavailable", async () => {
    const got = await stoppedBy((ctx) => {
      ctx.propose("no.such.proposer", { typeId: "x", roomIds: [] } as never);
    });
    expect(got.message).toBe('Nothing on this model proposes "no.such.proposer". Its add-on isn\'t loaded here.');
    expect(got.refusal).toBeUndefined();
  });

  it("a kit helper's own refusal has no taxonomy behind it: the sentence only, as before", async () => {
    const got = await stoppedBy((ctx) => {
      building.walls(ctx, { level: "No such level", points: [at(0, 0), at(10, 0)], thickness: units.in(6), height: units.ft(9) });
    });
    expect(got.err).toBeInstanceOf(ScriptRunError);
    expect(got.message).toContain("isn't a level here");
    expect(got.refusal).toBeUndefined();
  });
});

describe("script-refusal-codes: what is not a refusal carries none", () => {
  it("a typo in the script is the script's own error", async () => {
    const got = await stoppedBy((ctx) => {
      (ctx as unknown as { modle: { levels(): unknown } }).modle.levels();
    });
    expect(got.err).toBeInstanceOf(TypeError);
    expect(got.refusal).toBeUndefined();
  });

  it("an error the script throws itself, and an edit that isn't a valid command", async () => {
    const own = await stoppedBy(() => {
      throw new Error("The model has no levels.");
    });
    expect(own.refusal).toBeUndefined();
    const invalid = await stoppedBy((ctx) => {
      ctx.edit({ type: "create_level", levelId: "L2", name: "Level 2" } as never);
    });
    expect(invalid.message).toContain("isn't a valid edit");
    expect(invalid.refusal).toBeUndefined();
  });

  it("only recognises errors marked by a kernel refusal", () => {
    expect(scriptRefusalOf(undefined)).toBeUndefined();
    expect(scriptRefusalOf(new Error("x"))).toBeUndefined();
    const fields = { kernel_code: "already_exists", element_ids: ["L1"] };
    expect(scriptRefusalOf(fields)).toBeUndefined();
    expect(scriptRefusalOf(Object.assign(new ScriptRunError("refused"), fields))).toBeUndefined();
  });
});

describe("script-refusal-codes: a batch the kernel refuses at check carries the code too", () => {
  it("checkScriptOutput gives the refused batch the code and IDs beside the message", () => {
    const model = modelWithLevel();
    const output = { kind: "edits", label: "A second L1", steps: 1, batches: [{ type: "batch_edits", label: "A second L1", commands: [{ type: "create_level", levelId: "L1", name: "Again", elevationMm: 3000 }] }] };
    const check = withFeatures(() => checkScriptOutput(model, output, { features: SERVER_FEATURES }));
    expect(check.ok).toBe(false);
    if (check.kind !== "edits") throw new Error("expected an edits check");
    const batch = check.batches[0];
    expect(batch).toMatchObject({ status: "refused", kernel_code: "already_exists", element_ids: ["L1"] });
    if (batch?.status !== "refused") throw new Error("expected a batch refusal");
    expect(batch.message).toContain("L1 already exists; choose a new id");
  });
});
