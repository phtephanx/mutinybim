import { defineScript } from "@permitzip/bim-script";

// Run on a model that pins an add-on with a Showcase read. Use the first level
// and adjust the declared reads if the add-on needs other records.
// To add the Showcase and see what the checks find on it (an add-on's own
// rules included), run the opt-in example "showcase-check".
export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["service_catalog"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0];
    for (const { id } of ctx.reads()) {
      if (!id.endsWith(".showcase_commands")) continue;
      if (!level) throw new Error("This example needs a level.");
      const { commands } = ctx.read<{ commands: { type: string }[] }>(id, { levelId: level.id });
      ctx.report("Proposed Showcase edits", { read: id, commands: commands.map(command => command.type) });
    }
  },
});
