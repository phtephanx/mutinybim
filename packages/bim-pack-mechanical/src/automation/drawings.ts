// SPDX-License-Identifier: Apache-2.0
import {
  asElementId, oneLineItemsExtent, type DiagramGraphDef, type DiagramLayoutRow,
} from "@permitzip/bim-kernel";
import { exhaustPathOf, traceAirflow } from "./airflow";
import { controlContext, recordId } from "./controls";
import { Drawing, type DrawingReview } from "./drawing-paper";
import { drawAir } from "./drawing-air";
import { drawEnergy, unitEnergyReport } from "./drawing-energy";
import { drawObjects } from "./drawing-objects";
import { drawModes, drawTests } from "./drawing-program";
import { RTU_DRAWING_KINDS } from "./drawing-set";
import { reviewRtu } from "./review";
import { sequenceProgramOf } from "../sequence/program";
import { unitDescription } from "../units/unit-description";
import { controlName } from "../controls/resolve";
import { unitControlsOf } from "../controls/unit-controls";

// Generated ids stay stable across a later sheet renumbering.
const sheetKey = (n: string) => "sheet-" + n.toLowerCase().replace("-", "");

const plates = {
  "mechanical.rtu_flow": { label: "Control flow diagram", draw: drawAir },
  "mechanical.rtu_modes": { label: "Sequence of operation", draw: drawModes },
  "mechanical.rtu_tests": { label: "Alarms and commissioning", draw: drawTests },
  "mechanical.rtu_objects": { label: "BACnet points and trends", draw: drawObjects },
  "mechanical.rtu_energy": { label: "State points and EnergyPlus parts", draw: (p: Drawing, r: DrawingReview) => drawEnergy(p, r.energy()) },
};

export const RTU_GRAPHS: DiagramGraphDef[] = RTU_DRAWING_KINDS.map(kind => ({
  kind, ui: {
    schematicHints: false,
    drawingSetInstructions: "Open Building Automation to change equipment assignments and review the linked set. The drawings update with the model.",
    emptyMessage: "Select a rooftop unit under Building Automation to generate controls drawings.",
  },
  build(elements, hints) {
    const id = hints.roots?.[0];
    const ctx = id && controlContext(elements,id);
    if (!ctx) return { roots: [], warnings: [], reads: [] };
    const part = ctx.unit.part;
    const { reads } = traceAirflow(elements, part, ctx.unit.def);
    for (const n of hints.sheetNumbers ?? []) {
      const sheet = elements[sheetKey(n)];
      if (sheet?.kind === "sheet") reads.add(sheet.id);
    }
    if (ctx.config) reads.add(recordId(part.id));
    if (ctx.exhaust) for (const id of exhaustPathOf(elements, ctx.exhaust.part.id).reads) reads.add(id);
    for (const d of [...ctx.controllers,...ctx.sensors]) {
      reads.add(d.part.id);
      reads.add(d.part.typeId);
      reads.add(d.linkId);
    }
    if (kind === "mechanical.rtu_energy") for (const read of unitEnergyReport(elements, part, ctx.unit.def).reads) reads.add(read);
    for (const z of ctx.zones) reads.add(z.id);
    for (const space of ctx.spaces) if (elements[space]) reads.add(space);
    if (kind === "mechanical.rtu_flow" || kind === "mechanical.rtu_objects") for (const read of unitControlsOf(elements, part.id)?.reads ?? []) if (elements[read]) reads.add(read);
    if (kind === "mechanical.rtu_modes" || kind === "mechanical.rtu_tests") {
      const program = sequenceProgramOf(elements, part.id);
      if (program) for (const read of [...program.reads, ...program.airPath]) reads.add(asElementId(read));
    }
    return { roots: [{ id: part.id, elementId: part.id, kind, labelKind: "equipment", name: part.mark || part.id,
      lines: [], levelId: part.levelId, service: "automation", children: [] }], warnings: [], reads: [...reads].sort() };
  },
}));

export const RTU_LAYOUTS: DiagramLayoutRow[] = RTU_DRAWING_KINDS.map((kind, i) => {
  const plate = plates[kind];
  return {
    kind, label: plate.label, serviceSections: false,
    check: () => null, layout: () => ({ refused: "Building Automation drawings require live equipment." }),
    layoutGraph({ elements, roots, hints }) {
      const id = roots[0]?.id;
      const report = id && reviewRtu(elements,id);
      const ctx = id ? controlContext(elements, id) : null;
      const unit = id ? unitDescription(elements, id) : null;
      if (!id || !report || !ctx || !unit) return { refused: "Select a supply unit." };
      const pages = hints.sheetNumbers?.map(n => {
        const sheet = elements[sheetKey(n)];
        return sheet?.kind === "sheet" ? sheet.deleted ? "REMOVED" : sheet.number : n;
      }) ?? [];
      const r: DrawingReview = { ...report, pages, def: ctx.unit.def, unit, values: ctx.unit.part.values, energy: () => unitEnergyReport(elements, ctx.unit.part, ctx.unit.def), program: sequenceProgramOf(elements, id), controls: unitControlsOf(elements, id), nameOf: (at) => controlName(elements, at) };
      const p = new Drawing(id);
      p.line(0,0,770,0,"heavy");
      p.text(0,12,r.mark + "    /    " + plate.label.toUpperCase(),7,"left",425,true);
      p.text(435,12,"BUILDING AUTOMATION    /    DESIGN REVIEW",4.1,"left",268,true);
      p.text(770,12,pages[i] || String(i+1),6.2,"right",60,true);
      p.line(0,24,770,24,"heavy");
      plate.draw(p,r);
      p.line(0,505,770,505,"heavy");
      p.text(0,512.5,r.issues.length ? "REVIEW   /   " + r.issues[0] : "DESIGN INTENT ONLY    /    Confirm equipment selection, controls interface and field evidence before release.",3.5,"left",435,true);
      p.text(770,512.5,pages.map((n,j) => n + " " + ["Flow","Sequence","Testing","Points","Energy"][j]).join("     /     "),3.4,"right",325,true);
      p.line(0,520,770,520,"medium");
      return { items: p.items, extent: oneLineItemsExtent(p.items),
        nodes: [{ id, name: r.mark, kind, depth: 0, center: { x: 373.45, y: 252.2 } }],
        ranges: { [id]: [0,p.items.length] } };
    },
  };
});
