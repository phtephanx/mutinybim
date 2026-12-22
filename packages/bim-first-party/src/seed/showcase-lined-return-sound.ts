// SPDX-License-Identifier: Apache-2.0
import { CalcRegistry } from "@permitzip/bim-calc";
import { ductAcoustics, OCTAVE_BANDS_HZ, roomCrosstalk, type BandValues, type DuctAcousticsDetail, type RoomCrosstalkDetail } from "@permitzip/bim-pack-mechanical";
import type { Command, ModelState, PartTypeDefinition } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const IN = 25.4;
const FT = 304.8;
// Far outside the campus, south of M-404.
const X0 = 640_000;
const Y0 = 205_000;
const x = (ft: number) => X0 + Math.round(ft * FT);

export const LINED_RETURN_GROUP = "group-m405-lined-return";
export const LINED_RETURN_SYSTEMS = ["sys-m405-ra-a", "sys-m405-ra-b"] as const;
export const LINED_RETURN_SHEET = "sheet-m405";
export const LINED_RETURN_PLAN = "view-m405-plan";
export const LINED_RETURN_SECTION = "view-m405-section";
export const LINED_RETURN_NOTE = "note-m405-basis";
export const LINED_RETURN_GRILLES = ["m405-r-a", "m405-r-b"] as const;
const GRILLE_TYPE = "showcase:return-grille-20x20-neck@1";

const CEILING_FT = 9;
/** Centerline of the level leg: room for the elbow's turn above the grille's neck. */
const LEG_FT = 12.5;
const NECK_IN = 20;
const LINER = { kind: "liner" as const, thicknessMm: IN };
/** Grilles 8 ft and 34 ft from the origin; each leg runs 4 ft toward the other past its elbow. */
const OFFICES = [
  { id: "a", name: "OFFICE A", at: 8, dir: 1 },
  { id: "b", name: "OFFICE B", at: 34, dir: -1 },
] as const;
const LEG_RUN_FT = NECK_IN / 12 + 4;

/** A 24x24 ceiling return grille with a 20x20 neck: 18x18 clear inside a 1 in. liner. */
function returnGrille(): PartTypeDefinition {
  return {
    familyName: "Ceiling return grille",
    typeName: "24x24, 20x20 neck",
    category: "air_terminal",
    description: "Showcase ceiling return grille with a square neck for a shop-built lined elbow.",
    typeParams: [],
    typeValues: {},
    instanceParams: [{ name: "airflow", label: "Return airflow", kind: "number", unit: "cfm", min: 0 }],
    tagFields: ["mark"],
    connectors: [{ id: "neck", label: "Neck", domain: "duct", systemKind: "return_air", position: [0, 0, 4 * IN], direction: [0, 0, 1], shape: "rect", width: NECK_IN * IN, height: NECK_IN * IN, flowDirection: "out", flow: { param: "airflow" } }],
    geometry: [{ kind: "box", center: [0, 0, 2 * IN], size: [24 * IN, 24 * IN, 4 * IN] }],
    symbol: [
      { kind: "rect", center: [0, 0], size: [24 * IN, 24 * IN], fill: "mask", pen: "medium" },
      { kind: "line", from: [-12 * IN, -12 * IN], to: [12 * IN, 12 * IN] },
    ],
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

/**
 * M-405: two open-plenum returns, each up from its ceiling grille, through an
 * elbow and over, lined 1 in. Synthetic, far outside the campus and hidden in
 * every other view.
 */
export function showcaseLinedReturnRuns(): readonly Command[] {
  return [
    { type: "save_part_types", label: "Return grille with a square neck (M-405 demo)", types: [{ typeId: GRILLE_TYPE, definition: returnGrille() }] },
    ...OFFICES.flatMap((o, i): Command[] => [
      { type: "place_part", partId: LINED_RETURN_GRILLES[i] ?? "", typeId: GRILLE_TYPE, levelId: "L1", position: pt(x(o.at), Y0), offsetMm: CEILING_FT * FT, mark: `R-${o.id.toUpperCase()}`, values: { airflow: 600 } },
      {
        type: "route_run",
        idPrefix: `m405-${o.id}`,
        levelId: "L1",
        domain: "duct",
        size: { shape: "rect", width: NECK_IN * IN, height: NECK_IN * IN },
        elevationMm: LEG_FT * FT,
        system: { id: LINED_RETURN_SYSTEMS[i] ?? "", kind: "return_air", name: `Lined return, Office ${o.id.toUpperCase()} (M-405 demo)` },
        insulation: LINER,
        points: [pt(x(o.at + o.dir * LEG_RUN_FT), Y0)],
        from: { kind: "part", partId: LINED_RETURN_GRILLES[i] ?? "", connectorId: "neck" },
      },
    ]),
  ];
}

const MADE_UP = "Made-up showcase value";
const surface = (name: string, area_ft2: number, absorption: readonly number[]) => ({ name, area_ft2, absorption, source: MADE_UP });
const office = [
  surface("Ceiling tile", 180, [0.3, 0.3, 0.6, 0.8, 0.8, 0.8]),
  surface("Carpet", 180, [0.02, 0.06, 0.14, 0.37, 0.6, 0.65]),
  surface("Walls", 490, [0.29, 0.1, 0.05, 0.04, 0.07, 0.09]),
];
/** Made up. Real work uses the selected unit's published sound power at its operating point. */
export const LINED_RETURN_POWER_DB = [66, 64, 60, 56, 52, 48, 42, 36] as const;
const SPEECH_DB = [null, 58, 61, 62, 57, 53, 48, null];
const element = (element_id: string, label: string) => ({ kind: "element", element_id, label });

function answer<D>(model: ModelState, calc: string, inputs: unknown): D {
  const r = new CalcRegistry().register(ductAcoustics).register(roomCrosstalk).run({ calc, inputs, model });
  if (!r.ok) throw new Error(`M-405 ${calc}: ${r.reason}`);
  return r.run.detail as D;
}

/** What the sheet prints, read from the ducts drawn on it. */
export function linedReturnSound(model: ModelState): { readonly elbow: DuctAcousticsDetail; readonly noise: DuctAcousticsDetail; readonly talk: RoomCrosstalkDetail } {
  const a = [element("m405-a-s1", "Riser"), element("m405-a-f1", "90° elbow"), element("m405-a-s2", "Level leg")];
  const b = [element("m405-b-s2", "Level leg"), element("m405-b-f1", "90° elbow"), element("m405-b-s1", "Riser")];
  const clear = NECK_IN - 2;
  return {
    elbow: answer(model, "mech.duct_acoustics", { path: a }),
    noise: answer(model, "mech.duct_acoustics", {
      sources: [{ name: "Ceiling unit", power_db: LINED_RETURN_POWER_DB, source: MADE_UP, path: [...a].reverse() }],
      room: { distance_ft: 6, surfaces: office },
      target: { nc: 45, source: MADE_UP },
    }),
    talk: answer(model, "mech.room_crosstalk", {
      from: { name: "Office A", level_db: SPEECH_DB, source: MADE_UP, opening_ft2: (clear * clear) / 144 },
      path: [
        ...a,
        {
          kind: "plenum", label: "Ceiling space", outlet_width_in: clear, outlet_height_in: clear, distance_ft: OFFICES[1].at - OFFICES[0].at - 2 * LEG_RUN_FT, angle_deg: 0,
          surfaces: [surface("Back of tile", 400, [0.3, 0.3, 0.5, 0.6, 0.6, 0.6]), surface("Deck above", 400, [0.02, 0.02, 0.03, 0.03, 0.04, 0.05])],
        },
        ...b,
      ],
      to: { name: "Office B", distance_ft: 6, surfaces: office },
    }),
  };
}

/** A table of octave bands drawn on the sheet: a heading per band and a row per result. */
function bandTable(at: { readonly x: number; readonly y: number }, rows: readonly { readonly label: string; readonly values: BandValues; readonly rule?: boolean }[]): Command[] {
  const LABEL = 112;
  const COL = 24;
  const ROW = 10;
  const width = LABEL + COL * OCTAVE_BANDS_HZ.length;
  const height = ROW * (rows.length + 1);
  const id = (key: string) => `m405-table-${key}`;
  const cell = (key: string, left: number, row: number, text: string): Command => ({
    type: "add_drawing_item", itemId: id(key), ownerId: LINED_RETURN_SHEET, shape: "text", points: [{ x: at.x + left + 2, y: at.y + ROW * row + 6.6 }], text, textSize: 3.2,
  });
  const rule = (key: string, a: readonly [number, number], b: readonly [number, number], weight: "thin" | "medium"): Command => ({
    type: "add_drawing_item", itemId: id(key), ownerId: LINED_RETURN_SHEET, shape: "line", points: [pt(at.x + a[0], at.y + a[1]), pt(at.x + b[0], at.y + b[1])], lineStyle: { weight },
  });
  return [
    { type: "add_drawing_item", itemId: id("frame"), ownerId: LINED_RETURN_SHEET, shape: "rect", points: [at, pt(at.x + width, at.y + height)], lineStyle: { weight: "medium" } },
    cell("head", 0, 0, "OCTAVE BAND, HZ"),
    ...OCTAVE_BANDS_HZ.map((hz, b) => cell(`head-${hz}`, LABEL + COL * b, 0, String(hz))),
    ...OCTAVE_BANDS_HZ.map((hz, b) => rule(`col-${hz}`, [LABEL + COL * b, 0], [LABEL + COL * b, height], "thin")),
    ...rows.flatMap((r, i): Command[] => [
      rule(`row-${i}`, [0, ROW * (i + 1)], [width, ROW * (i + 1)], i === 0 || r.rule ? "medium" : "thin"),
      cell(`row-${i}-label`, 0, i + 1, r.label),
      ...OCTAVE_BANDS_HZ.map((hz, b) => {
        const v = r.values[b] ?? null;
        return cell(`row-${i}-${hz}`, LABEL + COL * b, i + 1, v === null ? "–" : v.toFixed(1));
      }),
    ]),
  ];
}

/** M-405: the section and plan of the pair, a band table and notes, every number from the live calcs. Run after `showcaseLinedReturnRuns`. */
export function showcaseLinedReturnSheet(model: ModelState): readonly Command[] {
  const groupId = LINED_RETURN_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "part" || el.kind === "run_segment" || el.kind === "run_fitting") && el.id.startsWith("m405-"))
    .map((el) => el.id);
  const { elbow, noise, talk } = linedReturnSound(model);
  const pieces = elbow.path?.pieces ?? [];
  const room = noise.room;
  if (!elbow.path || !room) throw new Error("M-405: the return elbow has no sound result");
  const props = { discipline: "mechanical" as const, groupDisplay: { [groupId]: "show" as const }, showLineCodes: false };
  // Section x runs along the cut from its start, 4 ft west of Office A's grille; y is the height above Level 1.
  const cutStart = 2;
  const u = (ft: number) => Math.round((ft - cutStart) * FT);
  const h = (ft: number) => Math.round(ft * FT);
  const label = (itemId: string, at: { x: number; y: number }, text: string, to?: { x: number; y: number }): Command => ({
    type: "create_text_note", itemId, ownerId: LINED_RETURN_SECTION, at, width: 60, textSize: 3, paragraphs: [{ runs: [{ text }] }],
    ...(to ? { leaders: [{ to, arrow: "filled_arrow" as const }] } : {}),
  });
  return [
    { type: "create_group", groupId, name: "M-405 Lined return elbows", description: "Two ceiling return grilles with shop-built lined elbows, shown only on M-405.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    { type: "create_sheet", sheetId: LINED_RETURN_SHEET, number: "M-405", name: "DUCT SOUND: LINED RETURN ELBOWS", discipline: "mechanical", group: "Mechanical", sortOrder: 416 },
    {
      type: "create_view", viewId: LINED_RETURN_PLAN, name: "Lined return elbows: plan", viewType: "floor_plan",
      crop: { min: pt(x(cutStart), Y0 - 3 * FT), max: pt(x(40), Y0 + 3 * FT) },
      props: { ...props, level: "Level 1", scale: 24 },
    },
    {
      type: "create_view", viewId: LINED_RETURN_SECTION, name: "Lined return elbows: section", viewType: "section",
      crop: { min: pt(0, 7 * FT), max: pt(u(40), 15.5 * FT) },
      props: { ...props, scale: 24, section: { start: pt(x(cutStart), Y0 - 2.5 * FT), end: pt(x(40), Y0 - 2.5 * FT), depthMm: 5 * FT, direction: 1, referencingViewId: LINED_RETURN_PLAN } },
    },
    label("m405-lbl-a", pt(u(13), h(8.6)), "OFFICE A CEILING"),
    label("m405-lbl-b", pt(u(24), h(8.6)), "OFFICE B CEILING"),
    label("m405-lbl-open", pt(u(17), h(15.2)), "BOTH LEGS OPEN TO THE CEILING SPACE", pt(u(OFFICES[0].at + LEG_RUN_FT), h(LEG_FT + 0.6))),
    label("m405-lbl-liner", pt(u(2.6), h(15.2)), "20 x 20 DUCT, 1 IN. LINER, 18 x 18 CLEAR", pt(u(OFFICES[0].at + 1), h(LEG_FT + 0.6))),
    { type: "place_viewport", viewportId: "vp-m405-section", sheetId: LINED_RETURN_SHEET, viewId: LINED_RETURN_SECTION, center: { x: 310, y: 130 }, scale: 24 },
    { type: "place_viewport", viewportId: "vp-m405-plan", sheetId: LINED_RETURN_SHEET, viewId: LINED_RETURN_PLAN, center: { x: 310, y: 285 }, scale: 24 },
    ...bandTable({ x: 69, y: 390 }, [
      ...pieces.map((p) => ({ label: `${p.label}, dB off`, values: p.attenuationDb })),
      { label: "One lined return, dB off", values: elbow.path.attenuationDb, rule: true },
      { label: "Ceiling unit sound power, dB (made up)", values: LINED_RETURN_POWER_DB },
      { label: "Level in Office A, 6 ft away, dB", values: room.levelDb },
      { label: "Office A to Office B, dB difference", values: talk.levelDifferenceDb, rule: true },
    ]),
    {
      type: "create_text_note",
      itemId: LINED_RETURN_NOTE,
      ownerId: LINED_RETURN_SHEET,
      at: { x: 400, y: 390 },
      width: 370,
      textSize: 3,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: WHAT A LINED RETURN ELBOW DOES FOR SOUND", bold: true }] },
        { runs: [{ text: `One lined return takes ${elbow.path.attenuationDb[1]?.toFixed(1)} dB off at 125 Hz and ${elbow.path.attenuationDb[4]?.toFixed(1)} dB at 1000 Hz. A liner does little for a low rumble and a lot for speech.` }] },
        { runs: [{ text: `With the ceiling unit's sound power, Office A is at ${room.text}, against a target of NC-${room.target?.nc}. dBA needs all eight bands and one is withheld: it is at most ${room.dbaAtMost} dBA.` }] },
        { runs: [{ text: "– means withheld. The published table for lined duct stops at 4000 Hz, and the ceiling space isn't worked out below 500 Hz for an 18 in. opening." }] },
        { runs: [{ text: `By the return openings alone the offices differ by ${talk.speechDifferenceDb} dB over 500 to 4000 Hz. That is so much that the ceiling tile and the partition carry the speech instead. It is a level difference, not an STC, which rates a partition, or a CAC, which rates a ceiling.` }] },
        { runs: [{ text: "Method: UFC 3-450-01 (2022) Appendix C for duct, elbows and rooms; NASA SP-5108 (1981) for the ceiling space. An engineering estimate, not a measurement or a rating." }] },
        { runs: [{ text: "Sound power, speech level, absorption and target are made up. Enter the manufacturer's data and the project's criteria. The lined-return-elbow-sound example builds this from a script with mechanical.ductAcoustics and mechanical.roomCrosstalk." }] },
      ],
    },
  ];
}
