// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { DWV_RULES_GROUP } from "./showcase-dwv-fitting-rules";

const pt = (x: number, y: number) => ({ x, y });
const IN = 25.4;
// The same far-off corner as the P-001 fitting rules, inside that view's crop, clear of its other runs.
const X0 = 285_000;
const Y0 = 250_000;

export const INDIRECT_OPEN_SYSTEM = "sys-p001-indirect-open";
export const INDIRECT_OPEN_RUN = "p001-iw-open";

/**
 * P-001: an indirect waste line that stops 600 mm above the floor on purpose.
 * Its lower end is marked open as designed (`plumbing.markOpenEnd`, the same
 * `set_element_values` a script sends) with its reason, so `open-run-end`
 * lists only the upper end, which has no appliance modeled and is still open
 * by accident. Synthetic, on its own system, in the P-001 group.
 */
export function showcaseIndirectOpenEndRuns(): readonly Command[] {
  return [
    {
      type: "route_run", levelId: "L1", domain: "pipe", idPrefix: INDIRECT_OPEN_RUN,
      system: { id: INDIRECT_OPEN_SYSTEM, kind: "indirect_waste" as const, name: "Indirect waste demo" },
      size: { shape: "pipe" as const, nominalMm: 1.5 * IN, material: "pvc" as const }, elevationMm: 1200,
      points: [pt(X0 + 300, Y0 - 1300), { ...pt(X0 + 300, Y0 - 1300), elevationMm: 600 }],
    },
    { type: "set_element_values", elementIds: [`${INDIRECT_OPEN_RUN}-s1`], values: { "kernel.open_end_end": "open_as_designed", "kernel.open_end_end_reason": "Air gap over the receptor" } },
    { type: "assign_elements_to_group", ids: [`${INDIRECT_OPEN_RUN}-s1`], groupId: DWV_RULES_GROUP },
  ];
}

/** The note beside the view. Run after the fitting-rules sheet, which creates the group and the sheet's view. */
export function showcaseIndirectOpenEndSheet(): readonly Command[] {
  return [
    {
      type: "create_text_note", itemId: "note-p001-indirect-open", ownerId: "sheet-p001", at: { x: 626, y: 171 }, width: 152,
      paragraphs: [
        { runs: [{ text: "OPEN ON PURPOSE", bold: true }] },
        { runs: [{ text: "The lower end of the 1-1/2-inch indirect waste drop stops 600 mm above the floor. The upper end still needs an appliance connection." }] },
        { runs: [{ text: "Verify the receptor location and air gap separately with plumbing.reviewIndirectWaste. See the indirect-waste-open-end example." }] },
      ],
    },
  ];
}
