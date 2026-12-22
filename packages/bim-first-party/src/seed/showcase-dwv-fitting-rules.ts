// SPDX-License-Identifier: Apache-2.0
import { compareDrainFall } from "@permitzip/bim-calc";
import type { Command, ModelState } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const IN = 25.4;
// Far outside the campus, clear of the G-439 proof crop and the short takeoff beside it on P-001.
const X0 = 285_000;
const Y0 = 250_000;
const pvc = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pvc" as const });
const castIron = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "cast_iron" as const });

export const DWV_RULES_SYSTEM = "sys-p001-dwv-rules";
export const DWV_RULES_TRUNK = "p001-dwv-trunk";
export const DWV_RULES_WYE = "p001-dwv-wye";
export const DWV_RULES_SHORT_STUB = "p001-dwv-short-stub";
export const DWV_RULES_BRANCH = "p001-dwv-branch";
export const DWV_RULES_RESIZE = "p001-dwv-resize";
export const DWV_MATERIAL_SYSTEM = "sys-p001-dwv-material";
export const DWV_MATERIAL_RUN = "p001-dwv-mat";
export const DWV_MATERIAL_CHANGE = "p001-dwv-mat-ci";
export const DWV_MATERIAL_COUPLING = "dwv.transition_coupling";
export const DWV_RULES_VIEW = "view-p001-dwv-rules";
export const DWV_RULES_VIEWPORT = "vp-p001-dwv-rules";
export const DWV_RULES_GROUP = "group-p001-dwv-rules";

/**
 * P-001: three sanitary details that rest on real fitting rules, made with the
 * same commands a script sends (`routes.branch`, `routes.along`, `routes.resize`):
 * a 45° wye into a sloped 3" drain, a 1-1/2" stub that turns down 3 1/2"
 * from its start, and the drain resized to 6" with `slideHosted`, which slides
 * the branch fitting beside the elbow the least it needs. Synthetic, on its
 * own system, far outside the campus and hidden in every other view.
 *
 * A fourth detail changes material: a 2" PVC drain whose middle stretch is cast
 * iron, joined at each end by a named transition coupling (`routes.resize` with
 * `transition`). The router never picks a material-change fitting by default.
 */
export function showcaseDwvFittingRuleRuns(): readonly Command[] {
  const system = { id: DWV_RULES_SYSTEM, kind: "sanitary" as const, name: "Fitting rules demo" };
  const base = { levelId: "L1", domain: "pipe" as const, system };
  return [
    { type: "route_run", ...base, idPrefix: DWV_RULES_TRUNK, size: pvc(3), elevationMm: 1000, slopeInPerFt: 0.25, points: [pt(X0, Y0), pt(X0 + 3000, Y0), pt(X0 + 3000, Y0 + 1700)] },
    { type: "route_run", ...base, idPrefix: DWV_RULES_WYE, size: pvc(2), from: { kind: "run_branch", segmentId: `${DWV_RULES_TRUNK}-s1`, angleDeg: 45 }, points: [pt(X0 + 1200, Y0), pt(X0 + 200, Y0 - 1000)] },
    { type: "route_run", ...base, idPrefix: DWV_RULES_SHORT_STUB, size: pvc(1.5), elevationMm: 600, points: [pt(X0 + 1800, Y0 - 1200), pt(X0 + 1890, Y0 - 1200), { ...pt(X0 + 1890, Y0 - 1200), elevationMm: 100 }] },
    { type: "route_run", ...base, idPrefix: "p001-dwv-foot", size: pvc(1.5), from: { kind: "run_end", elementId: `${DWV_RULES_SHORT_STUB}-s2`, port: "end" }, turnAtStart: true, slopeInPerFt: 0.25, flow: "with_points", points: [pt(X0 + 2850, Y0 - 1200)] },
    { type: "route_run", ...base, idPrefix: DWV_RULES_BRANCH, size: pvc(2), from: { kind: "run_branch", segmentId: `${DWV_RULES_TRUNK}-s1` }, points: [pt(X0 + 2550, Y0), pt(X0 + 2550, Y0 + 1500), pt(X0 + 1000, Y0 + 1500)] },
    { type: "resize_stretch", idPrefix: DWV_RULES_RESIZE, segmentIds: [`${DWV_RULES_TRUNK}-s1`, `${DWV_RULES_TRUNK}-s2`], size: pvc(6), slideHosted: true },
    // 4. A cast iron stretch inside a PVC drain, each end joined by a named transition coupling.
    { type: "route_run", levelId: "L1", domain: "pipe", system: { id: DWV_MATERIAL_SYSTEM, kind: "sanitary" as const, name: "Material change demo" }, idPrefix: DWV_MATERIAL_RUN, size: pvc(2), elevationMm: 1000, points: [pt(X0 + 300, Y0 + 700), pt(X0 + 2300, Y0 + 700)] },
    { type: "resize_stretch", idPrefix: DWV_MATERIAL_CHANGE, segmentIds: [`${DWV_MATERIAL_RUN}-s1`], fromMm: 600, toMm: 1400, size: castIron(2), transition: { family: DWV_MATERIAL_COUPLING } },
  ];
}

/** The note, the view and its viewport on P-001, with every element kept to that one view. Run after `showcaseDwvFittingRuleRuns`. */
export function showcaseDwvFittingRuleSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && /^p001-dwv-/.test(el.id))
    .map((el) => el.id);
  const drain = model.elements[`${DWV_RULES_TRUNK}-s1`];
  if (drain?.kind !== "run_segment" || drain.domain !== "pipe") throw new Error("Missing P-001 demonstration drain");
  const design = { ratio: 1 / 36, source: "Synthetic detail A" };
  const minimum = { ratio: 1 / 72, source: "Exercise criterion B" };
  const fall = compareDrainFall(drain.start, drain.end, design, minimum);
  if (!fall) throw new Error("P-001 demonstration drain has invalid coordinates");
  return [
    { type: "create_group", groupId: DWV_RULES_GROUP, name: "P-001 Sanitary Fitting Rules", description: "The wye, the short stub and the resized drain, shown only on P-001.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: DWV_RULES_GROUP },
    // IPC 708.1.4: each of the two 90° turns in a horizontal drain gets a cleanout just past it.
    { type: "place_run_accessory", accessoryId: "p001-dwv-co-trunk", segmentId: `${DWV_RULES_TRUNK}-s2`, atMm: 760, family: "dwv.cleanout_wye" },
    { type: "place_run_accessory", accessoryId: "p001-dwv-co-branch", segmentId: `${DWV_RULES_BRANCH}-s2`, atMm: 500, family: "dwv.cleanout_wye" },
    { type: "assign_elements_to_group", ids: ["p001-dwv-co-trunk", "p001-dwv-co-branch"], groupId: DWV_RULES_GROUP },
    {
      type: "create_text_note", itemId: "note-p001-signed-fall", ownerId: "sheet-p001",
      at: { x: 45, y: 204 }, width: 340,
      paragraphs: [
        { runs: [{ text: "DRAIN FALL EXERCISE / SANITARY FITTING RULES", bold: true }] },
        { runs: [{ text: `Drain ${drain.id}, start to end. Drop ${fall.modelledDropMm} mm over ${fall.planMm} mm horizontal. Model against design — ${fall.modelAgainstDesign}.` }] },
        { runs: [{ text: `${design.source} (1 in ${1 / design.ratio}) against ${minimum.source} (1 in ${1 / minimum.ratio}) — ${fall.designAgainstMinimum}. See signed-drain-fall. Verify project criteria separately.` }] },
      ],
    },
    {
      type: "create_text_note",
      itemId: "note-p001-dwv-rules",
      ownerId: "sheet-p001",
      at: { x: 420, y: 110 },
      width: 350,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: SANITARY FITTING RULES (VIEW BELOW)", bold: true }] },
        { runs: [{ text: "1. 45° WYE. The 2\" branch at the left joins the sloped drain through a 45° wye (routes.branch with angleDeg: 45). The wye enters the drain pointing downstream, so its pipe heads back upstream at 45°. A leg aimed the other way is refused with the point to aim at." }] },
        { runs: [{ text: "2. SHORT STUB (CLOSE-NIPPLE LEG). The 1-1/2\" pipe at the lower right turns down 3 1/2\" from its start. This 90 mm stub leaves room for its elbow. At the foot, turnAtStart fits the sweep directly on the drop. The 960 mm outlet falls 20 mm. Vent a trap arm before it drops. Pipe may be shorter than the model's 5 15/16\" shortest straight piece, down to one pipe diameter, when the fittings at its ends fit. Duct and 6\" and larger pipe keep the model's limit." }] },
        { runs: [{ text: "3. RESIZE WITH A BRANCH BESIDE THE ELBOW. The drain was drawn 3\" and resized to 6\" (routes.resize with slideHosted: true). At 6\" the elbow and the branch fitting are longer and would overlap, so the fitting slid toward the start of the pipe by the least it needed and its branch followed. Without slideHosted the resize is refused and names the fitting, the direction and the distance." }] },
        { runs: [{ text: "4. MATERIAL CHANGE. The 2\" drain in the middle of the view is PVC with a cast iron stretch, joined by a no-hub transition coupling at each end (routes.resize with transition: { family: \"dwv.transition_coupling\" }). The router never picks a material-change fitting for you: without one named, the edit is refused. Check the coupling listing and the pipe standards for both materials." }] },
        { runs: [{ text: "The dwv-fitting-rules script does the same in a demo copy; dwv-material-transition shows the material change." }] },
      ],
    },
    {
      type: "create_view",
      viewId: DWV_RULES_VIEW,
      name: "Sanitary fitting rules",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 300, Y0 - 1700), max: pt(X0 + 3500, Y0 + 2100) },
      props: { level: "Level 1", discipline: "plumbing", scale: 25, showLineCodes: false, groupDisplay: { [DWV_RULES_GROUP]: "show" } },
    },
    { type: "place_viewport", viewportId: DWV_RULES_VIEWPORT, sheetId: "sheet-p001", viewId: DWV_RULES_VIEW, center: { x: 700, y: 290 }, scale: 25 },
  ];
}
