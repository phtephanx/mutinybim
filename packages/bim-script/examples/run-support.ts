// SPDX-License-Identifier: Apache-2.0
/** On a disposable Showcase, inspect E-104 or preview removing and restoring one saddle assignment. */
import { checks, defineScript, routes } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {
    step: { type: "choice", label: "Saddle assignment", default: "inspect", choices: [
      { value: "inspect", label: "Inspect" }, { value: "clear", label: "Detach" }, { value: "restore", label: "Restore" },
    ] },
  },
  run(ctx, { step }) {
    const support = "hp1-saddle";
    if (!ctx.model.find(support)) {
      if (step !== "inspect") throw new Error("Open a disposable Showcase to edit the saddle.");
      ctx.report("Support", "Open E-104 in Showcase.");
      return;
    }
    if (step !== "inspect") {
      ctx.note({ publicNote: step === "clear"
        ? "Remove the feeder saddle assignment to check the unassigned proximity warning."
        : "Assign the feeder saddle to its span to identify the intentional bearing contact." });
      routes.setSupport(ctx, support, step === "clear" ? null : "hp1-raceway-s1");
    }
    ctx.report("Saddle", { segment: routes.supportedRun(ctx, support),
      findings: checks.clashes(ctx, { ids: [support], involving: true }).map(f => [f.rule, f.elementIds]) });
  },
});
