// SPDX-License-Identifier: Apache-2.0
import {
  elementsOfKind, isLiveElement, VIEW_NAME_MAX_CHARS,
  type Command, type ModelState, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import type { PackReadDef, PackRefusal } from "@permitzip/bim-kernel/packs";
import { z } from "zod";
import { controlContext, missingRtuReads } from "./controls";

export const RTU_DRAWING_KINDS = [
  "mechanical.rtu_flow", "mechanical.rtu_modes", "mechanical.rtu_tests", "mechanical.rtu_objects",
  "mechanical.rtu_energy",
] as const;

const titles = {
  "mechanical.rtu_flow": "CONTROL FLOW DIAGRAM",
  "mechanical.rtu_modes": "SEQUENCE OF OPERATION",
  "mechanical.rtu_tests": "ALARMS & COMMISSIONING",
  "mechanical.rtu_objects": "BACNET POINTS & TRENDS",
  "mechanical.rtu_energy": "STATE POINTS & ENERGYPLUS PARTS",
} as const;
const discipline = "mechanical.automation";
const group = "Building Automation";
const center = { x: 407, y: 305 };
type DrawingStep = Extract<Command, { type: "create_view" | "create_sheet" | "place_viewport" }>;

/** A unit whose type lists a DX cooling coil. The sheets draw whatever heat, reheat and relief it lists. */
export function supportsRtuDrawings(def: PartTypeDefinition): boolean {
  const sections = def.sections ?? [];
  return sections.some(section => section.role === "cooling_coil" && section.params?.medium === "dx");
}

function drawingSheets(mark: string, start: number) {
  return RTU_DRAWING_KINDS.map((kind, index) => {
    const n = String(start + index).padStart(3, "0");
    const number = "BA-" + n;
    const name = mark + " " + titles[kind];
    return {
      number, name, kind, sheetId: "sheet-ba" + n, viewId: "view-ba" + n, viewportId: "vp-ba" + n,
      // View names are unique across a model, even when a unit has multiple sets.
      viewName: number + " " + name,
    };
  });
}

/** The editor, scripts and Showcase use the same native live views. Each plate includes its own title. */
export function rtuDrawingCommands(equipmentId: string, mark: string, start = 101): DrawingStep[] {
  const sheets = drawingSheets(mark, start);
  const sheetNumbers = sheets.map(sheet => sheet.number);
  return sheets.flatMap(({ number, name, kind, viewName, sheetId, viewId, viewportId }, index): DrawingStep[] => [
    {
      type: "create_view", viewId, name: viewName, viewType: "detail",
      props: { discipline, diagram: { kind, hints: {
        roots: [equipmentId], sheetIndex: index + 1, sheetCount: sheets.length, sheetNumbers,
      } } },
    },
    { type: "create_sheet", sheetId, number, name, discipline, group, sortOrder: 405 + index },
    { type: "place_viewport", viewportId, viewId, sheetId, center, title: "none" },
  ]);
}

const request = z.object({
  equipmentId: z.string().trim().min(1).max(80),
  start: z.number().int().positive().max(Number.MAX_SAFE_INTEGER - RTU_DRAWING_KINDS.length + 1).default(101),
}).strict();

interface DrawingPlan {
  commands: DrawingStep[];
  sheets: { number: string; name: string; sheetId: string; viewId: string }[];
}

/** Check the complete set before proposing any command. Never fill in or overwrite a partial set. */
export function planRtuDrawings(elements: ModelState["elements"], equipmentId: string, start = 101): DrawingPlan | PackRefusal {
  return plan(elements, { equipmentId, start });
}

function plan(elements: ModelState["elements"], spec: unknown): DrawingPlan | PackRefusal {
  const input = request.safeParse(spec);
  if (!input.success) return { refused: "Choose a unit ID up to 80 characters and a positive whole starting number." };
  const { equipmentId, start } = input.data;
  const context = controlContext(elements, equipmentId);
  if (!context) return { refused: "Select a live unit with a supply outlet." };
  if (!supportsRtuDrawings(context.unit.def)) {
    return { refused: "Select a rooftop unit whose type lists a DX cooling coil." };
  }
  const unit = context.unit.part;
  const mark = unit.mark?.trim() || unit.id;
  const sheets = drawingSheets(mark, start);
  if (sheets.some(page => page.viewName.length > VIEW_NAME_MAX_CHARS)) {
    return { refused: "Use a shorter equipment mark so the drawing names fit." };
  }
  const byNumber = new Map(elementsOfKind(elements, "sheet").filter(isLiveElement).map(s => [s.number.trim().toLowerCase(), s]));
  const byName = new Map(elementsOfKind(elements, "view").filter(isLiveElement).map(v => [v.name.trim().toLowerCase(), v]));
  let existing = 0;
  for (const [index, page] of sheets.entries()) {
    const { number, sheetId, viewId, viewName, viewportId } = page;
    const sheet = byNumber.get(number.toLowerCase());
    const view = byName.get(viewName.toLowerCase());
    const vp = elements[viewportId];
    if (!sheet && !view && !vp && !elements[sheetId] && !elements[viewId]) continue;
    const diagram = view?.props?.diagram;
    const hints = diagram?.hints;
    if (sheet?.id !== sheetId || sheet.title !== page.name || sheet.props?.discipline !== discipline ||
        view?.id !== viewId || view.viewType !== "detail" || view.props?.discipline !== discipline ||
        diagram?.kind !== page.kind || hints?.roots?.length !== 1 || hints.roots[0] !== unit.id ||
        hints.sheetIndex !== index + 1 || hints.sheetCount !== sheets.length ||
        hints.sheetNumbers?.length !== sheets.length || !sheets.every((other, i) => hints.sheetNumbers?.[i] === other.number) ||
        vp?.kind !== "viewport" || !isLiveElement(vp) || vp.sheetId !== sheetId || vp.viewId !== viewId) {
      return { refused: number + " conflicts with an existing sheet, view or viewport. Choose five unused consecutive BA numbers." };
    }
    existing++;
  }
  if (existing && existing !== sheets.length) {
    return { refused: "Only part of this drawing set exists. Choose five unused consecutive BA numbers." };
  }
  return {
    commands: existing ? [] : rtuDrawingCommands(unit.id, mark, start),
    sheets: sheets.map(({ number, name, sheetId, viewId }) => ({ number, name, sheetId, viewId })),
  };
}

export const RTU_DRAWINGS: PackReadDef = {
  id: "mechanical.rtu_drawings", label: "Plan Building Automation sheets for one rooftop unit",
  run(model, input, scope) {
    // Missing document kinds could hide a collision. Missing HVAC inputs would give a different preview.
    const missing = missingRtuReads(scope, "drawings");
    if (missing.length) return { refused: "Add " + missing.join(", ") + " to reads.kinds before planning the drawings." };
    return plan(model.elements, input);
  },
};
