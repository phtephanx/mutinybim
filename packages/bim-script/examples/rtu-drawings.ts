// SPDX-License-Identifier: Apache-2.0
/** Preview a second set of the live RTU-1 sheets without disturbing Showcase BA-101 through BA-105. */
import { automation, defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {
    levels: true,
    kinds: [
      "part", "part_type", "service_link", "mechanical.rtu_controls", "mechanical.control_point", "space", "room", "zone",
      "mep_system", "run_segment", "run_fitting", "load_point", "view", "sheet", "viewport",
    ],
  },
  parameters: {
    equipmentId: { type: "text", label: "Gas heat and DX rooftop unit ID", default: "rtu-1", maxLength: 80 },
    start: { type: "number", label: "First BA sheet number", default: 301, integer: true, min: 1 },
  },
  run(ctx, { equipmentId, start }) {
    if (!ctx.model.ofKind("part").some(part => part.id === equipmentId)) {
      ctx.report("Open Showcase or choose an installed unit", "Set the equipment ID to a rooftop unit with DX cooling and gas heating.");
      return;
    }
    const set = automation.drawings(ctx, { equipmentId, start });
    if (set.created) {
      ctx.note({ publicNote: "Create five coordinated Building Automation sheets for " + equipmentId + "." });
    }
    ctx.report("Building Automation drawings", set);
    ctx.report("Printed frames", set.sheets.map(({ number, viewId }) => {
      const size = documents.printedSize(ctx, viewId);
      return { number, widthMm: size.widthMm, heightMm: size.heightMm };
    }));
  },
});
