/**
 * @jest-environment node
 *
 * bim_script_reference answers a guess with what it meant (#256, MutinyBench
 * failure mode F5). The command names agents guessed in the traces came back
 * found: false with nothing that pointed at the real command, and "cap" never
 * reached route_run's capEnd. Each case fails on the reference before this
 * change; no tool is added.
 */
import { FEATURED_EXAMPLES } from "../src/scripts/example-index";
import { assertBudget, indexBudget } from "../scripts/budgets";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { installModelSetupHost } from "@permitzip/bim-kernel";
import { PACK_READ_POINT, contribute, definePack, type Pack } from "@permitzip/bim-kernel/packs";
import { addOnPack } from "../../bim-script-runner/__tests__/fixtures/opt-in-showcase";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { allKitRecipes, kitNamespaceCatalog, KIT_EXAMPLES, KIT_RECIPES, RECIPE_STAGES, recipesForStage, referenceTopic } from "@permitzip/bim-script";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
type Body = Record<string, unknown>;

const idleRunner = {
  id: "idle",
  limits: { memoryMb: 1024, wallMs: 30_000, outputBytes: 2 * 1024 * 1024 },
  async run(): Promise<never> {
    throw new Error("The reference runs no script.");
  },
};

describe("reference-did-you-mean", () => {
  let models: LocalModelServer;
  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
  });
  afterEach(() => models.close());

  async function referenceText(args: Body, ready: boolean | "off" = true): Promise<string> {
    const runner = ready ? idleRunner : { ...idleRunner, availability: async () => ({ ok: false as const, reason: "Synthetic runner not installed" }) };
    const server = createBimToolServer({ host: createLocalHost({ server: models, repoRoot: REPO_ROOT, runner, scripts: ready !== "off", approve: "auto" }), schemas: LOCAL_SCHEMAS });
    const c = new Client({ name: "did-you-mean", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), c.connect(a)]);
    const res = (await c.callTool({ name: "bim_script_reference", arguments: args })) as { content?: { text?: string }[] };
    await c.close();
    return res.content?.[0]?.text ?? "{}";
  }

  async function reference(args: Body, ready: boolean | "off" = true): Promise<Body> {
    const text = await referenceText(args, ready);
    return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { refused: text };
  }

  /** Act as a server whose opt-in list (MUTINYBIM_OPT_IN_ADDONS) loaded `packs`, for the length of `fn`. */
  async function withHostList(packs: readonly Pack[], fn: () => Promise<void>): Promise<void> {
    const undo = installModelSetupHost(() => packs, { resolveSettingsPins: true });
    try {
      await fn();
    } finally {
      undo();
    }
  }

  it("discovers the footing takeoff under documents and lists the structural dependency", async () => {
    const result = await reference({ stage: "document", search: "footing concrete volume", target_add_ons: ["mechanical"] });
    expect(result.recipes).toContainEqual(expect.objectContaining({
      name: "Footing concrete volume", required_add_ons: ["struct"],
      capability: expect.objectContaining({ status: "missing_from_target", missing: ["struct"] }),
    }));
  });

  it("classifies every authored worked recipe exactly once", () => {
    expect(RECIPE_STAGES.flatMap((stage) => recipesForStage(stage).map((row) => row.recipe.name)).sort())
      .toEqual(KIT_RECIPES.map((recipe) => recipe.name).sort());
  });

  it("finds development feasibility under checks", async () => {
    const result = await reference({ stage: "check", search: "pro forma" });
    expect(result.recipes).toContainEqual(expect.objectContaining({ name: "Schematic development pro forma from the model" }));
  });

  it("searches inside one stage, describes declared pack gaps and gives a stable content revision", async () => {
    const args = { stage: "model", search: "rooftop unit", target_add_ons: ["architecture"] };
    const answer = await reference(args);
    expect(answer).toMatchObject({
      stage: "model", declared_target_add_ons: ["architecture"],
      recipes: [{
        name: "Rooftop unit", required_add_ons: ["mechanical"], revision: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        capability: { status: "missing_from_target", missing: ["mechanical"] },
      }],
    });
    const present = await reference({ ...args, target_add_ons: ["mechanical"] });
    expect(present.recipes).toEqual([expect.objectContaining({
      revision: (answer.recipes as { revision: string }[])[0]?.revision,
      capability: expect.objectContaining({ status: "needs_model_content" }),
    })]);
    const plumbing = await reference({ stage: "model", search: "water heater", target_add_ons: ["struct"] });
    expect(plumbing.recipes).toEqual([expect.objectContaining({
      name: "Water heater",
      required_add_ons: ["plumbing_gas"],
      capability: { status: "missing_from_target", reason: expect.any(String), missing: ["plumbing_gas"] },
    })]);
  });

  it("lists the vent trim under modeling and identifies the plumbing add-on it needs", async () => {
    const args = { stage: "model", search: "vent dead leg" };
    const missing = await reference({ ...args, target_add_ons: ["mechanical"] });
    expect(missing.recipes).toEqual([expect.objectContaining({
      name: "Trim a vent dead leg back to its tee",
      required_add_ons: ["plumbing_gas"],
      capability: expect.objectContaining({ status: "missing_from_target", missing: ["plumbing_gas"] }),
    })]);
    const present = await reference({ ...args, target_add_ons: ["plumbing_gas"] });
    expect(present.recipes).toEqual([expect.objectContaining({
      name: "Trim a vent dead leg back to its tee",
      capability: expect.objectContaining({ status: "runner_ready" }),
    })]);
  });

  it("distinguishes manual app steps from a missing script runner without affecting saved state", async () => {
    const before = await models.head("demo");
    const answer = await reference({ stage: "exchange" }, false);
    expect(answer.recipes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "IFC import (app step)", capability: expect.objectContaining({ status: "app_step" }) }),
      expect.objectContaining({ name: "IFC export", capability: expect.objectContaining({ status: "script_unavailable", reason: expect.stringContaining("Synthetic runner not installed") }) }),
      expect.objectContaining({ name: "CAD link", capability: expect.objectContaining({ status: "script_unavailable", reason: expect.stringContaining("Synthetic runner not installed") }) }),
    ]));
    expect(await models.head("demo")).toEqual(before);
  });

  it("lists, searches and describes a listed opt-in add-on's reads when asked with target_add_ons", async () => {
    await withHostList([addOnPack], async () => {
      const read = { kind: "read", name: "optintest.answer", label: "Opt-in answer", addOn: "optintest", version: "0.1.0", signature: 'ctx.read("optintest.answer", input)' };
      const scoped = { target_add_ons: ["optintest"] };
      const enabled = await reference(scoped);
      expect(enabled.addon_reads).toEqual([read, expect.objectContaining({ name: "optintest.showcase_commands" })]);
      const unavailable = await reference(scoped, false);
      expect(unavailable.script_machine).toMatchObject({ ready: false, message: expect.stringContaining("Synthetic runner not installed") });
      expect(unavailable.addon_reads).toEqual([read, expect.objectContaining({ name: "optintest.showcase_commands" })]);
      assertBudget("Reference index", indexBudget(unavailable));
      const disabled = await reference(scoped, "off");
      expect(disabled.script_machine).toMatchObject({ ready: false, message: expect.stringContaining("--no-scripts") });
      expect(disabled.addon_reads).toEqual(unavailable.addon_reads);
      assertBudget("Reference index", indexBudget(disabled));
      const recipes = Object.fromEntries(allKitRecipes().map((r) => [r.task, r.name]));
      const standard = await reference({});
      const guide = await reference({ topic: "BIMScript rules" });
      expect(guide.rules).toMatchObject({ levels: "ctx.model.levels()", units: expect.stringContaining("ctx.edit:mm") });
      for (const reply of [enabled, unavailable, disabled, standard, await reference({}, false), await reference({}, "off")]) {
        expect(JSON.stringify(reply).length).toBeLessThan(7_000);
        const examples = reply.examples as { count: number; featured: string[] };
        expect(examples.count).toBe(KIT_EXAMPLES.length);
        expect(examples.featured.map(row => row.split(": ", 1)[0])).toEqual(FEATURED_EXAMPLES);
        const rules = reply.rules as Record<string, string>;
        expect(rules.provenance).toContain("strictProvenance");
        if (rules.topic) expect(rules.topic).toBe(guide.name);
        else expect(rules).toEqual(guide.rules);
        for (const [i, { namespace, count, names }] of kitNamespaceCatalog(1).entries()) {
          const line = (reply.kit as string[])[i]!;
          if (namespace) expect(line.split(": ", 1)[0]).toBe(`${namespace} (${count})`);
          else expect(line).toBe(names.join(","));
        }
        const tasks = reply.tasks as Record<string, string>;
        expect(Object.keys(tasks)).toEqual(Object.keys(recipes));
        for (const [task, topic] of Object.entries(tasks)) {
          expect(referenceTopic(topic)).toMatchObject({ kind: "recipe", name: recipes[task] });
        }
      }
      expect((await reference({ ...scoped, search: "optintest.*" })).hits).toEqual(expect.arrayContaining([read]));
      expect(await reference({ ...scoped, topic: read.name })).toEqual(read);
      expect(await reference({ ...scoped, topic: "optintest.showcase_commands" })).toMatchObject({ example: expect.stringContaining("Proposed Showcase edits") });
      // Unasked, the index lists no reads, only how to ask; the read isn't a topic.
      expect(standard.addon_reads).toBeUndefined();
      expect(standard.opt_in_add_ons).toBe("optintest: target_add_ons:[id] lists its reads; a model must pin it to run them");
      expect(await reference({ topic: read.name })).toMatchObject({ found: false });
      // A first-party trade is on already: naming it lists no opt-in reads.
      expect((await reference({ target_add_ons: ["mechanical"] })).addon_reads).toBeUndefined();
      expect((await reference({ target_add_ons: ["elsewhere"] })).refused).toBe('This server has no opt-in add-on "elsewhere". It has: optintest. List each at most once.');
      expect((await reference({ ...scoped, library: "list" })).refused).toBe("target_add_ons lists add-on reads in the index and lookups; saved scripts don't take it.");
    });
  });

  it("looks up active first-party reads without adding them to the opt-in index", async () => {
    expect((await reference({})).addon_reads).toBeUndefined();
    expect(await reference({ topic: "struct.load_path" })).toMatchObject({
      kind: "read", name: "struct.load_path", example: expect.stringContaining('ctx.read<LoadPath>("struct.load_path")'),
    });
    expect(await reference({ topic: "electrical.loads" })).toMatchObject({ kind: "recipe", addon_read: { kind: "read", name: "electrical.loads" } });
  });

  it("a server with no opt-in list refuses target_add_ons outside a stage, and says so", async () => {
    expect((await reference({})).opt_in_add_ons).toBeUndefined();
    expect((await reference({ target_add_ons: ["optintest"] })).refused).toBe('This server has no opt-in add-on "optintest". It lists no opt-in add-ons. List each at most once.');
  });

  // A pack read's id isn't namespaced (PACK_READ_POINT), so an add-on can name a read like a kit topic.
  it("a kit topic keeps its name when an add-on read shares it, and names the read too", async () => {
    const clash = definePack({ id: "clash", name: "Name clash", version: "0.1.0", kernel: "^1.14.0" }, [
      contribute(PACK_READ_POINT, [{ id: "units.mm", label: "Not the kit's millimetres", run: () => 1 }]),
    ]);
    await withHostList([clash], async () => {
      const kit = await reference({ topic: "units.mm" });
      expect(kit).toMatchObject({ kind: "function", name: "units.mm" });
      const scoped = await reference({ target_add_ons: ["clash"], topic: "units.mm" });
      expect(scoped).toMatchObject({ ...kit, addon_read: { kind: "read", name: "units.mm", addOn: "clash", signature: 'ctx.read("units.mm", input)' } });
      expect(scoped.note).toBe('The clash add-on also has a read named "units.mm". This topic is the kit\'s units.mm; call the read with ctx.read("units.mm", input).');
    });
  });

  // Registry ids hold a-z, 0-9, "_", "." and ":"; a locale's collation puts the punctuation first, code points don't.
  // The s ids part ways by locale too: Estonian collation puts z before t, Lithuanian y before k.
  it("lists and searches an add-on's reads in code-point order, whatever the machine's locale", async () => {
    const order = ["mixed.alpha.x", "mixed.alpha2", "mixed.alpha:x", "mixed.alpha_2", "mixed.beta", "mixed.s_t", "mixed.s_z", "mixed.si", "mixed.sk", "mixed.st", "mixed.sy", "mixed.sz"];
    const mixed = definePack({ id: "mixed", name: "Mixed punctuation", version: "0.1.0", kernel: "^1.14.0" }, [
      contribute(PACK_READ_POINT, [...order].reverse().map((id) => ({ id, label: id, run: () => null }))),
    ]);
    await withHostList([mixed], async () => {
      const listed = ((await reference({ target_add_ons: ["mixed"] })).addon_reads as { name: string }[]).map((r) => r.name);
      expect(listed).toEqual(order);
      // Every read here scores the same for this search, so the tie-break alone sets their order.
      const searched = ((await reference({ target_add_ons: ["mixed"], search: "mixed.*" })).hits as { kind: string; name: string }[]).filter((h) => h.kind === "read").map((h) => h.name);
      expect(searched).toEqual(order);
    });
  });

  it.each(["default", "programmable"])("pages the %s host inventory without exposing its reads", async mode => {
    // The compact inventory alone takes 7,001 characters before the guide and hints.
    const inventory = Array.from({ length: 200 }, (_, i) => ({ id: "pack" + String(i).padStart(3, "0"), version: "0.1.0" }));
    const packs = inventory.map(({ id, version }) => definePack({ id, name: id, version, kernel: "^1.14.0" }, [
      contribute(PACK_READ_POINT, [{ id: id + ".answer", label: "Answer", run: () => null }]),
    ]));
    const env = jest.replaceProperty(process, "env", { ...process.env, MUTINYBIM_REFERENCE_INDEX: mode });
    try {
      await withHostList(packs, async () => {
        const seen: typeof inventory = [];
        for (;;) {
          const text = await referenceText(seen.length ? { target_add_ons: [], offset: seen.length } : {});
          expect(text.length).toBeLessThan(7000);
          const page = JSON.parse(text);
          if (!seen.length) {
            expect(page.module).toContain("@permitzip/bim-script");
            expect(page.next_offset).toBeGreaterThan(0);
          }
          expect(page.over_by).toBeGreaterThan(0);
          expect(page.opt_in_add_ons).toContain("next_offset");
          expect(page.addon_reads).toBeUndefined();
          expect(page.addon_read_names).toBeUndefined();
          expect(page.carried_add_ons.length).toBeGreaterThan(0);
          seen.push(...page.carried_add_ons);
          if (page.next_offset === null) break;
          expect(page.next_offset).toBe(seen.length);
          expect(page.next_offset).toBeLessThan(inventory.length);
        }
        expect(seen).toEqual(inventory);
        expect(await reference({ target_add_ons: [], offset: inventory.length })).toHaveProperty("refused");
        const topic = "pack199.answer";
        expect(await reference({ topic })).toMatchObject({ found: false });
        expect(await reference({ target_add_ons: ["pack199"], topic })).toMatchObject({ kind: "read", name: topic });
      });
    } finally {
      env.restore();
    }
  });

  it.each(["default", "programmable"])("bounds the %s index at 6,999 characters and keeps every opt-in read reachable", async mode => {
    const env = jest.replaceProperty(process, "env", { ...process.env, MUTINYBIM_REFERENCE_INDEX: mode });
    const scoped = { target_add_ons: ["crowd"] };
    const pack = (ids: string[], label: string) => definePack({ id: "crowd", name: "Crowd", version: "0.1.0", kernel: "^1.14.0" }, [
      contribute(PACK_READ_POINT, ids.map(id => ({ id, label, run: () => null }))),
    ]);
    try {
      // Calibrate against the live catalog after all optional hints have been shortened.
      const id = "crowd.first";
      let padding = 7000;
      await withHostList([pack([id], "x".repeat(padding))], async () => {
        const text = await referenceText(scoped);
        expect(text.length).toBeLessThan(7000);
        padding -= JSON.parse(text).over_by;
      });
      await withHostList([pack([id], "x".repeat(padding))], async () => {
        const text = await referenceText(scoped);
        expect(text.length).toBe(6999);
        expect(JSON.parse(text).addon_reads).toMatchObject([{ name: id }]);
      });
      await withHostList([pack([id], "x".repeat(padding + 1))], async () => {
        const text = await referenceText(scoped);
        expect(text.length).toBeLessThan(7000);
        expect(JSON.parse(text)).toMatchObject({ over_by: 1, addon_read_names: [id], next_offset: null });
        expect(await reference({ ...scoped, topic: id })).toMatchObject({ name: id, label: "x".repeat(padding + 1) });
      });

      const ids = Array.from({ length: 80 }, (_, i) => "crowd." + String(i).padStart(2, "0") + "a".repeat(80));
      await withHostList([pack(ids, "y".repeat(100))], async () => {
        const first = await reference(scoped);
        expect(first.next_offset).toBeGreaterThan(0);
        const second = await reference({ ...scoped, offset: first.next_offset });
        for (const page of [first, second]) assertBudget("Read names", indexBudget(page));
        expect(second.next_offset).toBeNull();
        expect([first.addon_read_names, second.addon_read_names].flat()).toEqual(ids);
        expect(await reference({ ...scoped, topic: ids.at(-1) })).toMatchObject({ name: ids.at(-1) });
      });
    } finally {
      env.restore();
    }
  });

  it.each(["standard", "programmable"])("lists all names in %s mode with a selected opt-in pack and scripts off", async mode => {
    const env = jest.replaceProperty(process, "env", { ...process.env, MUTINYBIM_REFERENCE_INDEX: mode });
    const ids = Array.from({ length: 8 }, (_, i) => `crowd.read_${i}`);
    const crowd = definePack({ id: "crowd", name: "Crowded reads", version: "0.1.0", kernel: "^1.14.0" }, [
      contribute(PACK_READ_POINT, ids.map((id) => ({ id, label: `A synthetic read with a long label, ${id}`, run: () => null }))),
    ]);
    try {
      await withHostList([crowd], async () => {
        const scope = { target_add_ons: ["crowd"] };
        const index = await reference(scope, "off");
        assertBudget("Scoped index", indexBudget(index));
        expect((index.addon_reads as { name: string }[]).map(r => r.name)).toEqual(ids);
        const names = KIT_EXAMPLES.map(({ name }) => name);
        const seen: string[] = [];
        for (;;) {
          const text = await referenceText({ ...scope, examples: "list", offset: seen.length }, "off");
          expect(text.length).toBeLessThan(7000);
          const page = JSON.parse(text);
          expect(page.count).toBe(names.length);
          expect(page.examples.length).toBeGreaterThan(0);
          seen.push(...page.examples);
          if (page.next_offset === null) break;
          expect(page.next_offset).toBe(seen.length);
          expect(seen.length).toBeLessThan(names.length);
        }
        expect(seen).toEqual(names);
        expect((await reference({ examples: "list", target_add_ons: ["unknown"] })).refused).toContain("unknown");
        const missing = await reference({ example: "?" });
        expect(missing).toMatchObject({ found: false, examples: names.slice(0, (missing.examples as string[]).length) });
        if (mode === "standard") {
          for (const name of seen) {
            expect(await reference({ example: name })).toMatchObject({ example: name, source: expect.stringContaining("defineScript") });
          }
        }
      });
    } finally {
      env.restore();
    }
  });

  it.each([
    ["rotate_part", "rotate_elements"],
    ["set_part_mark", "set_parameters"],
    ["cap_run_end", "route_run"],
  ])("command %s isn't found and did_you_mean leads with %s", async (guess, meant) => {
    const answer = await reference({ command: guess });
    expect(answer).toMatchObject({ found: false, command: guess });
    expect((answer.did_you_mean as string[])[0]).toBe(meant);
    expect(answer.message).toEqual(expect.stringContaining(`Did you mean ${meant}`));
  });

  it("command update_part suggests set_parameters and set_element_values", async () => {
    const answer = await reference({ command: "update_part" });
    expect((answer.did_you_mean as string[]).slice(0, 3)).toEqual(expect.arrayContaining(["set_parameters", "set_element_values"]));
  });

  it("a command name sent as a topic is pointed at the command", async () => {
    const answer = await reference({ topic: "rotate_part" });
    expect(answer).toMatchObject({ found: false, topic: "rotate_part" });
    expect((answer.did_you_mean as string[])[0]).toBe("rotate_elements");
  });

  it.each([["lock_elements"], ["demolish_elements"]])("a real command %s sent as a topic answers as that command, not its opposite", async (name) => {
    const answer = await reference({ topic: name });
    expect(answer).toMatchObject({ command: name, topic: name });
    expect(answer.found).not.toBe(false);
    expect(answer.fields).toEqual(expect.arrayContaining([expect.stringMatching(/^(elementIds|ids):/)]));
    expect(answer.did_you_mean).toBeUndefined();
  });

  it('search "cap" names routes.capEnd and the capEnd option on routes.along and route_run', async () => {
    const answer = await reference({ search: "cap" });
    const hits = answer.hits as { name: string; options?: string[] }[];
    // The cap recipe leads; routes.capEnd (cap an end already in the model, #1345) is in the next three.
    expect(hits[0]?.name).toBe("Cap an open duct or pipe end");
    expect(hits.slice(1, 4).map((h) => h.name)).toContain("routes.capEnd");
    expect(hits.find((h) => h.name === "routes.along")).toMatchObject({ options: expect.arrayContaining(["capEnd"]) });
    // The raw command is under "capEnd" (the kit functions fill "cap"'s first results).
    const exact = (await reference({ search: "capEnd" })).hits as { name: string; options?: string[] }[];
    expect(exact.find((h) => h.name === "route_run")).toMatchObject({ options: ["capEnd"] });
  });

  it('search "IFC export" says a script writes it, as IFC 4.3 only', async () => {
    const answer = await reference({ search: "IFC export" });
    const first = (answer.hits as { name: string; summary: string }[])[0];
    expect(first?.name).toBe("IFC export");
    expect(first?.summary).toContain("IFC 4.3");
    expect(first?.summary).toContain("documents.exportModel");
  });
});
