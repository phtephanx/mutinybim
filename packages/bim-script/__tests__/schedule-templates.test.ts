/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { defineScript, documents, runScript, sliceModel } from "../src";

installFirstPartyAddOns();

const slabTemplate = "struct:schedule_template:slab_quantity_schedule";

async function takeoff(options: { template?: string; partial?: boolean; unexpected?: boolean } = {}) {
  const m = twoLevels("slab-templates");
  for (const [i, id] of ["a", "b", "c", "wood", "outside"].entries()) {
    const x = 2000 * i;
    m.ok({
      type: "create_element", elementId: id, kind: "slab", levelId: "L1",
      placement: { kind: "area", outline: [{ x, y: 0 }, { x: x + 1000, y: 0 }, { x: x + 1000, y: 1000 }, { x, y: 1000 }] },
      size: { thicknessMm: 200 },
      values: { "material.id": id === "wood" ? "architecture.wood_oak" : "architecture.concrete_slab", ...(i < 2 ? { "struct.slab_mark": "S1" } : {}) },
    });
  }
  m.ok({ type: "create_group", groupId: "plan", name: "Plan", description: "", defaultVisibility: "show" });
  m.ok({ type: "assign_elements_to_group", ids: ["a", "b", "c", "wood"], groupId: "plan" });
  const script = defineScript({
    kind: "layout",
    reads: options.partial ? { kinds: ["view"] } : { all: true },
    run(ctx) {
      const templates = documents.scheduleTemplates(ctx);
      const template = templates.find((t) => t.id === slabTemplate);
      if (!template) throw new Error("Slab schedule missing");
      const id = documents.schedule(ctx, {
        template: options.template ?? template.id, name: template.name,
        filters: [{ path: "group_id", op: "equals", value: "plan" }],
        ...(options.unexpected ? { itemize: true } : {}),
      });
      const { rows, totals } = documents.scheduleRows(ctx, id);
      ctx.report("takeoff", { rows: rows.map((row) => [row.cells.slab_type, row.elements, row.cells["qto.volume"]]), totals });
    },
  });
  const result = await runScript(script, { slice: sliceModel(m.head, script.manifest.reads), values: {}, scriptHash: "slab-template" });
  return "report" in result ? result.report?.[0]?.value : undefined;
}

it("creates a grouped model schedule with the template exclusions and additional filter", async () => {
  expect(await takeoff()).toMatchObject({
    rows: [["NO TYPE", ["c"], 0.2], ["S1", ["a", "b"], 0.4]],
    totals: { "qto.area": 3, "qto.volume": expect.closeTo(0.6, 8) },
  });
});

it("refuses unavailable ids, ignored template options and incomplete schedule reads", async () => {
  await expect(takeoff({ template: "absent:schedule_template:slab_quantity_schedule" })).rejects.toThrow(/No enabled schedule template/);
  await expect(takeoff({ unexpected: true })).rejects.toThrow(/itemize/);
  await expect(takeoff({ partial: true })).rejects.toThrow(/reads.kinds/);
});
