/** Ask for the one missing input that blocks every option, instead of ranking options that all share it. */
import { checks, defineScript } from "@permitzip/bim-script";

// Six synthetic outdoor-unit options for one pad. Each needs the pad height to check the clearance
// above it; two also need the feeding breaker's rating. Nothing here is a real product.
const OPTIONS = [
  { id: "HP-A", score: 82, needsBreaker: false },
  { id: "HP-B", score: 77, needsBreaker: true },
  { id: "HP-C", score: 74, needsBreaker: false },
  { id: "HP-D", score: 71, needsBreaker: true },
  { id: "HP-E", score: 66, needsBreaker: false },
  { id: "HP-F", score: 60, needsBreaker: false },
];

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { pad_height_known: { type: "boolean", label: "The pad height has been entered", default: false } },
  run(ctx, { pad_height_known }) {
    const results = OPTIONS.map((o) => ({
      id: o.id,
      missing: [...(pad_height_known ? [] : ["pad height"]), ...(o.needsBreaker ? ["breaker rating"] : [])],
    }));
    const count = checks.blockingInputs(ctx, results);
    ctx.report("Ask first", count.ask);
    ctx.report("Missing inputs", count.inputs.map((i) => ({ input: i.input, blocks: i.blocks, of: count.results })));
    // Rank only when no single input holds back every option; otherwise the order means nothing yet.
    const ranked = count.top?.blocksAll ? [] : OPTIONS.filter((o) => !results.find((r) => r.id === o.id)?.missing.length).map((o) => o.id);
    ctx.report("Ranked options", ranked.length > 0 ? ranked : "Not ranked: every option is waiting on the same input.");
  },
});
