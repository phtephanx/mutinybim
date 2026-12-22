// SPDX-License-Identifier: Apache-2.0
/**
 * Concrete foundations and columns of a precast parking garage, checked to
 * ACI 318-19 with three Structural calcs (#1225), report only (no edits):
 *
 * - struct.spread_footing: F9 (9 x 9 x 2 ft, 9 #7 each way) and F16
 *   (16 x 16 x 3 ft, 16 #8 each way) under 34 x 34 in. precast columns;
 * - struct.wall_footing: WF4 (6 ft x 24 in., #6 at 10 in.) under a 10 in.
 *   precast wall panel;
 * - struct.rc_column: the 34 x 34 in. precast column, 12 #9, f'c 6000 psi.
 *
 * Loads are service dead and live; each calc factors them (the larger of
 * 1.4D and 1.2D + 1.6L) and reports every check with its clause. The
 * allowable bearing pressure is the geotechnical report's number: 4,000 psf
 * here is an assumption for the example. A licensed engineer reviews any
 * result before it is used.
 *
 * Set showcase to true on the Showcase model to check pad footing F2B with
 * the dead and live load its gravity load path carries, read from the
 * Footing and Pile Cap Schedule (the same check S-101 prints live).
 *
 * Run it: `npm run example -- concrete-foundation-design`.
 */
import { defineScript, documents, units } from "@permitzip/bim-script";

const ALLOWABLE_PSF = 4000;
const COLUMN = { column_x_in: 34, column_y_in: 34 };

export default defineScript({
  kind: "layout",
  // S-101 filters out the separate precast study by its model group.
  reads: { levels: true, kinds: ["view", "organization", "component", "column", "beam", "slab", "part", "part_type", "element_type"] },
  parameters: { showcase: { type: "boolean", label: "Check Showcase footing F2B from its load path", default: false } },
  run(ctx, { showcase }) {
    // One calc run, summed up: pass or fail, what governs, and the numbers a reviewer looks at first.
    const check = (calc: string, inputs: Record<string, unknown>, keys: readonly string[]) => {
      const r = ctx.calc({ calc, inputs });
      if (!r.ok) throw new Error(r.reason);
      const v = (key: string) => r.run.values.find((x) => x.key === key);
      const errors = r.run.issues.filter((i) => i.severity === "error").map((i) => i.message);
      return {
        mark: String(inputs.mark),
        passes: v("passes")?.value === true,
        governing: v("governing")?.value ?? "Axial load and bending",
        largestDemandOverCapacity: v("max_utilisation")?.value ?? v("utilisation")?.value,
        values: Object.fromEntries(keys.map((k) => [k, `${v(k)?.value} ${v(k)?.unit === "1" ? "" : (v(k)?.unit ?? "")}`.trim()])),
        errors,
        // A passing ratio still needs the engineer's review and the limits of the method.
        notices: r.run.issues.filter((i) => i.severity !== "error").map((i) => i.message),
      };
    };

    if (showcase) {
      // Use the same view and subject as S-101. Titles can change and a pile cap can share a mark.
      const pad = ctx.model.find("ftg-2b");
      if (pad?.kind !== "component" || pad.classId !== "struct.footing_pad") throw new Error("This check requires the Showcase F2B pad footing.");
      // Numeric schedule cells use canonical SI regardless of display units.
      const rows = documents.scheduleRows(ctx, "view-sched-footings");
      // Leave absent reactions unmeasured, including the three S-505 samples.
      const missing = rows.rows.filter((row) => row.cells.gravity_total == null);
      const f2b = rows.rows.find((row) => row.element === pad.id && !row.elements && row.cells.mark === "F2B");
      if (!f2b) throw new Error(`Show F2B as an individual pad footing in ${rows.name}.`);
      const n = (id: string) => {
        const value = f2b.cells[id];
        if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`F2B needs a numeric ${id} in ${rows.name}.`);
        return value;
      };
      const kip = (id: string) => units.in_(units.of("force", n(id), "N"), "kip");
      const result = check(
        "struct.spread_footing",
        {
          mark: "F2B", width_x_ft: units.in_(units.m(n("width")), "ft"), width_y_ft: units.in_(units.m(n("depth")), "ft"), thickness_in: units.in_(units.m(n("thickness")), "in"),
          column_x_in: 10, column_y_in: 10, column_type: "steel_base_plate", base_plate_x_in: 14, base_plate_y_in: 14,
          dead_kip: kip("gravity_dead") + kip("gravity_equipment"), live_kip: kip("gravity_live"),
          allowable_bearing_psf: 2500, bars_x: { size: "#6", count: 7 },
        },
        ["bearing_pressure", "pu", "phi_vc_two_way", "as_min_x", "as_provided_x"],
      );
      ctx.report("Showcase F2B spread footing (ACI 318-19)", {
        // The load path's dead load leaves out the deck and superimposed dead: a pass here is preliminary, never a verified design.
        status: "PRELIMINARY: not a verified design. The gravity load path's dead load leaves out deck self-weight and superimposed dead.",
        ...result,
        footingsWithoutReactions: missing.map((row) => row.cells.mark),
      });
      return;
    }

    const footings = [
      check("struct.spread_footing", { mark: "F9", width_x_ft: 9, width_y_ft: 9, thickness_in: 24, ...COLUMN, dead_kip: 180, live_kip: 70, allowable_bearing_psf: ALLOWABLE_PSF, bars_x: { size: "#7", count: 9 } }, ["bearing_pressure", "pu", "vu_two_way", "phi_vc_two_way", "mu_y", "phi_mn_y"]),
      check("struct.spread_footing", { mark: "F16", width_x_ft: 16, width_y_ft: 16, thickness_in: 36, ...COLUMN, dead_kip: 600, live_kip: 250, allowable_bearing_psf: ALLOWABLE_PSF, bars_x: { size: "#8", count: 16 } }, ["bearing_pressure", "pu", "vu_two_way", "phi_vc_two_way", "vu_one_way_y", "phi_vc_one_way_y", "as_min_y", "as_provided_y"]),
    ];
    const wall = check("struct.wall_footing", { mark: "WF4", width_ft: 6, thickness_in: 24, wall_thickness_in: 10, dead_klf: 10, live_klf: 4, allowable_bearing_psf: 3000, transverse_bars: { size: "#6", spacing_in: 10 }, longitudinal_bars: { size: "#6", count: 8 } }, ["bearing_pressure", "vu", "phi_vc", "mu", "phi_mn", "as_min", "as_provided"]);
    const column = check("struct.rc_column", { mark: "C-34", b_in: 34, h_in: 34, fc_psi: 6000, bar_size: "#9", bars_per_b_face: 4, bars_per_h_face: 4, tie_size: "#4", tie_spacing_in: 16, pu_kip: 1400, mu_kip_ft: 250, unsupported_length_ft: 10.5 }, ["phi_pn_max", "phi_pn", "phi_mn", "rho_g", "klu_r"]);
    ctx.report("Precast garage foundations and columns (ACI 318-19)", {
      basis: `f'c 4,000 psi foundations, 6,000 psi precast column, Grade 60 bars; allowable soil pressure ${ALLOWABLE_PSF.toLocaleString("en-US")} psf (assumed: use the geotechnical report's value)`,
      footings,
      wall,
      column,
      allPass: [...footings, wall, column].every((c) => c.passes),
    });
  },
});
