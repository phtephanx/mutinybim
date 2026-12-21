// SPDX-License-Identifier: Apache-2.0
import { WHOLE_MODEL_READ_SCOPE } from "@permitzip/bim-kernel/packs";
import { reviewIndirectWaste } from "@permitzip/bim-pack-plumbing";
import { measure, measureIn } from "@permitzip/bim-units";
import { builtinPartType, partConnector, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the M-208 change-height demo.
const X0 = 440_000;
const Y0 = 300_000;
const at = (dx: number, dy: number) => pt(Math.round(X0 + dx * FT), Math.round(Y0 + dy * FT));

export const CONNECTOR_FRAME_GROUP = "group-m210-connector-frame";
export const CONNECTOR_FRAME_SYSTEM = "sys-m210-condensate";
export const CONNECTOR_FRAME_SHEET = "sheet-m210";
export const CONNECTOR_FRAME_PLAN = "view-m210-connector-frame";
const TYPE_ID = "showcase.m210.fan-coil";
/** Each unit's turn off the model's axes: a few degrees, and the fraction of a degree a skewed building sits at. */
export const CONNECTOR_FRAME_UNITS: readonly { readonly id: string; readonly mark: string; readonly turnDeg: number; readonly dx: number }[] = [
  { id: "m210-fcu-a", mark: "FCU-A", turnDeg: 6, dx: 0 },
  { id: "m210-fcu-b", mark: "FCU-B", turnDeg: 0.41, dx: 22 },
];
/** The units' base above Level 1. */
const BASE_MM = Math.round(8 * FT);

const definition: PartTypeDefinition = {
  familyName: "Fan coil unit",
  typeName: "Synthetic, side condensate (M-210 demo)",
  category: "mechanical_equipment",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [
    { id: "condensate", label: "Condensate drain", domain: "pipe", systemKind: "condensate", position: [18 * IN, -6 * IN, 3 * IN], direction: [1, 0, 0], shape: "round", diameter: 0.75 * IN, flowDirection: "out", role: "source" },
  ],
  geometry: [{ kind: "box", center: [0, 0, 7 * IN], size: [36 * IN, 24 * IN, 14 * IN] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [36 * IN, 24 * IN] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "showcase" },
};

/**
 * M-210: two synthetic fan coil units on Level 1, one turned 6° and one
 * turned 0.41° off the model's axes (a building that sits a fraction of a
 * degree skewed). Synthetic, far outside the campus, hidden in every other view.
 */
export function showcaseConnectorFrameUnits(): readonly Command[] {
  return [
    { type: "save_part_types", label: "Fan coil unit (M-210 demo)", types: [{ typeId: TYPE_ID, definition }] },
    ...CONNECTOR_FRAME_UNITS.map((u): Command => ({ type: "place_part", partId: u.id, typeId: TYPE_ID, levelId: "L1", position: at(u.dx, 0), offsetMm: BASE_MM, rotationDeg: u.turnDeg, mark: u.mark })),
  ];
}

/**
 * Each unit's condensate drain, routed from its connector the way the
 * `connector-square-route` example routes it with `parts.connectorAt(...)`
 * and `ahead()`: the connector as the kernel reads it (`partConnector`, the
 * read `parts.connectorAt` returns), then points out along its facing and to
 * its right, square to the unit, falling to an indirect drain stub. Every
 * level leg is on the unit's own frame, not on east-west. Run after
 * `showcaseConnectorFrameUnits`.
 */
export function showcaseConnectorFrameRuns(model: ModelState): readonly Command[] {
  const system = { id: CONNECTOR_FRAME_SYSTEM, kind: "condensate" as const, name: "Condensate (M-210 demo)" };
  return CONNECTOR_FRAME_UNITS.map((u): Command => {
    const part = model.elements[u.id];
    const type = model.elements[TYPE_ID];
    if (part?.kind !== "part" || type?.kind !== "part_type") throw new Error(`showcase: ${u.id} isn't placed`);
    const c = partConnector(part, type, "condensate");
    if (!c) throw new Error(`showcase: ${u.id} has no condensate connector`);
    const f = { x: c.direction.x, y: c.direction.y };
    // ahead(distance, left): out along the facing, then to its left (negative: right).
    const ahead = (aheadFt: number, leftFt = 0) => pt(c.position.x + (aheadFt * f.x - leftFt * f.y) * FT, c.position.y + (aheadFt * f.y + leftFt * f.x) * FT);
    return {
      type: "route_run",
      idPrefix: `${u.id}-cd`,
      levelId: "L1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 0.75 * IN, material: "pvc" },
      system,
      // The unit supplies condensate by gravity, without a lift pump.
      pumped: false,
      from: { kind: "part", partId: u.id, connectorId: "condensate" },
      points: [ahead(2), ahead(2, -4), ahead(9, -4), { ...ahead(9, -4), elevationMm: 150 }],
    };
  });
}

const receptor = "m210-fs-a";
const outlet = "m210-fcu-a-cd-s4";
const mm = (n: number) => measure("length", n, "mm");

/** FCU-A has a trial receptor. Leave FCU-B open without one for comparison. */
export function showcaseConnectorFrameReceptor(model: ModelState): readonly Command[] {
  const stub = model.elements[outlet];
  const sink = builtinPartType("builtin:plumbing-floor-sink@1");
  if (stub?.kind !== "run_segment" || !sink) throw new Error("showcase: missing FCU-A drop or floor sink");
  return [{
    type: "place_part", partId: receptor, typeId: sink.id, partType: sink.definition,
    levelId: stub.levelId, mark: "FS-A", position: pt(stub.end.x, stub.end.y), offsetMm: -8 * IN,
  }];
}

/** Calculate the gap and margin once for the seed note, with an explicitly supplied demo OD. */
export function showcaseConnectorFrameSheet(model: ModelState): readonly Command[] {
  const result = reviewIndirectWaste(model, {
    segment: outlet, end: "end", receptor, outsideDiameter: mm(27),
    opening: { width: mm(250), depth: mm(250), rimOffset: mm(8 * IN) },
  }, WHOLE_MODEL_READ_SCOPE);
  if (!("edgeMargin" in result) || !result.edgeMargin || !result.gap) throw new Error("showcase: missing FCU-A projection");
  const gap = measureIn(result.gap, "mm").toFixed(0);
  const margin = measureIn(result.edgeMargin, "mm").toFixed(1);
  const groupId = CONNECTOR_FRAME_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "part" || el.kind === "run_segment" || el.kind === "run_fitting") && /^m210-/.test(el.id))
    .map((el) => el.id);
  return [
    { type: "create_group", groupId, name: "M-210 Pipe Square to a Turned Unit", description: "Two fan coil units turned off the model's axes, each drain routed square to its unit; shown only on M-210.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: CONNECTOR_FRAME_PLAN,
      name: "Fan coil condensate square to each unit",
      viewType: "floor_plan",
      crop: { min: at(-4, -8), max: at(36, 4) },
      props: { level: "Level 1", discipline: "mechanical", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_sheet", sheetId: CONNECTOR_FRAME_SHEET, number: "M-210", name: "PIPE SQUARE TO A TURNED UNIT", discipline: "mechanical", group: "Mechanical", sortOrder: 412 },
    { type: "place_viewport", viewportId: "vp-m210-connector-frame", sheetId: CONNECTOR_FRAME_SHEET, viewId: CONNECTOR_FRAME_PLAN, center: { x: 400, y: 400 }, scale: 24 },
    {
      type: "create_text_note",
      itemId: "note-m210-connector-frame",
      ownerId: CONNECTOR_FRAME_SHEET,
      at: { x: 45, y: 55 },
      width: 640,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: CONDENSATE PIPED SQUARE TO A TURNED UNIT (PLAN BELOW)", bold: true }] },
        { runs: [{ text: "Two synthetic fan coil units on 8'-0\" stands: FCU-A turned 6°, FCU-B turned 0.41° (a building set a fraction of a degree off the model's axes). Each 3/4\" condensate drain leaves its unit straight out of the connector, turns 90° square to the unit, runs on and drops to an indirect drain stub." }] },
        { runs: [{ text: "Pipe legs may sit square to what the run joins (the unit's connector, the open end it continues) as well as to east-west and the working angle, so no leg here is on a world 22½° step. A leg square to neither is still refused, with the heading to line it up on." }] },
        { runs: [{ text: "The catalog has no outside diameter for these 3/4 inch PVC drains. Clash messages flag the nominal pipe diameter as approximate. Confirm the outside diameter before sizing openings. See clashes-near-ids." }] },
        { runs: [{ text: "Script: const drain = parts.connectorAt(ctx, unit.id, \"condensate\") gives the connector's plan x and y, z above the level, elevation, facing and heading, size and the unit's base height; routes.along({ from: unit.connector(\"condensate\"), points: [drain.ahead(units.ft(2)), drain.ahead(units.ft(2), units.ft(-4)), …] }). parts.placement reads a part's base height. Example: connector-square-route." }] },
        { runs: [{ text: `FCU-A drops over FS-A. With a supplied 27 mm bare OD and a trial 250 mm square opening, plumbing.reviewIndirectWaste gives a ${gap} mm gap and ${margin} mm edge margin. FCU-B has no receptor and remains unverified. See indirect-waste-review.` }] },
        { runs: [{ text: "SYNTHETIC DEMO: NOT FOR CONSTRUCTION.", bold: true }] },
      ],
    },
  ];
}
