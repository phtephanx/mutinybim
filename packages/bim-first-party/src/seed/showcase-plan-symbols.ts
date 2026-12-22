// SPDX-License-Identifier: Apache-2.0
import { unitSystemOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import { planNoteOptions, DECK_BARE_SYMBOL, DECK_COMPOSITE_SYMBOL, NEGATIVE_MOMENT_SYMBOL, bareDeckNote, compositeDeckNote, planLengthToken, negativeMomentNote, slabToscToken } from "@permitzip/bim-pack-structural";

/**
 * S-525: structural plan symbols (deck and reinforcement), drafting notes only.
 *
 * - SL-525 is a slab on Level 2. Its composite-deck symbol (note beside the circle on a long
 *   tapered leader) was written from the slab's own top elevation: its TOSC line is linked.
 * - The other composite-deck symbol (note above, horizontal hatch) is
 *   manual: every word typed, no slab behind it.
 * - The roof deck outline carries the bare-deck symbol (note above, horizontal hatch). It is a
 *   drawn outline, not a model element.
 * - The negative-moment note has two leaders, each ending in four symbolic top-bar marks. No girder
 *   and no reinforcement is modeled or drawn.
 *
 * No deck, rib, slab design or bar is modeled; every figure in a note is the engineer's. Synthetic,
 * in its own group, shown only on S-525.
 */
const FT = 304.8;
const IN = 25.4;
const X0 = 760_000;
const Y0 = 760_000;
const at = (x: number, y: number) => ({ x: Math.round(X0 + x * FT), y: Math.round(Y0 + y * FT) });
const rect = (x: number, y: number, w: number, d: number) => [at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)];

export const PLAN_SYMBOLS_GROUP = "group-s525-plan-symbols";
export const PLAN_SYMBOLS_SHEET = "sheet-s525";
export const PLAN_SYMBOLS_VIEW = "view-s525-plan";
export const PLAN_SYMBOLS_SCALE = 48;
export const PLAN_SYMBOL_IDS = { bare: "s525-bare", linked: "s525-composite-linked", manual: "s525-composite-manual", negative: "s525-negative" } as const;
export const PLAN_SYMBOL_SLABS = { linked: "s525-slab-c" } as const;

/** Only the linked example creates a physical slab. The manual detail is linework. */
export function showcasePlanSymbolSlab(): readonly Command[] {
  const outline = rect(0, 0, 28, 18);
  const elementId = PLAN_SYMBOL_SLABS.linked;
  return [
    { type: "create_group", groupId: PLAN_SYMBOLS_GROUP, name: "S-525 Plan symbols", description: "Deck and reinforcement plan symbols, shown only on S-525.", defaultVisibility: "hide" },
    { type: "create_element", elementId, kind: "slab", levelId: "L2", placement: { kind: "area", outline }, size: { thicknessMm: Math.round(6 * IN) }, values: { mark: "SL-525", "material.id": "architecture.concrete_slab" } },
    { type: "set_element_placement", elementId, placement: { kind: "area", levelId: "L2", outline, offsetMm: 0, vertical: "top" } },
    { type: "assign_elements_to_group", ids: [elementId], groupId: PLAN_SYMBOLS_GROUP },
  ];
}

const symbol = (itemId: string, symbolId: string, x: number, y: number, { note, ...options }: Record<string, string | number | boolean>): Command =>
  ({ type: "add_drawing_item", itemId, ownerId: PLAN_SYMBOLS_VIEW, shape: "component", points: [at(x, y)], component: { symbolId, options: { viewScale: PLAN_SYMBOLS_SCALE, ...planNoteOptions(String(note ?? "")), ...options } } });

/** Read the actual seeded slab, so the note records the same top that the model shows. */
export function showcasePlanSymbols(model: ModelState): readonly Command[] {
  const noteUnits = unitSystemOf(model);
  const tosc = slabToscToken(model.elements, PLAN_SYMBOL_SLABS.linked);
  if (tosc === null) throw new Error("The S-525 slab needs a level and a flat top.");
  const linkedNote = compositeDeckNote({ tosc, topping: planLengthToken(3 * IN), wwr: "6x6 W2.9xW2.9 WWF", profile: "3VL", gauge: "20", reference: "S0.01", instructions: "(TYP, UNO)", total: planLengthToken(6 * IN) });
  const manualNote = compositeDeckNote({ tosc: planLengthToken(114 * FT), topping: planLengthToken(3 * IN), wwr: "6x6 W2.1xW2.1 WWF", profile: "3VLI", gauge: "20", reference: "S5.02" });
  const bareNote = bareDeckNote({ profile: "1.5WR", gauge: "22", deckType: 'TYPE "B"', reference: "S0.02" });
  const negativeNote = negativeMomentNote({ barSize: "#3", barLength: planLengthToken(8 * FT), spacing: planLengthToken(12 * IN), cover: planLengthToken(IN), location: "OVER EVERY GIRDER EXCEPT WHERE LONGER BARS ARE INDICATED" });
  return [
    { type: "create_view", viewId: PLAN_SYMBOLS_VIEW, name: "Structural plan symbols", viewType: "floor_plan", crop: { min: at(-4, -26), max: at(68, 42) }, props: { level: "Level 2", scale: PLAN_SYMBOLS_SCALE, discipline: "structure", detailLevel: "fine", groupDisplay: { [PLAN_SYMBOLS_GROUP]: "show" } } },
    // The roof deck outline (a drawn outline) with its bare-deck symbol.
    { type: "add_drawing_item", itemId: "s525-roof-outline", ownerId: PLAN_SYMBOLS_VIEW, shape: "polyline", points: rect(0, 24, 28, 14), closed: true, lineStyle: { weight: "medium", pattern: "dashed" } },
    { type: "add_drawing_item", itemId: "s525-manual-outline", ownerId: PLAN_SYMBOLS_VIEW, shape: "polyline", points: rect(36, 0, 28, 18), closed: true, lineStyle: { weight: "medium", pattern: "dashed" } },
    symbol(PLAN_SYMBOL_IDS.bare, DECK_BARE_SYMBOL, 8, 29, { note: bareNote, notePos: "above", leaderGap: 8, hatch: "horizontal" }),
    symbol(PLAN_SYMBOL_IDS.linked, DECK_COMPOSITE_SYMBOL, 5, 6, { note: linkedNote, noteUnits, notePos: "right", leaderGap: 30, hatch: "vertical", linkedSlab: PLAN_SYMBOL_SLABS.linked }),
    symbol(PLAN_SYMBOL_IDS.manual, DECK_COMPOSITE_SYMBOL, 44, 3, { note: manualNote, noteUnits, notePos: "above", leaderGap: 6, hatch: "horizontal" }),
    // Each leader ends at a symbolic group of four top-bar marks.
    symbol(PLAN_SYMBOL_IDS.negative, NEGATIVE_MOMENT_SYMBOL, 38.5, -13.5, { note: negativeNote, noteUnits, noteWidth: 70, leader1X: -25, leader1Y: -16, leader2X: 25, leader2Y: -16 }),
    { type: "create_sheet", sheetId: PLAN_SYMBOLS_SHEET, number: "S-525", name: "DECK AND REINFORCEMENT PLAN SYMBOLS", discipline: "structure", group: "Structural", sortOrder: 369 },
    { type: "place_viewport", viewportId: "vp-s525-plan", sheetId: PLAN_SYMBOLS_SHEET, viewId: PLAN_SYMBOLS_VIEW, center: { x: 330, y: 300 } },
    {
      type: "create_text_note",
      itemId: "note-s525-basis",
      ownerId: PLAN_SYMBOLS_SHEET,
      at: { x: 585, y: 120 },
      width: 186,
      textSize: 2.6,
      paragraphs: [
        { runs: [{ text: "PLAN SYMBOLS", bold: true }] },
        { runs: [{ text: "1. TOP LEFT. BARE ROOF DECK. THE HATCH SHOWS THE DIRECTION SELECTED BY THE DRAFTER." }] },
        { runs: [{ text: "2. CENTRE LEFT. ONLY THE TOP OF STRUCTURAL CONCRETE (TOSC) ELEVATION COMES FROM SLAB SL-525. CHECK AND REFRESH IT IF THE SLAB MOVES." }] },
        { runs: [{ text: "3. CENTRE RIGHT. THE DASHED OUTLINE IS A SEPARATE MANUAL EXAMPLE WITH NO MODEL LINK." }] },
        { runs: [{ text: "4. BELOW. THE FOUR MARKS AT EACH LEADER ARE SYMBOLIC. READ BAR SPACING AND LENGTH FROM THE NOTE. DO NOT COUNT THE MARKS." }] },
        { runs: [{ text: "ILLUSTRATIVE FIGURES AND SHEET REFERENCES ONLY. NO DESIGN CHECKS. NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
