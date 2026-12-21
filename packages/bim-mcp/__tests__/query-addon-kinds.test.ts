/**
 * @jest-environment node
 *
 * bim_query_elements reads add-on kinds as it reads the kernel's: `kinds` takes
 * any kind the host's add-ons register (or the model stores), such as
 * `architecture.sweep` and `architecture.railing`, and refuses one it can't
 * find in words that name the close ones. An add-on row carries its class,
 * mark, level and the values its class's fields read (the fields schedules
 * read), so reading back a sweep or a railing needs no script. Showcase sheet
 * A-1110's sweeps and railing are the fixtures.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { CORE_TOOLS, CORE_TOOL_BUDGET, LOCAL_SCHEMAS, PACK_CONTROL_TOOL, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { localToolPacks } from "@permitzip/bim-mcp-packs";

type Row = { readonly id: string; readonly kind: string; readonly area: string; readonly facts: Record<string, unknown> };
type Answer = { readonly isError?: boolean; readonly text: string; readonly body: { readonly total?: number; readonly rows?: readonly Row[] } };

/** Sheet A-1110's ids (`packages/bim-first-party/src/seed/showcase-mediterranean-facade.ts`, `MEDITERRANEAN_IDS`). */
const MEDITERRANEAN_IDS = {
  roof: "a1110-roof",
  cornice: "a1110-cornice",
  sillCourse: "a1110-sill-course",
  ridgeCap: "a1110-ridge-cap",
  basin: "a1110-basin-curb",
  basinRail: "a1110-basin-rail",
  basinBead: "a1110-basin-bead",
} as const;
describe("bim_query_elements reads add-on kinds", () => {
  let models: LocalModelServer;
  let client: Client;
  let dir: string;

  beforeAll(async () => {
    models = startInMemoryModelServer();
    await models.seed(createShowcaseDemoModel("showcase-demo"));
    const host = createLocalHost({ server: models, repoRoot: resolve(__dirname, "../../.."), approve: "ask" });
    dir = mkdtempSync(join(tmpdir(), "query-addon-kinds-"));
    // The default list a local server sends: the core and the family switch, every other family opt-in.
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE, packs: [localToolPacks(host, dir)] });
    client = new Client({ name: "query-addon-kinds", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
  }, 120_000);
  afterAll(async () => {
    await client?.close();
    await models?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function query(args: Record<string, unknown>): Promise<Answer> {
    const response = await client.callTool({ name: "bim_query_elements", arguments: { model_id: "showcase-demo", ...args } });
    const text = (response.content as { text: string }[])[0]?.text ?? "";
    let body: Answer["body"] = {};
    try {
      body = JSON.parse(text) as Answer["body"];
    } catch {
      // A refusal is words, not JSON.
    }
    return { isError: response.isError === true, text, body };
  }

  it("returns the A-1110 sweeps for architecture.sweep, each with its class, mark, level, length and corners", async () => {
    const answer = await query({ kinds: ["architecture.sweep"], limit: 500 });
    expect(answer.isError).toBe(false);
    const rows = answer.body.rows ?? [];
    expect(rows.every((r) => r.kind === "architecture.sweep")).toBe(true);
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of [MEDITERRANEAN_IDS.cornice, MEDITERRANEAN_IDS.sillCourse, MEDITERRANEAN_IDS.ridgeCap, MEDITERRANEAN_IDS.basin, MEDITERRANEAN_IDS.basinBead]) {
      expect(byId.has(id)).toBe(true);
    }
    const cornice = byId.get(MEDITERRANEAN_IDS.cornice)!.facts;
    expect(cornice).toMatchObject({ what: "Sweep", class: "arch.sweep", mark: "CR-1", level: "Level 1", material: "architecture.plaster_warm" });
    // The outside faces of 24 x 16 ft centrelines with 8 in. walls: 2 x (24'-8" + 16'-8").
    expect(cornice.length_ft).toBeCloseTo(2 * (24 + 8 / 12) + 2 * (16 + 8 / 12), 1);
    // A closed loop of four corners; its section is the cornice's moulded outline.
    expect(cornice).toMatchObject({ corners: 4, closed: true });
    expect(cornice.section_outline_corners).toEqual(expect.any(Number));
    // The bead's section is the most a section takes: 128 corners. No stored text that long is copied into the row.
    const bead = byId.get(MEDITERRANEAN_IDS.basinBead)!.facts;
    expect(bead).toMatchObject({ mark: "BF-2", corners: 40, closed: true, section_outline_corners: 128 });
    expect(JSON.stringify(bead).length).toBeLessThan(1_000);
    const sill = byId.get(MEDITERRANEAN_IDS.sillCourse)!.facts;
    expect(sill).toMatchObject({ mark: "SC-1", corners: 2 });
    expect(sill).not.toHaveProperty("closed");
    expect(sill.length_ft).toBeCloseTo(24 + 8 / 12, 1);
  });

  it("returns the basin's railing for architecture.railing with its length and posts", async () => {
    const answer = await query({ kinds: ["architecture.railing"], ids: [MEDITERRANEAN_IDS.basinRail] });
    expect(answer.isError).toBe(false);
    expect(answer.body.total).toBe(1);
    const rail = answer.body.rows![0]!;
    expect(rail).toMatchObject({ id: MEDITERRANEAN_IDS.basinRail, kind: "architecture.railing" });
    expect(rail.facts).toMatchObject({ what: expect.any(String), class: "arch.railing", mark: "BR-1", level: "Level 1", corners: 40, closed: true, railing_style: "Picket" });
    expect(rail.facts.height_ft).toBeCloseTo(2, 2);
    expect(Number(rail.facts.railing_posts)).toBeGreaterThanOrEqual(40);
    expect(Number(rail.facts.length_ft)).toBeGreaterThan(9);
  });

  it("mixes kernel and add-on kinds in one filter", async () => {
    const answer = await query({ kinds: ["wall", "architecture.roof"], ids: [MEDITERRANEAN_IDS.roof, "a1110-wall-1"] });
    expect(answer.isError).toBe(false);
    expect((answer.body.rows ?? []).map((r) => r.kind).sort()).toEqual(["architecture.roof", "wall"]);
  });

  it("refuses an add-on kind it can't find, naming the close ones", async () => {
    const answer = await query({ kinds: ["architecture.swep"] });
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(/No element kind architecture\.swep/);
    expect(answer.text).toMatch(/Close: [^.]*architecture\.sweep/);
  });

  it("refuses a misspelt kernel kind the same way, and a kind that names nothing close in plain words", async () => {
    const typo = await query({ kinds: ["wal"] });
    expect(typo.isError).toBe(true);
    expect(typo.text).toMatch(/No element kind wal\b/);
    expect(typo.text).toMatch(/Close: [^.]*\bwall\b/);
    const nothing = await query({ kinds: ["zzqx.qqq"] });
    expect(nothing.isError).toBe(true);
    expect(nothing.text).toMatch(/No element kind zzqx\.qqq\./);
    expect(nothing.text).not.toMatch(/Close:/);
  });

  it("reads kernel kinds as before: no add-on facts on a wall, and the record kinds still pass", async () => {
    const walls = await query({ kinds: ["wall"], ids: ["a1110-wall-1"] });
    expect(walls.isError).toBe(false);
    const wall = walls.body.rows![0]!;
    expect(wall).toMatchObject({ id: "a1110-wall-1", kind: "wall" });
    for (const key of ["what", "corners", "length_ft", "closed"]) expect(wall.facts).not.toHaveProperty(key);
    const records = await query({ kinds: ["submittal", "divergence"] });
    expect(records.isError).toBe(false);
  });

  it("keeps the schema small: kinds is a list of ids, not an enum, and the core pack is still ten tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([...CORE_TOOLS, PACK_CONTROL_TOOL]);
    expect(tools).toHaveLength(CORE_TOOL_BUDGET);
    const kinds = (tools.find((t) => t.name === "bim_query_elements")!.inputSchema.properties as Record<string, { items?: Record<string, unknown> }>).kinds!;
    expect(kinds.items).not.toHaveProperty("enum");
    expect(kinds.items).toMatchObject({ type: "string" });
  });
});
