/**
 * @jest-environment node
 *
 * bim_apply_output says what actually landed. After the save it compares the
 * model the save produced with what the preview said (created, changed and
 * deleted records, by id), lists only the findings the change introduced
 * (a finding already there before is counted, not listed), checks nothing
 * outside the previewed records changed, and gives one verdict: "verified",
 * "verified with new findings" or "mismatch". Before this, a saved answer
 * carried only `saved` and a revision, so an agent could claim more than
 * happened.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
const FT = 304.8;
const IN = 25.4;

type Body = Record<string, unknown>;
type Verification = {
  verdict: string;
  summary: string;
  reasons?: string[];
  landed: { created: number; changed: number; deleted: number };
  previewed: { created: number; changed: number; deleted: number };
  previewed_not_landed?: { count: number; ids: string[] };
  landed_not_previewed?: { count: number; ids: string[] };
  preservation: { ok: boolean; changed_outside: number };
  findings: { introduced: { id: string; rule: string; severity: string; element_ids: string[] }[]; already_present: number; resolved: number; note?: string };
};

const RETURN = { id: "sys-ra", kind: "return_air", name: "Return Air 1" } as const;
const SUPPLY = { id: "sys-sa", kind: "supply_air", name: "Supply Air 1" } as const;

function duct(idPrefix: string, system: typeof RETURN | typeof SUPPLY, points: readonly (readonly [number, number])[]): Command {
  return {
    type: "route_run", idPrefix, levelId: "level-1", domain: "duct",
    size: { shape: "rect", width: 20 * IN, height: 12 * IN }, elevationMm: 9 * FT,
    system, points: points.map(([x, y]) => ({ x: x * FT, y: y * FT })),
  } as Command;
}

function seeded(modelId: string, commands: readonly Command[]): ModelState {
  let model = starterModel(modelId);
  for (const command of commands) {
    const made = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!made.ok) throw new Error(made.error.message);
    model = made.model;
  }
  return { ...model, revision: 0 as ModelState["revision"] };
}

function script(lines: readonly string[]): string {
  return [
    'import { defineScript } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    "  reads: { all: true },",
    "  parameters: {},",
    "  run(ctx) {",
    ...lines.map((l) => `    ${l}`),
    "  },",
    "});",
    "",
  ].join("\n");
}

const NEW_LEVEL = script(['ctx.label("Add Level 2");', 'ctx.edit({ type: "create_level", levelId: "level-2", name: "Level 2", elevationMm: 4000 });']);
const CROSSING_SUPPLY = script([
  'ctx.label("Supply duct across the return");',
  `ctx.edit(${JSON.stringify(duct("sa", SUPPLY, [[10, 10], [50, 10]]))});`,
]);

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

type LocalHost = ReturnType<typeof createLocalHost>;

async function connect(host: LocalHost): Promise<{ client: Client; call: (name: string, args: Body) => Promise<Body> }> {
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
  const client = new Client({ name: "apply-verifies", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, call: async (name, args) => bodyOf(await client.callTool({ name, arguments: args })) };
}

async function previewAndApply(call: (name: string, args: Body) => Promise<Body>, modelId: string, source: string): Promise<{ preview: Body; saved: Body }> {
  const preview = await call("bim_run_script", { model_id: modelId, script: { source, reads: { all: true } } });
  expect(preview).toMatchObject({ status: "previewed", kind: "edits" });
  const args = (preview.apply_with as { args: Body }).args;
  const saved = await call("bim_apply_output", args);
  expect(saved).toMatchObject({ status: "saved" });
  return { preview, saved };
}

describe("apply-verifies-what-landed: bim_apply_output checks what the save landed against the preview", () => {
  let models: LocalModelServer;
  let client: Client;
  let call: (name: string, args: Body) => Promise<Body>;
  let crossedIds: { ra: string[]; sa: string[] };

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(starterModel("clean"));
    await models.seed(seeded("returns", [duct("ra", RETURN, [[30, 0], [30, 30]])]));
    const crossed = seeded("crossed", [duct("ra", RETURN, [[30, 0], [30, 30]]), duct("sa", SUPPLY, [[10, 10], [50, 10]])]);
    const segments = (system: string) => Object.values(crossed.elements).filter((e) => e.kind === "run_segment" && (e as { systemId?: string }).systemId === system).map((e) => e.id);
    crossedIds = { ra: segments("sys-ra"), sa: segments("sys-sa") };
    await models.seed(crossed);
    await models.seed(seeded("lockable", [{
      type: "create_element", kind: "wall", elementId: "wall-1", levelId: "level-1",
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, size: { heightMm: 3000, thicknessMm: 150 },
    } as Command]));
    ({ client, call } = await connect(createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" })));
  }, 120_000);
  afterAll(async () => {
    await client.close();
    models.close();
  });

  it("a clean apply returns verified, with landed counts equal to the preview's", async () => {
    const { preview, saved } = await previewAndApply(call, "clean", NEW_LEVEL);
    const v = saved.verification as Verification;
    expect(v.verdict).toBe("verified");
    expect(v).toMatchObject({ evidence: { source: "fresh_session", model_id: "clean", base_revision: 0, saved_revision: 1, read_revision: 1, durable_through: 1 } });
    expect(v.landed).toEqual({ created: 1, changed: 0, deleted: 0 });
    expect(v.previewed).toEqual(v.landed);
    expect(preview.changes).toMatchObject({ creates: 1, edits: 0, deletes: 0 });
    expect(v.preservation).toEqual({ ok: true, changed_outside: 0 });
    expect(v.findings.introduced).toEqual([]);
    expect(v.previewed_not_landed).toBeUndefined();
    expect(v.landed_not_previewed).toBeUndefined();
    expect(v.summary).toMatch(/^Verified: 1 created, 0 changed, 0 deleted, as previewed; nothing else changed; no new findings\.$/);
  }, 120_000);

  it("an apply that makes a clash returns verified with new findings, listing only the new clash", async () => {
    const { saved } = await previewAndApply(call, "returns", CROSSING_SUPPLY);
    const v = saved.verification as Verification;
    expect(v.verdict).toBe("verified with new findings");
    expect(v.preservation.ok).toBe(true);
    const clashes = v.findings.introduced.filter((f) => f.rule === "clash-hard");
    expect(clashes).toHaveLength(1);
    expect(clashes[0]?.severity).toBe("error");
    // The new clash is between the new supply and the return that was already there.
    expect(clashes[0]?.element_ids.some((id) => id.startsWith("sa"))).toBe(true);
    expect(clashes[0]?.element_ids.some((id) => id.startsWith("ra"))).toBe(true);
    expect(v.summary).toMatch(/^Verified with new findings: .*clash-hard/);
  }, 120_000);

  it("a lock saved under the caller's own name is verified, not a mismatch over who locked it", async () => {
    const lock = script(['ctx.label("Lock the wall");', 'ctx.edit({ type: "lock_elements", elementIds: ["wall-1"], state: "existing", reason: "Pinned" });']);
    const { saved } = await previewAndApply(call, "lockable", lock);
    const v = saved.verification as Verification;
    expect(v.reasons).toBeUndefined();
    expect(v.verdict).toBe("verified");
    expect(v.landed).toEqual({ created: 0, changed: 1, deleted: 0 });
  }, 120_000);

  it("a clash that was there before the apply is counted as already present, not as introduced", async () => {
    const sa = crossedIds.sa;
    expect(sa.length).toBeGreaterThan(0);
    const along = script(['ctx.label("Slide the supply along itself");', `ctx.edit({ type: "move_elements", ids: ${JSON.stringify(sa)}, delta: { x: ${FT}, y: 0 } });`]);
    const { saved } = await previewAndApply(call, "crossed", along);
    const v = saved.verification as Verification;
    expect(v.findings.introduced.filter((f) => f.rule === "clash-hard")).toEqual([]);
    expect(v.findings.already_present).toBeGreaterThanOrEqual(1);
    expect(v.verdict).toBe("verified");
    expect(v.preservation.ok).toBe(true);
  }, 120_000);
});

describe("apply-verifies-what-landed: a landed set that differs from the preview is a mismatch", () => {
  let models: LocalModelServer;

  beforeAll(() => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
  });
  afterAll(() => models.close());

  /** A file host whose independent read disagrees with the edit session. */
  function stubbedHost(change: (after: ModelState) => ModelState): LocalHost {
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    return {
      ...host,
      edit: (tool, extra, args, editArgs, build, afterSave) =>
        host.edit(tool, extra, args, editArgs, build, afterSave && (saved => afterSave(saved, async () => {
          const model = await models.head(args.model_id);
          if (!model) throw new Error("Missing saved model");
          return change(model);
        }))),
    };
  }

  it.each(["warning", "unavailable"])("reports incomplete linked coverage on a provider %s without failing the save", async mode => {
    const id = "linked-" + mode;
    await models.seed(starterModel(id));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const { client, call } = await connect({
      ...host,
      linkedSurfaces: async () => {
        if (mode === "unavailable") throw new Error("private-path");
        return { sources: [], note: "Linked floor plans are still loading." };
      },
    });
    try {
      const { saved } = await previewAndApply(call, id, NEW_LEVEL);
      const v = saved.verification as Verification;
      expect(v.verdict).toBe("verified");
      expect(v.summary).toContain("findings incomplete");
      expect(v.findings.note).toContain(mode === "warning" ? "Linked floor plans are still loading" : "could not be read");
      expect(v.findings.note).not.toContain("private-path");
    } finally { await client.close(); }
  }, 120_000);

  it.each(["different-branch", "revoked"])("withholds derived details after a save with %s access", async mode => {
    await models.seed(starterModel(mode));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    let revoked = false;
    const { client, call } = await connect({
      ...host,
      authorize: (extra, ask) => revoked ? Promise.resolve({ ok: false as const, reason: "Scripts disabled" }) : host.authorize(extra, ask),
      withModel: (extra, args, work) => host.withModel(extra, args, session => {
        if (session.revision() === 1) {
          if (mode === "revoked") revoked = true;
          else jest.spyOn(session, "branch").mockReturnValue({
            branchId: "another", modelId: mode, baseModelId: mode, baseRevision: 0, name: "Another",
            createdBy: "tester", createdAt: "2026-01-01T00:00:00Z", state: "open",
          });
        }
        return work(session);
      }),
    });
    try {
      const { saved } = await previewAndApply(call, mode, NEW_LEVEL);
      expect(saved.verification).toBeUndefined();
      expect(saved.verification_note).toContain(mode === "revoked" ? "Access changed" : "another model or branch");
      expect((await models.head(mode))?.revision).toBe(1);
    } finally { await client.close(); }
  }, 120_000);

  it("withholds verification when the fresh session sees the edit ahead of its durable watermark", async () => {
    await models.seed(starterModel("ahead"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const { client, call } = await connect({
      ...host,
      withModel: (extra, args, work) => host.withModel(extra, args, session => {
        if (session.revision() === 1) jest.spyOn(session, "savedThrough").mockReturnValue(0);
        return work(session);
      }),
    });
    try {
      const { saved } = await previewAndApply(call, "ahead", NEW_LEVEL);
      expect(saved.verification).toBeUndefined();
      expect(saved.verification_note).toContain("durable");
    } finally { await client.close(); }
  }, 120_000);

  it.each(["wrong-model", "stale", "advanced", "unreadable"])("keeps the save but withholds verification on %s readback", async id => {
    await models.seed(starterModel(id));
    const host = stubbedHost(after => {
      if (id === "unreadable") throw new Error("private-path");
      if (id === "wrong-model") return { ...after, modelId: "other" };
      return { ...after, revision: (id === "stale" ? 0 : 2) as ModelState["revision"] };
    });
    const { client, call } = await connect(host);
    try {
      const { saved } = await previewAndApply(call, id, NEW_LEVEL);
      expect(saved.verification).toBeUndefined();
      expect(saved.verification_note).toMatch(/read/i);
      expect(saved.verification_note).not.toContain("private-path");
      expect((await models.head(id))?.revision).toBe(1);
    } finally { await client.close(); }
  }, 120_000);

  it("catches wrong values even when the saved IDs and counts are correct", async () => {
    await models.seed(starterModel("wrong-value"));
    const host = stubbedHost(after => {
      const level = after.elements["level-2"];
      if (!level || level.kind !== "level") throw new Error("Missing level");
      return { ...after, elements: { ...after.elements, "level-2": { ...level, elevationMm: 9999 } } };
    });
    const { client, call } = await connect(host);
    try {
      const { saved } = await previewAndApply(call, "wrong-value", NEW_LEVEL);
      expect(saved.verification).toMatchObject({
        verdict: "mismatch", different_values: { count: 1, ids: ["level-2"] }, evidence: { source: "saved_file", read_revision: 1 },
      });
    } finally { await client.close(); }
  }, 120_000);

  it("a record outside the preview that changed makes a mismatch and names it", async () => {
    await models.seed(starterModel("outside"));
    const host = stubbedHost((after) => {
      const level = after.elements["level-1"];
      if (!level) throw new Error("no level-1");
      return { ...after, elements: { ...after.elements, ["level-1"]: { ...level, name: "Renamed by someone else" } } };
    });
    const { client, call } = await connect(host);
    try {
      const { saved } = await previewAndApply(call, "outside", NEW_LEVEL);
      const v = saved.verification as Verification;
      expect(v.verdict).toBe("mismatch");
      expect(v.landed_not_previewed).toEqual({ count: 1, ids: ["level-1"] });
      expect(v.preservation).toEqual({ ok: false, changed_outside: 1 });
      expect(v.reasons?.join(" ")).toContain("outside the preview changed: level-1");
      expect(v.summary).toMatch(/^Mismatch: /);
    } finally {
      await client.close();
    }
  }, 120_000);

  it("a previewed record that did not land makes a mismatch and names it", async () => {
    await models.seed(starterModel("missing"));
    const host = stubbedHost((after) => {
      const { ["level-2"]: _dropped, ...rest } = after.elements;
      return { ...after, elements: rest };
    });
    const { client, call } = await connect(host);
    try {
      const { saved } = await previewAndApply(call, "missing", NEW_LEVEL);
      const v = saved.verification as Verification;
      expect(v.verdict).toBe("mismatch");
      expect(v.landed).toEqual({ created: 0, changed: 0, deleted: 0 });
      expect(v.previewed).toEqual({ created: 1, changed: 0, deleted: 0 });
      expect(v.previewed_not_landed).toEqual({ count: 1, ids: ["level-2"] });
      expect(v.reasons?.join(" ")).toContain("did not change: level-2");
    } finally {
      await client.close();
    }
  }, 120_000);
});
