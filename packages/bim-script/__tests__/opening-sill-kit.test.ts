/**
 * @jest-environment node
 *
 * Bug 76: the kit writes and reads the one sill every reader takes,
 * `opening.sill_mm` (`openingSillMm`). `building.openingSill` reads it (own,
 * else type, else the default), `building.setOpeningSill` writes it, and a
 * sill handed in under another key (`architecture.sill_height`, which no
 * reader takes) is refused before any edit instead of silently leaving the
 * window at 900 mm.
 */
import {
  DEFAULT_SETTINGS,
  ELEMENTS_CORE_FEATURE,
  ELEMENTS_CREATE_FEATURE,
  ELEMENT_TYPES_FEATURE,
  OPENING_SILL_KEY,
  executeCommand,
  hostVoidsOf,
  openingSillMm,
  withUpgradePolicy,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, runScript, sliceModel, units } from "../src";

describe("the kit reads and writes the one sill (bug 76)", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  it("refuses a sill under another key, reads own/type/default sills and sets or clears an own sill", async () => {
    const seen: Record<string, number> = {};
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, kinds: ["wall", "opening", "element_type"] },
      parameters: {},
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
        const wall = building.wall(ctx, {
          level, from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(8000), y: units.mm(0) },
          thickness: units.mm(200), height: units.mm(2700),
        });
        const spec = { wall, width: units.mm(900), height: units.mm(1000) };
        for (const key of ["architecture.sill_height", "arch.sill_height", "sill_height", "x.sill_height_mm"]) {
          expect(() => building.window(ctx, { ...spec, along: units.mm(1000), values: { [key]: 1500 } })).toThrow(/opening\.sill_mm/);
          expect(() => building.door(ctx, { ...spec, along: units.mm(1000), values: { [key]: 1500 } })).toThrow(/sill/);
        }
        expect(ctx.model.ofKind("opening")).toHaveLength(0);

        ctx.edit({ type: "create_element_type", typeId: "high", name: "High sill", forKinds: ["opening"], values: { [OPENING_SILL_KEY]: 1200 } });
        const fallback = building.window(ctx, { ...spec, id: "fallback", along: units.mm(1000) });
        const typed = building.window(ctx, { ...spec, id: "typed", typeId: "high", along: units.mm(2500) });
        const own = building.window(ctx, { ...spec, id: "own", typeId: "high", along: units.mm(4000), sill: units.mm(1600) });
        const door = building.door(ctx, { ...spec, id: "door", along: units.mm(5500), height: units.mm(2100) });
        const raised = building.window(ctx, { ...spec, id: "raised", along: units.mm(7000) });
        building.setOpeningSill(ctx, raised, units.mm(1500));
        building.setOpeningSill(ctx, own, null);
        for (const id of [fallback, typed, own, door, raised]) seen[id] = building.openingSill(ctx, id);
        expect(() => building.openingSill(ctx, wall)).toThrow(/not a door, window or opening/);
        expect(() => building.setOpeningSill(ctx, wall, units.mm(100))).toThrow(/not a door, window or opening/);
      },
    });
    const empty: ModelState = { modelId: "sill-kit", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const out = await runScript(script, {
      slice: sliceModel(empty, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE]),
      values: {}, scriptHash: "sha256:sill-kit",
    });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") throw new Error("expected edits");
    // Own sill cleared: the typed window takes its type's 1200 mm again.
    expect(seen).toEqual({ fallback: 900, typed: 1200, own: 1200, door: 0, raised: 1500 });

    let model = empty;
    withUpgradePolicy(() => true, () => {
      for (const batch of out.batches) {
        for (const cmd of batch.commands) {
          const r = executeCommand(model, cmd);
          if (!r.ok) throw new Error(`${cmd.type}: ${r.error.message}`);
          model = { ...r.model, revision: (model.revision + 1) as Revision };
        }
      }
    });
    const wallId = Object.values(model.elements).find((e) => e.kind === "wall")!.id;
    for (const [id, sill] of Object.entries(seen)) {
      const el = model.elements[id]!;
      if (el.kind !== "opening") throw new Error(`${id} is not an opening`);
      expect([id, openingSillMm(el, model.elements)]).toEqual([id, sill]);
      const ys = hostVoidsOf(model.elements, wallId).find((v) => v.elementId === id)!.profile.map((p) => p.y);
      expect([id, Math.min(...ys)]).toEqual([id, sill]);
      expect(Object.keys(el.values ?? {}).filter((k) => /sill_height/.test(k))).toEqual([]);
    }
    expect((model.elements.raised as { values?: Record<string, unknown> }).values?.[OPENING_SILL_KEY]).toBe(1500);
    expect((model.elements.own as { values?: Record<string, unknown> }).values?.[OPENING_SILL_KEY]).toBeUndefined();
  });
});
