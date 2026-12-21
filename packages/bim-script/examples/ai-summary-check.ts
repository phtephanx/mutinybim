// SPDX-License-Identifier: Apache-2.0
// Check an Ask AI answer against the same saved Main revision without contacting any provider.
import { defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall"] },
  parameters: {},
  run(ctx) {
    ctx.report("Check the AI summary", {
      levelNames: ctx.model.levels().map((level) => level.name).sort(),
      walls: ctx.model.ofKind("wall").length,
    });
  },
});
