// SPDX-License-Identifier: Apache-2.0
/**
 * Design a pad footing, its bottom bars, a base plate and four anchor rods
 * for one steel column together, write the design to the model, then see it
 * go stale after a hand edit and recheck it.
 *
 * Synthetic data only. A W10X33 column with its catalogue dimensions typed
 * in (d 9.73, bf 7.96, tf 0.435, tw 0.29 in.), engineer-supplied reactions
 * (120 kip service, 168 kip strength, with 4 kip of shear in both), a
 * 3,000 psf gross allowable bearing pressure, μ 0.35 for sliding, 120 pcf soil,
 * the footing 4 ft below grade, no groundwater, 100 psf dead and 250 psf live
 * surcharge (the live surcharge adds to bearing and is never counted against
 * sliding or uplift), f'c 4,000 psi, Grade 60 bars, an A36 plate, F1554
 * Grade 36 rods of 3/4 in. with 12 in. embedment (the engineer's input) and a
 * 1-1/2 in. grout bed. Shear goes by friction under the plate, so the rods
 * are not counted for shear.
 *
 * 1. Auto-design (`structural.padFootingAssembly`, mode "auto"): the plan is
 *    grown for bearing, the thickness for shear and rod embedment, the bars
 *    picked from #5 to #9, the plate grown to fit the rods, its thickness
 *    set by Design Guide 1. Moment and shear sections are at the column face
 *    with λs applied (Tekla Structural Designer 2026 US; `code` switches to
 *    the ACI 318-19 13.2.7 plate-midway section). The status stays UNVERIFIED.
 *    Check the weld and foundation under the erection load separately.
 * 2. Apply (`structural.applyPadFootingAssembly`): a footing under the column
 *    and a base plate assembly with the rods, linked to both; the run's
 *    status, fingerprint and a geometry digest are stored on the footing, and
 *    the full calc record (`struct.pad_calc_record`: input, every check,
 *    links, time) beside it. An existing footing is resized in place, never
 *    deleted and recreated. The editor's Structural > Design pad footing...
 *    dialog makes the same edit.
 * 3. A hand edit: the footing thickness is cut to 12 in. The stored design is
 *    now stale (`structural.padFootingAssemblyStale`).
 * 4. Recheck (`structural.padFootingAssemblyFromModel`, mode "check"): the
 *    same calc on the geometry as it now stands. It fails on its own checks;
 *    the earlier status is not inherited.
 *
 * Run: npm run example -- pad-footing-assembly
 */
import { building, defineScript, structural, units, type PadFootingAssemblyInputSpec } from "@permitzip/bim-script";

const ft = units.ft;
// Far outside the Showcase campus and the other structural examples.
const at = { x: ft(1300), y: ft(900) };

const engineerInput: PadFootingAssemblyInputSpec = {
  units: "imperial",
  mode: "auto",
  design_id: "C7-PAD",
  revision: "A",
  reactions: [
    { id: "D+L", label: "Service: dead plus live", level: "service", compression: 120, vx: 4 },
    { id: "1.2D+1.6L", label: "Strength: 1.2D + 1.6L", level: "strength", compression: 168, vx: 4 },
  ],
  soil: { allowable_bearing: 3000, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 120, embedment_depth: 4, groundwater: "none", dead_surcharge: 100, live_surcharge: 250 },
  materials: { fc: 4000, fy: 60000, plate_grade: "A36", rod_grade: "F1554-36" },
  column: { section: "W10X33", d: 9.73, bf: 7.96, tf: 0.435, tw: 0.29 },
  plate: { grout_thickness: 1.5 },
  anchors: { diameter: 0.75, embedment: 12, hole_diameter: 1.3125, shear_transfer: "friction" },
};

export default defineScript({
  kind: "layout",
  reads: { levels: true, calc: ["struct.pad_footing_assembly"] },
  notes: { publicNote: "Design column C7's pad footing, base plate and anchor rods from engineer-supplied reactions, apply the design, then recheck it after a hand edit." },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const l1 = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const column = building.column(ctx, { id: "pad-c7", level: l1, at, section: "W10X33", height: ft(12), mark: "C7" });

    // 1. Auto-design.
    const designed = structural.padFootingAssembly(ctx, engineerInput);
    const d = designed.detail;
    ctx.report("1. Auto-design", {
      status: d.status,
      design: d.design,
      governing: d.governing,
      designLog: d.designLog,
      notYetConfirmed: d.unverified.map((u) => u.reference),
      checks: d.checks.map((c) => `${c.status === "pass" ? "ok  " : "FAIL"} ${c.label}: ${c.demand} / ${c.capacity} ${c.unit} = ${c.utilisation}`),
      fingerprint: d.fingerprint,
    });

    // 2. Write it to the model.
    const applied = structural.applyPadFootingAssembly(ctx, { column, result: designed, mark: "F7", savedAt: "2026-12-21T00:00:00.000Z" });
    ctx.report("2. Applied", applied);

    // 3. A hand edit: a thinner footing.
    ctx.edit({ type: "set_element_values", elementIds: [applied.footing], values: { "struct.footing_thickness_mm": 304.8 } });
    const stale = structural.padFootingAssemblyStale(ctx, { footing: applied.footing, column });
    ctx.report("3. After a hand edit", { stale: stale.stale, reasons: stale.reasons, storedStatus: stale.stored.status });

    // 4. Recheck the geometry as it stands: the same calc, in check mode.
    const fromModel = structural.padFootingAssemblyFromModel(ctx, { column, footing: applied.footing, anchorAssembly: applied.anchorAssembly, base: engineerInput, mode: "check" });
    const rechecked = structural.padFootingAssembly(ctx, fromModel.input);
    ctx.report("4. Recheck", {
      readFromModel: fromModel.read,
      notes: fromModel.notes,
      status: rechecked.status,
      failures: rechecked.detail.failures,
    });
    ctx.label(`C7 pad: designed ${d.status}, rechecked after the edit ${rechecked.status}`);
  },
});
