// SPDX-License-Identifier: Apache-2.0
import { roundDamperType } from "@permitzip/bim-library";
import { insertPartOnRun, planAutoTags, type Command, type DiagramHints, type ModelState, type PartTypeDefinition, type RunSize } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, clear of every other detail study.
const X0 = 240_000;
const Y0 = 440_000;
const at = (dx: number, dy: number) => pt(Math.round(X0 + dx * FT), Math.round(Y0 + dy * FT));

export const AIR_SCHEMATIC_FIT_GROUP = "group-m217-air-schematic-fit";
export const AIR_SCHEMATIC_FIT_SYSTEM = "sys-m217-supply";
export const AIR_SCHEMATIC_FIT_SHEET = "sheet-m217";
/** The whole system, fitted to the width asked, with its title and notes. */
export const AIR_SCHEMATIC_FIT_VIEW = "view-m217-air-fitted";
/** The second of two sheets of the same system. */
export const AIR_SCHEMATIC_FIT_SHEET_2_VIEW = "view-m217-air-sheet-2";
export const AIR_SCHEMATIC_FIT_PLAN = "view-m217-air-plan";
/** The widest the fitted schematic may draw, mm. */
export const AIR_SCHEMATIC_FIT_WIDTH_MM = 330;
/** Steps along the main: a smaller duct, a round tap, a damper and a diffuser at each. */
export const AIR_SCHEMATIC_FIT_STEPS = 6;
export const AIR_SCHEMATIC_FIT_UNIT = "m217-rtu";
export const AIR_SCHEMATIC_FIT_SPLITTER = "m217-y";
/** The west trunk's width: a size whose label needs a fraction the sheet font has no glyph for. */
export const AIR_SCHEMATIC_FIT_FRACTION_IN = 13.875;

const TRUNK_MM = Math.round(10 * FT);
const CFM = 195;
const TYPES = { unit: "showcase.m217.rooftop-unit", splitter: "showcase.m217.two-outlet-fitting", diffuser: "showcase.m217.ceiling-diffuser" } as const;
const rect = (w: number, h: number): RunSize => ({ shape: "rect", width: w * IN, height: h * IN });
const BRANCH: RunSize = { shape: "round", diameter: 8 * IN };
const duct = (id: string, label: string, position: [number, number, number], direction: [number, number, number], w: number, h: number, flowDirection?: "in" | "out"): PartTypeDefinition["connectors"][number] =>
  ({ id, label, domain: "duct", systemKind: "supply_air", position, direction, shape: "rect", width: w * IN, height: h * IN, ...(flowDirection ? { flowDirection } : {}) });
const definition = (familyName: string, typeName: string, category: PartTypeDefinition["category"], connectors: PartTypeDefinition["connectors"], size: [number, number, number]): PartTypeDefinition => ({
  familyName,
  typeName,
  category,
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors,
  geometry: [{ kind: "box", center: [0, 0, 0], size }],
  symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "showcase" },
});

const mainPrefix = (k: number) => `m217-sa-main${k}`;
const branchPrefix = (k: number) => `m217-sa-br${k}`;
const diffuserId = (k: number) => `m217-sd-${k}`;
/** The system's diffusers: one per step of the main, and two on the west sub-trunk (standalone, outside the campus). */
export const AIR_SCHEMATIC_FIT_DIFFUSERS: readonly string[] = Array.from({ length: AIR_SCHEMATIC_FIT_STEPS + 2 }, (_, i) => diffuserId(i + 1));
/** Where step `k`'s diffuser sits: alternately north and south of the main. */
const diffuserY = (k: number) => (k % 2 === 0 ? 8 : -8);

/**
 * M-217: one supply system shaped like the ones that print badly on an air
 * schematic. A rooftop unit drops into a two-outlet fitting. East, the main
 * steps down every 10 ft with a round tap to a diffuser at each step and ends
 * in a cap. West, a short capped trunk (13 7/8" wide) has a capped sub-trunk
 * feeding two more diffusers. Synthetic, on its own system, far outside the
 * campus and hidden in every other view.
 */
export function showcaseAirSchematicFitRuns(): readonly Command[] {
  const system = { id: AIR_SCHEMATIC_FIT_SYSTEM, kind: "supply_air" as const, name: "Supply Air (M-217 demo)" };
  const run = (idPrefix: string, size: RunSize, rest: Partial<Extract<Command, { type: "route_run" }>>): Command =>
    ({ type: "route_run", idPrefix, levelId: "L1", domain: "duct", size, system, elevationMm: TRUNK_MM, insulation: null, points: [], ...rest });
  const diffuser = (k: number, x: number, y: number): Command =>
    ({ type: "place_part", partId: diffuserId(k), typeId: TYPES.diffuser, levelId: "L1", position: at(x, y), offsetMm: Math.round(8 * FT), mark: `P-SD${k}` });
  const out: Command[] = [
    {
      type: "save_part_types",
      label: "Supply parts (M-217 demo)",
      types: [
        { typeId: TYPES.unit, definition: definition("Rooftop unit", "Supply only (M-217 demo)", "mechanical_equipment", [duct("supply", "Supply", [0, 0, -300], [0, 0, -1], 20, 14)], [1500, 1000, 600]) },
        {
          typeId: TYPES.splitter,
          definition: definition("Two-outlet fitting", "20\"x14\" in, two out (M-217 demo)", "duct_accessory", [
            duct("in", "In", [0, 0, 200], [0, 0, 1], 20, 14, "in"),
            duct("east", "East", [300, 0, 0], [1, 0, 0], 20, 12, "out"),
            duct("west", "West", [-300, 0, 0], [-1, 0, 0], 14, 10, "out"),
          ], [600, 500, 400]),
        },
        {
          typeId: TYPES.diffuser,
          definition: definition("Ceiling diffuser", "8\" neck (M-217 demo)", "air_terminal", [{ id: "neck", label: "Neck", domain: "duct", systemKind: "supply_air", position: [0, 0, 100], direction: [0, 0, 1], shape: "round", diameter: 8 * IN, flow: CFM }], [600, 600, 200]),
        },
      ],
    },
    { type: "place_part", partId: AIR_SCHEMATIC_FIT_UNIT, typeId: TYPES.unit, levelId: "L1", position: at(0, 0), offsetMm: Math.round(14 * FT), mark: "P-RTU" },
    { type: "place_part", partId: AIR_SCHEMATIC_FIT_SPLITTER, typeId: TYPES.splitter, levelId: "L1", position: at(0, 0), offsetMm: TRUNK_MM, mark: "P-Y" },
    run("m217-sa-drop", rect(20, 14), { from: { kind: "part", partId: AIR_SCHEMATIC_FIT_UNIT, connectorId: "supply" }, to: { kind: "part", partId: AIR_SCHEMATIC_FIT_SPLITTER, connectorId: "in" } }),
  ];
  // East: the main, one step every 10 ft, each smaller than the last, a tap to a diffuser at each, capped at its end.
  for (let k = 1; k <= AIR_SCHEMATIC_FIT_STEPS; k++) {
    const x0 = 2 + (k - 1) * 10;
    const last = k === AIR_SCHEMATIC_FIT_STEPS;
    out.push(
      run(mainPrefix(k), rect(20 - (k - 1) * 2, 12), {
        points: k === 1 ? [at(x0 + 10, 0)] : [at(x0, 0), at(x0 + 10, 0)],
        from: k === 1 ? { kind: "part", partId: AIR_SCHEMATIC_FIT_SPLITTER, connectorId: "east" } : { kind: "run_end", elementId: `${mainPrefix(k - 1)}-s1`, port: "end" },
        ...(last ? { capEnd: true } : {}),
      }),
      diffuser(k, x0 + 5, diffuserY(k)),
      run(branchPrefix(k), BRANCH, { points: [at(x0 + 5, 0), at(x0 + 5, diffuserY(k))], from: { kind: "run_branch", segmentId: `${mainPrefix(k)}-s1` }, to: { kind: "part", partId: diffuserId(k), connectorId: "neck" } }),
    );
  }
  // West: a short capped trunk, and off it a capped sub-trunk that feeds two more diffusers.
  out.push(
    run("m217-sa-west", rect(AIR_SCHEMATIC_FIT_FRACTION_IN, 10), { points: [at(-14, 0)], from: { kind: "part", partId: AIR_SCHEMATIC_FIT_SPLITTER, connectorId: "west" }, capEnd: true }),
    run("m217-sa-sub", rect(10, 8), { points: [at(-8, 0), at(-8, 16)], from: { kind: "run_branch", segmentId: "m217-sa-west-s1" }, capEnd: true }),
  );
  for (const [i, y] of [6, 12].entries()) {
    const k = AIR_SCHEMATIC_FIT_STEPS + 1 + i;
    out.push(
      diffuser(k, -14, y),
      run(`m217-sa-subbr${k}`, BRANCH, { points: [at(-8, y), at(-14, y)], from: { kind: "run_branch", segmentId: "m217-sa-sub-s1" }, to: { kind: "part", partId: diffuserId(k), connectorId: "neck" } }),
    );
  }
  return out;
}

/** How far up its branch from the diffuser each volume damper sits, mm (1'-6"): close, as on a real job, so its mark and the diffuser's crowd the same spots. */
export const AIR_SCHEMATIC_FIT_DAMPER_UPSTREAM_MM = Math.round(18 * IN);
/** The diffusers the M-217 plan tags with placed tags (as Tag all does); the rest keep their automatic marks. */
export const AIR_SCHEMATIC_FIT_TAGGED: readonly string[] = [1, 3, 5].map(diffuserId);

/**
 * A volume damper cut into the level leg of step `k`'s diffuser branch, 1'-6" up the branch from the diffuser:
 * one part on the line, with its own mark.
 * Planned on the model as it stands, so run it once per step (1 to `AIR_SCHEMATIC_FIT_STEPS`), applying each in turn.
 */
export function showcaseAirSchematicFitDamper(model: ModelState, k: number): readonly Command[] {
  const prefix = `${branchPrefix(k)}-`;
  const leg = Object.values(model.elements).find((el) => el.kind === "run_segment" && el.id.startsWith(prefix) && Math.abs(el.start.z - el.end.z) < 1 && Math.abs(el.end.y - el.start.y) > 3 * FT);
  if (leg?.kind !== "run_segment") throw new Error(`Route the M-217 branches before cutting in damper ${k}.`);
  const damper = roundDamperType("volume", 8 * IN, "supply_air", 0);
  const plan = insertPartOnRun(model, { runId: leg.id, atMm: Math.abs(leg.end.y - leg.start.y) - AIR_SCHEMATIC_FIT_DAMPER_UPSTREAM_MM, partDefinitionId: damper.typeId, partType: damper.definition, idPrefix: `m217-vd${k}`, mark: `P-VD${k}` });
  if ("refused" in plan) throw new Error(plan.refused);
  return plan;
}

/**
 * The group, the two schematics, a plan, the sheet and its note. An air schematic draws every air system in the model
 * unless `roots` names what to draw: these two name the M-217 unit, so a system added later (the air-schematic-fit
 * example run on the Showcase adds one) stays off them. Run it after the dampers.
 */
export function showcaseAirSchematicFitSheet(model: ModelState): readonly Command[] {
  const groupId = AIR_SCHEMATIC_FIT_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "part" || el.kind === "run_segment" || el.kind === "run_fitting") && /^m217-/.test(el.id))
    .map((el) => el.id);
  const hints: DiagramHints = { highlightCriticalPath: true, systemKinds: ["supply_air"], roots: [AIR_SCHEMATIC_FIT_UNIT] };
  const title = "Supply air schematic";
  return [
    { type: "create_group", groupId, name: "M-217 Air Schematic Fit", description: "One supply system with a two-outlet fitting, a damper in every branch and capped ends, drawn fitted to its sheet; shown only on M-217.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: AIR_SCHEMATIC_FIT_VIEW,
      name: "M-217 supply air schematic, fitted",
      viewType: "detail",
      props: {
        discipline: "mechanical",
        diagram: {
          kind: "air_schematic",
          hints: {
            ...hints,
            maxWidthMm: AIR_SCHEMATIC_FIT_WIDTH_MM,
            title,
            notes: ["Balance every volume damper to the airflow shown at its diffuser.", "A capped end carries no air and is never the critical path."],
          },
        },
      },
    },
    {
      type: "create_view",
      viewId: AIR_SCHEMATIC_FIT_SHEET_2_VIEW,
      name: "M-217 supply air schematic, sheet 2 of 2",
      viewType: "detail",
      props: { discipline: "mechanical", diagram: { kind: "air_schematic", hints: { ...hints, compact: true, sheetCount: 2, sheetIndex: 2, title } } },
    },
    {
      type: "create_view",
      viewId: AIR_SCHEMATIC_FIT_PLAN,
      name: "M-217 supply system as modeled",
      viewType: "floor_plan",
      crop: { min: at(-18, -11), max: at(66, 19) },
      props: { level: "Level 1", discipline: "mechanical", scale: 96, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_sheet", sheetId: AIR_SCHEMATIC_FIT_SHEET, number: "M-217", name: "AIR SCHEMATIC FITTED TO ITS SHEET", discipline: "mechanical", group: "Mechanical", sortOrder: 419 },
    { type: "place_viewport", viewportId: "vp-m217-air-fitted", sheetId: AIR_SCHEMATIC_FIT_SHEET, viewId: AIR_SCHEMATIC_FIT_VIEW, center: { x: 215, y: 330 } },
    { type: "place_viewport", viewportId: "vp-m217-air-sheet-2", sheetId: AIR_SCHEMATIC_FIT_SHEET, viewId: AIR_SCHEMATIC_FIT_SHEET_2_VIEW, center: { x: 580, y: 250 } },
    { type: "place_viewport", viewportId: "vp-m217-air-plan", sheetId: AIR_SCHEMATIC_FIT_SHEET, viewId: AIR_SCHEMATIC_FIT_PLAN, center: { x: 580, y: 450 }, scale: 96 },
    {
      type: "create_text_note",
      itemId: "note-m217-air-schematic-fit",
      ownerId: AIR_SCHEMATIC_FIT_SHEET,
      at: { x: 45, y: 55 },
      width: 640,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: AN AIR SCHEMATIC THAT FITS ITS SHEET (SCHEMATICS LEFT AND TOP RIGHT, THE SYSTEM AS MODELED BOTTOM RIGHT)", bold: true }] },
        { runs: [{ text: `Left: the whole system with maxWidthMm: ${AIR_SCHEMATIC_FIT_WIDTH_MM}. Stations tighten first (size over airflow); still too wide, the line wraps onto rows joined by lettered marks. title prints over it and notes under it as a numbered block. Right: the same system with sheetCount: 2, sheetIndex: 2; the marks name the sheet each line comes from.` }] },
        { runs: [{ text: "The two-outlet fitting P-Y and each volume damper P-VD is one station with one mark, under the line. A capped end is a bar across the line with no airflow and is never the critical end. The west trunk is 13 7/8\" wide: the sheet font has no 7/8 glyph, so it prints 13-7/8\"." }] },
        { runs: [{ text: "Bottom right, the plan: each volume damper sits 1'-6\" up its branch from its diffuser. P-SD1, P-SD3 and P-SD5 carry placed tags (Tag all); the rest print automatic marks. No mark prints on a tag, a duct size or another mark: one with no clear spot beside its part moves further off on a leader." }] },
        { runs: [{ text: `Script: documents.diagram(ctx, { kind: "air_schematic", maxWidthMm: ${AIR_SCHEMATIC_FIT_WIDTH_MM}, hints: { title: "Supply air schematic", notes: ["..."], highlightCriticalPath: true, systemKinds: ["supply_air"], roots: ["<unit id>"] } }); roots draws only the units named, so a system added later stays off; documents.printedSize reports the fitted size (the drawing plus an 8 mm margin each side). The air-schematic-fit example runs it.` }] },
      ],
    },
  ];
}

/**
 * The M-217 plan's placed tags: P-SD1, P-SD3 and P-SD5 tagged as Tag all (documents.autoTag) places them. Each
 * volume damper 1'-6" up its branch keeps its automatic mark, which prints clear of the tag. Run after the sheet.
 */
export function showcaseAirSchematicFitPlanTags(model: ModelState): readonly Command[] {
  const plan = planAutoTags(model, AIR_SCHEMATIC_FIT_PLAN, { categories: ["air_terminal"], idPrefix: "tag-m217", onlyElementIds: new Set(AIR_SCHEMATIC_FIT_TAGGED), leader: "when_away" });
  if (plan.items.length !== AIR_SCHEMATIC_FIT_TAGGED.length) throw new Error(`showcase: M-217 diffusers left untagged: ${plan.skipped.map((s) => `${s.elementId} (${s.reason})`).join("; ")}`);
  return [{ type: "batch_documents", label: "Tag M-217 diffusers", commands: plan.items.map((item) => ({ type: "add_drawing_item", itemId: item.itemId, ownerId: AIR_SCHEMATIC_FIT_PLAN, shape: "tag", points: [item.at], tag: item.tag })) }];
}
