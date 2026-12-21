// SPDX-License-Identifier: Apache-2.0
import { detailContentBounds, executeCommand, type Command, type ModelState, type Revision, type Vec2 } from "@permitzip/bim-kernel";
import { DetailBuilder } from "./showcase-details";

/**
 * S-523: the structural step symbol, a drafting note.
 *
 * A plan detail of two footing runs meeting at a corner. The step symbol is placed
 * on each run where the drafter says the footing steps, once as it comes, once
 * turned to lie along the other run without the cross line. It is a symbol only:
 * the footing outlines are plain detail lines, and nothing here models, levels
 * or checks a step.
 */

const IN = 25.4;
const pt = (xIn: number, yIn: number): Vec2 => ({ x: Math.round(xIn * IN * 1000) / 1000, y: Math.round(yIn * IN * 1000) / 1000 });

export const STEP_SYMBOL_SHEET = "sheet-s523";
export const STEP_SYMBOL_VIEW = "view-detail-step-symbol";
export const STEP_SYMBOL_PREFIX = "dtl-s523";

function plan(): DetailBuilder {
  const b = new DetailBuilder(STEP_SYMBOL_VIEW, 24, STEP_SYMBOL_PREFIX);
  b.commands.push({ type: "create_view", viewId: b.viewId, name: "Footing plan: steps", viewType: "detail", props: { scale: b.scale, discipline: "structure" } });
  // An east-west run 24 in wide from x = 0 to 360 in, and a north-south run meeting it at the east end.
  b.regionRect(0, 0, 360, 24, { hatch: "concrete", boundary: true });
  b.regionRect(336, 24, 24, 240, { hatch: "concrete", boundary: true });
  b.component("structural.step_symbol", pt(60, 6), { widthIn: 24, heightIn: 12, options: { label: "STEP" } });
  // A quarter turn extends the 12-inch symbol left from its insertion point.
  b.component("structural.step_symbol", pt(354, 100), { widthIn: 24, heightIn: 12, rotationDeg: 90, options: { label: "STEP", crossLine: false } });
  return b;
}

/** The detail and sheet S-523. */
export function appendShowcaseStepSymbol(model: ModelState): ModelState {
  const b = plan();
  let m = model;
  const go = (cmds: readonly Command[]) => {
    for (const command of cmds) {
      const res = executeCommand(m, command);
      if (!res.ok) throw new Error(`showcase-step-symbol command ${command.type} failed: ${res.error.code} — ${res.error.message}`);
      m = { ...res.model, revision: (m.revision + 1) as Revision };
    }
  };
  go(b.commands);
  const bounds = detailContentBounds(m, b.viewId);
  if (!bounds) throw new Error("showcase-step-symbol: empty bounds");
  const pad = 0.35 * IN * b.scale;
  const r = (n: number) => Math.round(n * 1000) / 1000;
  go([
    { type: "set_view_crop", viewId: b.viewId, crop: { min: { x: r(bounds.min.x - pad), y: r(bounds.min.y - pad) }, max: { x: r(bounds.max.x + pad), y: r(bounds.max.y + pad) } } },
    { type: "create_sheet", sheetId: STEP_SYMBOL_SHEET, number: "S-523", name: "STEP SYMBOL (DRAFTING NOTE)", discipline: "structure", group: "Structural", sortOrder: 367 },
    { type: "place_viewport", viewportId: "vp-s523-plan", sheetId: STEP_SYMBOL_SHEET, viewId: b.viewId, center: { x: 300, y: 250 } },
    {
      type: "create_text_note",
      itemId: "note-s523-basis",
      ownerId: STEP_SYMBOL_SHEET,
      at: { x: 450, y: 440 },
      width: 250,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "STEP SYMBOL", bold: true }] },
        { runs: [{ text: "1. THE STEP SYMBOL SHOWS WHERE THE DRAFTER INDICATES A STEP. IT IS A DRAFTING NOTE ONLY." }] },
        { runs: [{ text: "2. THE MODEL HAS NO STEPPED FOOTING; NO ELEVATION IS SET, CHECKED OR CALCULATED FROM IT." }] },
      ],
    },
  ]);
  return m;
}
