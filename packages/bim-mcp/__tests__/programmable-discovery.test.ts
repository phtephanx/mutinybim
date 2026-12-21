/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 *
 * Exercise the real stdio transport and the isolated runner in Node outside Jest.
 */
import { assertBudget, toolBudget } from "../scripts/budgets";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Several cases check many pages and independent comparison slices. Each
// call starts a fresh process and retains its own short runner deadline.
jest.setTimeout(120_000);

describe("programmable discovery", () => {
  const client = new Client({ name: "discovery-test", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", resolve(__dirname, "fixtures/discovery-server.ts")],
    env: { MUTINYBIM_REFERENCE_INDEX: "programmable", TMPDIR: tmpdir() },
  });
  beforeAll(async () => { await client.connect(transport); }, 60_000);
  afterAll(async () => { await client.close(); });

  async function reference(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await client.callTool({ name: "bim_script_reference", arguments: args });
    const [{ text }] = z.tuple([z.object({ text: z.string() })]).parse(response.content);
    return response.isError ? { refused: text } : JSON.parse(text);
  }

  it("fits the guide and discovery selector in the same ten tools", async () => {
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(10);
    assertBudget("Programmable tools", toolBudget(tools));
    expect(tools.find(tool => tool.name === "bim_script_reference")?.inputSchema.properties).toHaveProperty("discover");
  });

  it("starts with the guide and model summary together, then batches lookups", () => {
    expect(client.getInstructions()).toMatch(/Start with bim_script_reference \(no arguments\) and bim_model_summary.*together.*batch.*discover/);
  });

  it("shares the index rules and shows how to find recipes without listing them up front", async () => {
    const guide = await reference({});
    expect(guide).toHaveProperty("discover");
    expect(guide.module).toBe('import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({kind,reads,parameters,run(ctx,values)})');
    expect(guide.kit).toContain("kit.examples");
    expect(guide.rules).toMatchObject({
      levels: expect.stringContaining("ctx.model.levels"),
      parts: expect.stringContaining("parts.part"),
      reads: expect.stringContaining("spaces:walls"),
      provenance: expect.stringContaining("strictProvenance"),
      native_first: expect.stringContaining("documents.diagram"),
      see_values: expect.stringContaining("ctx.report"),
      units: expect.stringContaining("units.*"),
    });
    expect(guide.workflow).toMatch(/system-wide setters.*ctx\.note.*requested/);
    expect(guide).not.toHaveProperty("tasks");
    expect(guide.opt_in_add_ons).toContain("optintest");
    expect(guide.carried_add_ons).toEqual([{ id: "optintest", version: expect.any(String) }]);
    const { opt_in_add_ons: _optIn, carried_add_ons: _carried, ...baseGuide } = guide;
    expect(JSON.stringify(baseGuide).length).toBeLessThan(1200);
    expect(JSON.stringify(guide).length).toBeLessThan(1400);
    expect(guide).not.toHaveProperty("examples");
    expect(guide.sample).toContain("kit.recipes");
    expect(await reference({ discover: String(guide.sample) })).toMatchObject({
      result: expect.arrayContaining([["ifc export", "IFC export"]]),
    });
    const scopedGuide = await reference({ target_add_ons: ["optintest"] });
    expect(scopedGuide.addon_reads).toEqual(expect.arrayContaining([expect.objectContaining({ name: "optintest.answer" })]));
    expect(scopedGuide).not.toHaveProperty("opt_in_add_ons");
    expect(scopedGuide).not.toHaveProperty("carried_add_ons");
  });

  it("composes ranked search, signatures and example source", async () => {
    expect(await reference({ discover: 'kit => kit.list("building.wall").names.slice(0,4).map(n => [n, kit.signature(n)])' })).toMatchObject({
      result: expect.arrayContaining([["building.wall", expect.any(String)]]),
    });
    expect(await reference({ discover: `kit => {
      const f = kit.functions.find(f => f.name === "ctx.edit");
      return [kit.topic(f.name).signature === f.signature, kit.example(kit.examples[0].name).length > 0, kit.recipes.length > 0];
    }` })).toEqual({ result: [true, true, true] });
    expect(await reference({ discover: 'kit => kit.declarations("routespec").includes("interface RouteSpec")' })).toEqual({ result: true });
    expect(await reference({ discover: 'k => k.search("wall").map(h => h.kind)' }))
      .toEqual({ result: expect.arrayContaining(["recipe"]) });
    expect(await reference({ discover: 'k => [k.signature("ctx.edit") === k.topic("ctx.edit").signature, k.signature("unknown"), k.list("routes.").names.includes("routes.along")]' }))
      .toEqual({ result: [true, null, true] });
    expect(await reference({ discover: 'k => k.list("ctx.", -1)' })).toHaveProperty("refused");
    expect(await reference({ topic: "ctx.edit" })).toHaveProperty("signature");
  });

  it("suggests functions for unmatched bare words only on the first page", async () => {
    expect(await reference({ discover: `k => [
      k.list("room"), k.list("building").names.every(n => n.startsWith("building.")),
      k.list("building", 9999), k.list("room."), k.example("building.room")
    ]` })).toEqual({ result: [
      { names: expect.arrayContaining(["building.room"]), next: null }, true,
      { names: [], next: null }, { names: [], next: null }, null,
    ] });
  });

  it("scopes search, topics and declarations to the requested add-on for one call", async () => {
    const discover = `kit => [
      kit.search("optintest.answer").some(h => h.name === "optintest.answer"), kit.topic("optintest.answer")?.label,
      kit.search("optintest_edit").some(h => h.name === "optintest_edit"), kit.lines("optintest_marker").length,
      kit.declarations("optintest_marker").includes("optintest_marker")
    ]`;
    const unscoped = { result: [false, null, false, 0, false] };
    expect(await reference({ discover })).toEqual(unscoped);
    expect(await reference({ discover, target_add_ons: ["optintest"] })).toEqual({
      result: [true, "Opt-in answer", true, 1, true],
    });
    expect(await reference({ discover })).toEqual(unscoped);
    const grep = "optintest_marker";
    expect(await reference({ grep, target_add_ons: ["optintest"], context: 1 })).toMatchObject({
      result: expect.arrayContaining([expect.stringContaining(grep)]),
    });
    expect(await reference({ grep })).toEqual({ result: [], truncated: false });
  });

  it("repeats the add-on lookup on each page", async () => {
    const args = {
      discover: 'k => ["x".repeat(3100), k.topic("optintest.answer").name.padEnd(3100)]',
      target_add_ons: ["optintest"],
    };
    const page = await reference(args);
    expect(page.next_offset).toBe(1);
    expect(await reference({ ...args, offset: page.next_offset })).toMatchObject({
      result: ["optintest.answer".padEnd(3100)], next_offset: null,
    });
  });

  it.each([
    { target_add_ons: ["missing"] },
    { target_add_ons: ["optintest", "optintest"] },
  ])("refuses $target_add_ons like direct search", async ({ target_add_ons }) => {
    const direct = await reference({ search: "wall", target_add_ons });
    expect(direct).toHaveProperty("refused");
    expect(await reference({ discover: "k => 1", target_add_ons })).toEqual(direct);
  });

  it.each(["metric window width", "documents.*", "PartBuilder.mechanism", "PartBuilder.build"])(
    "returns the same bounded cards for %s through direct and programmable search", async search => {
      const direct = await reference({ search });
      expect(JSON.stringify(direct).length).toBeLessThanOrEqual(6000);
      expect(direct.hits).toEqual(expect.arrayContaining([expect.objectContaining({
        kind: "function", signature: expect.any(String), example: expect.any(String),
      })]));
      expect(await reference({ discover: `kit => kit.search(${JSON.stringify(search)})` })).toEqual({ result: direct.hits });
      if (search === "PartBuilder.build") expect(direct).toHaveProperty("hits.0.example", "b.build()");
      if (search === "metric window width") {
        expect(direct).toHaveProperty("hits.0.example", expect.stringMatching(/^building\.window\(ctx, .*width: units\.in\(48\).*\)$/));
      }
      if (search === "PartBuilder.mechanism") {
        expect(direct).toHaveProperty("hits.0.example", expect.stringMatching(/^b\.mechanism\(.*joints: .*\)$/));
      }
    },
  );

  it("keeps main search order and the sending scripts hint on both paths", async () => {
    const sending = await reference({ search: "sending scripts" });
    expect(sending).toHaveProperty("hits.0.name", "Sending scripts");
    expect(await reference({ discover: 'kit => kit.search("sending scripts")' })).toEqual({ result: sending.hits });
    const direct = await reference({ search: "TextReplaceOp" });
    expect(await reference({ discover: 'kit => kit.search("TextReplaceOp")' })).toEqual({ result: direct.hits });
  });

  it("returns the same declaration lines through grep and kit.lines", async () => {
    const direct = await reference({ grep: "PlaceDamperSpec" });
    expect(direct.result).toContain("export interface PlaceDamperSpec {");
    expect(await reference({ discover: 'k => k.lines("PlaceDamperSpec")' })).toEqual({ result: direct.result });
  });

  it("suggests grep when lines is a search string instead of a range", async () => {
    expect(await reference({ lines: "system: {" })).toEqual({ refused: expect.stringContaining("grep") });
  });

  it("points plain words to search and reports the JS error for a missing example", async () => {
    expect(await reference({ discover: "panel schedule" })).toEqual({ refused: expect.stringContaining("search") });
    expect(await reference({ discover: 'k => [k.declarations("WallSpec"), k.example("missing").slice(0, 10)]' }))
      .toEqual({ refused: expect.stringMatching(/TypeError: .*null.*slice/) });
  });

  it("points unsupported command calls to the direct selector", async () => {
    expect(await reference({ discover: 'k => k.command("set_parameters")' }))
      .toEqual({ refused: expect.stringMatching(/TypeError: .*command:/) });
  });

  it("keeps declaration text compatible and suggests a line lookup for array operations", async () => {
    expect(await reference({ discover: 'k => k.declarations("cap").filter(Boolean)' }))
      .toEqual({ refused: expect.stringMatching(/TypeError: .*kit.lines/) });
    expect(await reference({ discover: `k => {
      const lines = k.lines("cap").filter(Boolean);
      return [lines.length > 0, lines.join("\\n") === k.declarations("CAP")];
    }` })).toEqual({ result: [true, true] });
    expect(await reference({ discover: 'k => k.lines("  ")' })).toEqual({ refused: expect.stringMatching(/keyword.*grep.*context/) });
  });

  it("pages complete examples without splitting source or retaining a cursor", async () => {
    const names = ["small-office", "wall-end-attachments", "wall-junctions"];
    const discover = `kit => ${JSON.stringify(names)}.map(n => kit.example(n))`;
    const rows: unknown[] = [];
    for (let i = 0; i < names.length; i++) {
      const page = await reference({ discover, offset: rows.length });
      expect(page).toMatchObject({ offset: rows.length, total_rows: names.length });
      expect(JSON.stringify(page).length).toBeLessThanOrEqual(6000);
      if (!Array.isArray(page.result)) throw new Error("Expected example rows");
      rows.push(...page.result);
      if (page.next_offset === null) break;
      expect(page.next_offset).toBe(rows.length);
    }
    expect(rows).toHaveLength(names.length);
    for (const [i, name] of names.entries()) {
      expect(await reference({ discover: `k => k.example("${name}")` })).toEqual({ result: rows[i] });
    }
    expect(await reference({ discover, offset: names.length })).toHaveProperty("refused");
    expect(await reference({ offset: 1 })).toEqual({ refused: expect.stringContaining("discover") });
  });

  it("pages uneven named lists together and preserves row order", async () => {
    const discover = 'k => ({a: Array.from({length: 3}, (_, i) => i + "x".repeat(3000)), b: ["one", "two"]})';
    for (let offset = 0; offset < 3; offset++) {
      expect(await reference({ discover, offset })).toEqual({
        result: { a: [offset + "x".repeat(3000)], b: ["one", "two"].slice(offset, offset + 1) },
        offset, next_offset: offset === 2 ? null : offset + 1, total_rows: 3,
      });
    }
  });

  // Overflowing batches from the b3 programmable discovery traces.
  it.each([
    "k=>({hits:k.search('rebound space'),ctx:k.list('ctx.'),use:k.search('space use catalog')})",
    "kit => ({panel:kit.search('panel'),transformer:kit.search('transformer'),feeder:kit.search('feeder'),level:kit.signature('building.level')})",
    'kit => [kit.declarations("PlanPoint"),kit.example("building.grid"),kit.example("building.column"),kit.search("defineScript").slice(0,5),kit.topic("script")]',
    'k=>[k.lines("insulat"),k.lines("wrap")]',
  ])("reassembles every mixed batch value in order from %s", async (discover) => {
    const entries = new Map<string | number, unknown>();
    const parts = new Map<string | number, string>();
    let offset = 0;
    for (;;) {
      const page = await reference({ discover, offset });
      expect(page).toMatchObject({ offset, result: expect.any(Array) });
      expect(JSON.stringify(page).length).toBeLessThanOrEqual(6000);
      if (!Array.isArray(page.result)) throw new Error("Expected entry rows");
      for (const row of page.result) {
        if ("json_part" in row) {
          expect(page.paging).toMatch(/join.*json_part.*JSON.parse.*next_offset/i);
          parts.set(row.key, (parts.get(row.key) ?? "") + row.json_part);
          entries.set(row.key, undefined);
        } else {
          expect(entries.has(row.key)).toBe(false);
          entries.set(row.key, row.value);
        }
      }
      offset += page.result.length;
      if (page.next_offset === null) {
        expect(page.total_rows).toBe(offset);
        break;
      }
      expect(page.next_offset).toBe(offset);
      expect(page.result.length).toBeGreaterThan(0);
    }
    for (const [key, json] of parts) entries.set(key, JSON.parse(json));
    const result = entries.has(0) ? [...entries.values()] : Object.fromEntries(entries);
    // Compare against the unpaged JSON in bounded slices from independent calls.
    const json = JSON.stringify(result);
    expect(json.length).toBeGreaterThan(6000);
    for (let i = 0; i <= json.length; i += 2000) {
      expect(await reference({ discover: `k => JSON.stringify((${discover})(k)).slice(${i}, ${i + 2000})` }))
        .toEqual({ result: json.slice(i, i + 2000) });
    }
  });

  it("pages object-of-lists batches whose rows or keys exceed 6,000 characters", async () => {
    async function collectKeyed(discover: string) {
      const entries = new Map<string | number, unknown>();
      const parts = new Map<string | number, string>();
      let offset = 0;
      for (;;) {
        const page = await reference({ discover, offset });
        expect(page).toMatchObject({ offset, result: expect.any(Array) });
        expect(JSON.stringify(page).length).toBeLessThanOrEqual(6000);
        if (!Array.isArray(page.result)) throw new Error("Expected keyed rows");
        for (const row of page.result) {
          if ("json_part" in row) {
            parts.set(row.key, (parts.get(row.key) ?? "") + row.json_part);
            entries.set(row.key, undefined);
          } else {
            entries.set(row.key, row.value);
          }
        }
        offset += page.result.length;
        if (page.next_offset === null) {
          expect(page.total_rows).toBe(offset);
          break;
        }
        expect(page.next_offset).toBe(offset);
      }
      for (const [key, json] of parts) entries.set(key, JSON.parse(json));
      return Object.fromEntries(entries);
    }

    expect(await collectKeyed("kit => ({ a: ['x'.repeat(3500)], b: ['y'.repeat(3500)] })")).toEqual({
      a: ["x".repeat(3500)],
      b: ["y".repeat(3500)],
    });
    expect(await collectKeyed("kit => ({ a: ['x'.repeat(6100)] })")).toEqual({
      a: ["x".repeat(6100)],
    });
    const manyEmpty = await collectKeyed("kit => Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ['k' + i, []]))");
    expect(Object.keys(manyEmpty)).toHaveLength(1000);
    expect(manyEmpty.k0).toEqual([]);
    expect(manyEmpty.k999).toEqual([]);
  });

  it("isolates runner JSON serialization and bindings from guest tampering", async () => {
    expect(await reference({ discover: "kit => { JSON.stringify = () => 'hello'; return 1; }" })).toEqual({ result: 1 });
    expect(await reference({ discover: "kit => { JSON.stringify = () => 'x'.repeat(7000); return 1; }" })).toEqual({ result: 1 });
    expect(await reference({ discover: "kit => { JSON.parse = () => 'hacked'; return typeof kit.signature('ctx.edit'); }" })).toEqual({ result: "string" });
    expect(await reference({ discover: "kit => { Object.prototype.toJSON = () => 'hijack'; return 1; }" })).toEqual({ result: 1 });
    expect(await reference({ discover: "kit => [typeof read, typeof query]" })).toEqual({ result: ["undefined", "undefined"] });
  });

  it("uses a fallback message for unstringifiable throws and keeps noted search answers within 6,000 characters", async () => {
    expect(await reference({ discover: "kit => { throw Symbol('s'); }" })).toEqual({
      refused: expect.stringMatching(/^Query threw an error\. /),
    });
    expect(await reference({ discover: "kit => { throw { toString() { throw 1; } }; }" })).toEqual({
      refused: expect.stringMatching(/^Query threw an error\. /),
    });
    const noted = await reference({ search: "wall", context: 2 });
    expect(JSON.stringify(noted).length).toBeLessThanOrEqual(6000);
    expect(noted.note).toMatch(/grep alone.*declarations/i);
  });

  it("rejects mixed selectors, oversized responses and excess reads, then serves a fresh runtime", async () => {
    expect(await reference({ discover: "kit => 1", target_add_ons: ["optintest"], command: "edit_ceiling", context: 5 }))
      .toEqual({ refused: expect.stringMatching(/^Remove command, context\..*target_add_ons/) });
    expect(await reference({ discover: "kit => 'x'.repeat(6001)" })).toEqual({ refused: expect.stringMatching(/6000.*slice.*next_offset/) });
    expect(await reference({ discover: "kit => Array.from({length:16}, () => kit.example('missing'))" })).toEqual({ result: Array(16).fill(null) });
    expect(await reference({ discover: "kit => { try { for (let i=0;i<17;i++) kit.example('missing'); } catch {} return true; }" }))
      .toEqual({ refused: expect.stringContaining("at most 16 reads") });
    expect(await reference({ discover: "kit => [typeof process, typeof fetch, typeof require, typeof kit.model]" }))
      .toEqual({ result: Array(4).fill("undefined") });
  });

  it.each([
    ["kit => { const a = []; for (let i=0;i<100;i++) a.push(new Uint8Array(1000000)); return a.length; }", /memory limit/i],
    // Under CPU contention the wall deadline can stop V8 during garbage collection.
    ["kit => { const a = []; while (true) a.push('x'.repeat(100000)); }", /memory limit|stopped after 2500 ms/i],
    ["kit => { while (true) {} }", /stopped after 2500 ms/],
  ] as const)("stops %s and serves the next lookup in a fresh process", async (discover, reason) => {
    const normal = { discover: 'kit => kit.signature("ctx.edit")' };
    const before = await reference(normal);
    expect(before.result).toEqual(expect.any(String));
    const rss = () => Number(readFileSync(`/proc/${transport.pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)?.[1]);
    const start = process.platform === "linux" ? rss() : undefined;
    expect(await reference({ discover })).toEqual({ refused: expect.stringMatching(reason) });
    expect(await reference(normal)).toEqual(before);
    // Allow incidental MCP allocations, well below either runaway's footprint.
    if (start !== undefined) expect(rss() - start).toBeLessThan(32 * 1024);
  });
});
