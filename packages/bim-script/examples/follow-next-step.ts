/**
 * Read the `next` step a refused edit names, on a synthetic Showcase.
 *
 * Errors and refusals from the kit and the core tools carry `next`: the one
 * kit call, argument or `bim_script_reference` lookup that fixes them, the
 * same every time. Inside a script, `scriptRefusalOf(err, { repairHint: true })`
 * gives it as `repair_hint.next`. This script probes two refusals (a level ID
 * already in use and a level that isn't there) and reports each one's next
 * step. It follows the first (`ctx.id`) only to show the fresh ID; it saves
 * no edits.
 *
 * Run it: `npm run example -- follow-next-step`, or paste it to an assistant
 * connected to the MutinyBIM tool server on the Showcase.
 */
import { defineScript, scriptRefusalOf } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  notes: { publicNote: "Report the next step two refused edits name on the synthetic Showcase. No edits are saved." },
  run(ctx) {
    const level = ctx.model.levels()[0];
    if (!level) {
      ctx.report("Next steps", { note: "Open the synthetic Showcase: it has a level to probe." });
      return;
    }
    const steps: { refused: string; kernel_code: string; next: string | null }[] = [];
    const probe = (refused: string, edit: () => void) => {
      try {
        edit();
      } catch (error) {
        const refusal = scriptRefusalOf(error, { repairHint: true });
        if (!refusal) throw error;
        steps.push({ refused, kernel_code: refusal.kernel_code, next: refusal.repair_hint?.next ?? null });
        return;
      }
      throw new Error(`${refused} was expected to be refused. No edits are returned.`);
    };
    probe("A level ID already in use", () => ctx.edit({ type: "create_level", levelId: level.id, name: "Next-step witness", elevationMm: 0 }));
    probe("A level that isn't there", () => ctx.edit({ type: "update_level", levelId: "level-not-in-showcase", name: "Next-step witness" }));
    // The first step's next is ctx.id: an ID no element has. Nothing is created with it here.
    ctx.report("Next steps", { level: level.id, steps, freshId: ctx.id("level") });
  },
});
