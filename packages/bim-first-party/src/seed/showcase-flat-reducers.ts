// SPDX-License-Identifier: Apache-2.0
import { levelElevationOf, type Command, type ModelState, type RunFitting } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the other standalone duct sheets.
const X0 = 620_000;
const Y0 = 250_000;
// To a tenth of a millimetre: trunk C's shifted centrelines are whole inches north of its first piece.
const at = (dxFt: number, dyFt: number) => pt(Math.round(X0 + dxFt * FT), Math.round((Y0 + dyFt * FT) * 10) / 10);

export const FLAT_REDUCER_GROUP = "group-m220-flat-reducers";
export const FLAT_REDUCER_SYSTEM = "sys-m220-flat-reducers";
export const FLAT_REDUCER_SHEET = "sheet-m220";
export const FLAT_REDUCER_ELEVATION = "view-m220-flat-reducers-elev";
export const FLAT_REDUCER_PLAN = "view-m220-flat-reducers";
/**
 * Three identical trunks, ids `m220-<trunk>-`: A keeps the system's concentric
 * reducers, B's are swapped to flat on top afterwards, and C is drawn with
 * reducers flat on the left (the tap side) from the start.
 */
export const FLAT_REDUCER_TRUNKS = { concentric: "a", flatTop: "b", flatLeft: "c" } as const;
/** The trunks' centreline as drawn, above Level 1. */
export const FLAT_REDUCER_TRUNK_MM = Math.round(10 * FT);
/** Each trunk's three sizes, in inches, upstream first. */
export const FLAT_REDUCER_SIZES: readonly (readonly [number, number])[] = [[30, 20], [24, 14], [16, 8]];
/** Each size runs this far (ft). */
const PIECE_FT = 12;
/** Where each trunk starts, in feet from the sheet's origin: A and B end to end, C south of B. */
const ORIGIN: Readonly<Record<string, readonly [number, number]>> = { a: [0, 0], b: [42, 0], c: [42, -14] };

const ECCENTRIC = "duct.transition.eccentric";
const SA = { id: FLAT_REDUCER_SYSTEM, kind: "supply_air" as const, name: "Supply Air (M-220 demo)" };
const rect = (w: number, h: number) => ({ shape: "rect" as const, width: w * IN, height: h * IN });
const piece = (trunk: string, n: number) => `m220-${trunk}-${n}`;

/**
 * M-220: three 30"x20" supply trunks on Level 1 that step down to 24"x14"
 * and 16"x8", each size with a 10"x6" tap on its north side. Synthetic, on its
 * own system, far outside the campus and hidden in every other view.
 *
 * A and B are drawn with the system's concentric reducers. C asks for an
 * eccentric reducer, flat on the left, as each smaller size continues
 * (`fittings.transition`, what `routes.along` sends): looking the way the
 * trunk runs, east, left is north, so the kernel puts each smaller duct on the
 * reducer's shifted centreline and the tapped face stays one straight line.
 * `showcaseFlatReducerSwaps` then swaps B's reducers.
 */
export function showcaseFlatReducerRuns(): readonly Command[] {
  const out: Command[] = [];
  for (const trunk of Object.values(FLAT_REDUCER_TRUNKS)) {
    const [ox, oy] = ORIGIN[trunk] ?? [0, 0];
    const flatLeft = trunk === FLAT_REDUCER_TRUNKS.flatLeft;
    // C's centreline moves north by half the width change at each step; A and B stay on one line as drawn.
    let northIn = 0;
    FLAT_REDUCER_SIZES.forEach(([w, h], i) => {
      if (flatLeft && i > 0) northIn += ((FLAT_REDUCER_SIZES[i - 1]?.[0] ?? w) - w) / 2;
      const y = oy + northIn / 12;
      const x0 = ox + i * PIECE_FT;
      const id = piece(trunk, i + 1);
      out.push({
        type: "route_run",
        idPrefix: id,
        levelId: "L1",
        domain: "duct",
        size: rect(w, h),
        system: SA,
        elevationMm: FLAT_REDUCER_TRUNK_MM,
        insulation: null,
        ...(i > 0 ? { from: { kind: "run_end" as const, elementId: `${piece(trunk, i)}-s1`, port: "end" } } : {}),
        ...(flatLeft && i > 0 ? { fittings: { transition: { family: ECCENTRIC, params: { flat: "left" } } } } : {}),
        points: [at(x0, y), at(x0 + PIECE_FT, y)],
      });
      const tapX = x0 + PIECE_FT * 0.6;
      out.push({ type: "route_run", idPrefix: `${id}-tap`, levelId: "L1", domain: "duct", size: rect(10, 6), system: SA, insulation: null, from: { kind: "run_branch", segmentId: `${id}-s1` }, points: [at(tapX, y), at(tapX, oy + 6)] });
    });
  }
  return out;
}

/** A trunk's reducers, upstream first. */
export function flatReducersOf(model: ModelState, trunk: string): readonly RunFitting[] {
  return Object.values(model.elements)
    .filter((el): el is RunFitting => el.kind === "run_fitting" && el.fittingType === "transition" && el.id.startsWith(`m220-${trunk}-`))
    .sort((p, q) => p.position.x - q.position.x);
}

/**
 * Trunk B's two reducers swapped to eccentric, flat on top, with the kernel's
 * own `swap_fitting` (what a script's `ctx.edit` and the editor's Transition
 * shape buttons send). Each swap moves the duct beyond the reducer's small end
 * up by half the change in depth, with its tap and everything joined beyond
 * it, so the top of duct stays level. Run after `showcaseFlatReducerRuns`.
 */
export function showcaseFlatReducerSwaps(model: ModelState): readonly Command[] {
  const reducers = flatReducersOf(model, FLAT_REDUCER_TRUNKS.flatTop);
  if (reducers.length !== 2) throw new Error(`showcase: trunk B has ${reducers.length} reducers, expected 2`);
  return reducers.map((f): Command => ({ type: "swap_fitting", fittingId: f.id, family: ECCENTRIC, params: { flat: "top" } }));
}

/** The group, an elevation of A and B, a plan of all three, the sheet and its note. Run after `showcaseFlatReducerSwaps`. */
export function showcaseFlatReducerSheet(model: ModelState): readonly Command[] {
  const groupId = FLAT_REDUCER_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && /^m220-/.test(el.id))
    .map((el) => el.id);
  const l1 = levelElevationOf(model.elements, "L1");
  return [
    { type: "create_group", groupId, name: "M-220 Reducers Flat on One Side", description: "Three stepped supply trunks: concentric reducers, reducers flat on top and reducers flat on the tap side; shown only on M-220.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    // Looking north at A and B: A steps in on both faces, B's top of duct is one straight line. C is south of the cut.
    {
      type: "create_view",
      viewId: FLAT_REDUCER_ELEVATION,
      name: "Supply trunks, looking north (A concentric, B flat on top)",
      viewType: "elevation",
      crop: { min: pt(0, l1 + 7 * FT), max: pt(86 * FT, l1 + 13 * FT) },
      props: {
        scale: 48,
        discipline: "mechanical",
        groupDisplay: { [groupId]: "show" },
        section: { start: at(-4, -5), end: at(82, -5), depthMm: Math.round(13 * FT), direction: 1 },
      },
    },
    {
      type: "create_view",
      viewId: FLAT_REDUCER_PLAN,
      name: "Supply trunks: A west, B east, C south of B",
      viewType: "floor_plan",
      crop: { min: at(-4, -19), max: at(82, 9) },
      props: { level: "Level 1", discipline: "mechanical", scale: 48, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_sheet", sheetId: FLAT_REDUCER_SHEET, number: "M-220", name: "REDUCERS FLAT ON ONE SIDE", discipline: "mechanical", group: "Mechanical", sortOrder: 422 },
    { type: "place_viewport", viewportId: "vp-m220-flat-reducers-elev", sheetId: FLAT_REDUCER_SHEET, viewId: FLAT_REDUCER_ELEVATION, center: { x: 400, y: 230 }, scale: 48 },
    { type: "place_viewport", viewportId: "vp-m220-flat-reducers", sheetId: FLAT_REDUCER_SHEET, viewId: FLAT_REDUCER_PLAN, center: { x: 400, y: 400 }, scale: 48 },
    {
      type: "create_text_note",
      itemId: "note-m220-flat-reducers",
      ownerId: FLAT_REDUCER_SHEET,
      at: { x: 45, y: 55 },
      width: 680,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: REDUCERS FLAT ON ONE SIDE CARRY THE RUN (ELEVATION AND PLAN BELOW)", bold: true }] },
        { runs: [{ text: "Three 30\"x20\" supply trunks on Level 1 step down to 24\"x14\" and 16\"x8\", with a 10\"x6\" tap on the north side of each size. An eccentric reducer keeps one side flat, so its small end is off the large end's centreline by half the change in size, and the duct joined there runs on that shifted centreline." }] },
        { runs: [{ text: "A: the system's concentric reducers, every size on one centreline. B: drawn the same, then each reducer swapped to flat on top (swap_fitting). Each swap moved the duct beyond it up 3 in. with its tap and what is joined beyond, so the top of duct is level at 10'-10\" from end to end. C: drawn with reducers flat on the left, the tap side, as each smaller size continued (fittings.transition): the north face is one straight line and the smaller ducts sit 3 in. and 7 in. north." }] },
        { runs: [{ text: "Left and right are read looking from the duct that stays to the duct that moves. A swap back to concentric brings the run back in line. A branch that ends on a fixed part and can't follow refuses the swap and names the part. A reducer whose far duct is off its small end is reported as disconnected. The flat-top-reducers script demonstrates routes.along, swap_fitting and routes.resize." }] },
      ],
    },
  ];
}
