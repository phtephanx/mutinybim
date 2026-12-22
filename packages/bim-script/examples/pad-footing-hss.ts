// SPDX-License-Identifier: Apache-2.0
/**
 * Design a pad footing, base plate and four anchor rods under a rectangular
 * HSS column, the same workflow as a W column (pad-footing-assembly), and
 * apply it to the model.
 *
 * Only the plate and weld change with the shape: Design Guide 1 takes both
 * plate cantilevers at 0.95 times the tube's depth and width and drops the
 * λn' yield line; the design wall is 0.93 × the nominal wall (AISC 360-22
 * B4.2, an ERW tube; give column.t for an A1085 tube); the fillet is counted
 * on the tube's flat faces. Round HSS and pipe are refused as UNSUPPORTED.
 *
 * building.column takes W and precast sections only, so the column is drawn
 * 8 in. square and the HSS designation is written to its struct.section,
 * which the pad calc reads.
 *
 * Synthetic data only.
 */
import { building, defineScript, structural, units, type PadFootingAssemblyInputSpec } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other structural examples.
const at = { x: ft(1340), y: ft(900) };

const engineerInput: PadFootingAssemblyInputSpec = {
  units: "imperial",
  mode: "auto",
  design_id: "C8-PAD",
  revision: "A",
  reactions: [
    { id: "D+L", label: "Service: dead plus live", level: "service", compression: 120, vx: 4 },
    { id: "1.2D+1.6L", label: "Strength: 1.2D + 1.6L", level: "strength", compression: 168, vx: 4 },
  ],
  soil: { allowable_bearing: 3000, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 120, embedment_depth: 4, groundwater: "none" },
  materials: { fc: 4000, fy: 60000, plate_grade: "A36", rod_grade: "F1554-36" },
  plate: { grout_thickness: 1.5 },
  anchors: { diameter: 0.75, embedment: 12, hole_diameter: 1.3125, shear_transfer: "friction" },
};

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["column"], calc: ["struct.pad_footing_assembly"] },
  notes: { publicNote: "Design column C8's pad footing, base plate and anchor rods under an HSS8X8X1/2 column from engineer-supplied reactions, and apply the design." },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const l1 = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const column = building.column(ctx, { id: "pad-c8", level: l1, at, width: inch(8), depth: inch(8), height: ft(12), mark: "C8" });
    ctx.edit({ type: "set_element_values", elementIds: [column], values: { "struct.section": "HSS8X8X1/2" } });

    // The section comes from the column; everything else is the engineer's.
    const fromModel = structural.padFootingAssemblyFromModel(ctx, { column, base: engineerInput, mode: "auto" });
    const designed = structural.padFootingAssembly(ctx, fromModel.input);
    const d = designed.detail;
    const plate = d.checks.find((c) => c.key === "plate_thickness");
    ctx.report("1. Auto-design under HSS8X8X1/2", {
      read: fromModel.read,
      status: d.status,
      design: d.design,
      governing: d.governing,
      plateThickness: plate?.words,
      notes: d.notes,
    });

    const applied = structural.applyPadFootingAssembly(ctx, { column, result: designed, mark: "F8", savedAt: "2026-12-22T00:00:00.000Z" });
    ctx.report("2. Applied", applied);
    ctx.label(`C8 HSS pad: ${d.status}`);
  },
});
