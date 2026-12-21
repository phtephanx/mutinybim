/**
 * Typed parameters: the form a person fills in before a run.
 *
 * Each parameter has a type (quantity, number, choice, boolean, text or
 * part_type; text for words, never "string") and a label, the words the form
 * shows. A choice lists objects with a value and a label. Their values arrive
 * as run's second argument, `run(ctx, values)`; `ctx` has no `params` or
 * `parameters`. bim_check_output checks all of this before a run, with the
 * words the run would stop with, and on a model with strict provenance it
 * asks for the Storybook note (`ctx.note`) an edit needs.
 *
 * Give other values with bim_run_script's `values`, for example
 * `values: { name: "Mezzanine", elevation: 3.2, use: "floor" }`
 * (a quantity in SI: metres for a length).
 *
 * Run it: npm run example -- script-parameters
 */
import { defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {
    name: { type: "text", label: "Level name", maxLength: 40, default: "Parameter demo level" },
    elevation: { type: "quantity", kind: "length", unit: "ft", label: "Elevation", default: units.ft(42), min: units.ft(-20), max: units.ft(400) },
    use: {
      type: "choice", label: "Use", default: "roof",
      choices: [
        { value: "floor", label: "Occupied floor" },
        { value: "roof", label: "Roof (not a story)" },
      ],
    },
  },
  run(ctx, values) {
    // values.elevation is a Measure; units.in_ gives it in the unit a command takes.
    const elevationMm = Math.round(units.in_(values.elevation, "mm"));
    const story = values.use === "floor";
    ctx.label(`Add level ${values.name}`);
    ctx.note({ publicNote: `Add ${values.name} at ${units.in_(values.elevation, "ft").toFixed(1)} ft from the parameter form (${story ? "a story" : "not a story"}).` });
    ctx.edit({ type: "create_level", levelId: ctx.id("level"), name: values.name, elevationMm, buildingStory: story });
    ctx.report("Values the run received", { name: values.name, elevationMm, use: values.use });
  },
});
