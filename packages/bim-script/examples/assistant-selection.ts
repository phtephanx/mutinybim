// SPDX-License-Identifier: Apache-2.0
// Attach a saved selection_context to bim_run_script. Without a selection the list is empty.
import { defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { ids: "selection" },
  parameters: {},
  run(ctx) {
    ctx.report("Selected IDs", ctx.model.selection().map((element) => element.id));
  },
});
