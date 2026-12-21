/**
 * Read an exact repair hint from a refused edit on a synthetic Showcase.
 * The caller sees the remedy and revision basis. This example does not retry.
 */
import { defineScript, scriptRefusalOf } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["sheet"] },
  parameters: {},
  notes: { publicNote: "Probe a level ID already in use on the synthetic Showcase and report the suggested action. No edits are saved." },
  run(ctx) {
    const level = ctx.model.levels()[0];
    const sheet = ctx.model.find("sheet-s101");
    if (!level || sheet?.kind !== "sheet") {
      ctx.report("Refusal repair hint", { note: "Open the synthetic Showcase to try a known level ID." });
      return;
    }
    try {
      ctx.edit({ type: "create_level", levelId: level.id, name: "Synthetic refusal witness", elevationMm: 0 });
    } catch (error) {
      const refusal = scriptRefusalOf(error, { repairHint: true });
      if (refusal?.repair_hint?.action !== "use_fresh_id") throw error;
      ctx.report("Refusal repair hint", { sheet: sheet.number, ...refusal });
      return;
    }
    throw new Error("The ID was expected to be in use. No edits are returned.");
  },
});
