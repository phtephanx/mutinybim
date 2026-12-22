// SPDX-License-Identifier: Apache-2.0
import { quantityValues, type Command } from "@permitzip/bim-kernel";

/**
 * S-509: the compact structural annotation on one framing plan.
 *
 * Four W-section beams span 30 ft between steel columns on pad footings, drawn with the compact beam key:
 * - G-1: W18X35, a 3/4 in. camber, 24 studs, a typed 65 KSI grade note, reactions of 15 and 12.5 kips,
 *   moment connections at both ends;
 * - G-2: W16X26 with a stored camber of 0 (known, and printing nothing), reactions of 8 and 9 kips, at the reference TOS,
 *   a moment connection at its start only;
 * - G-3: W16X26, 6 in. below the reference TOS (`[-6"]`), reactions of 11 and 11 kips, a moment connection at its end only;
 * - G-4: W14X22 at the reference TOS with nothing else entered: its key is the section alone, and no triangle.
 * The reference TOS marker states Level 2's top of steel; a spot elevation is attached to G-3 and reads its elevation from the beam.
 * Columns C-1 and C-3 print their mark, section, base plate and the footing under them with its size and top of footing.
 *
 * Every number here is a sample entered by hand to show the notation, not the result of an analysis or a design.
 * Synthetic, far outside the campus, in its own group shown only on S-509.
 */

const FT = 304.8;
const IN = 25.4;
const KIP = 4448.2216152605;
const X0 = 330_000;
const Y0 = 470_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const STRUCTURAL_ANNOTATION_GROUP = "group-s509-annotation";
export const EXCLUDE_STRUCTURAL_ANNOTATION = { path: "group_id", op: "not_equals", value: STRUCTURAL_ANNOTATION_GROUP } as const;
export const STRUCTURAL_ANNOTATION_SHEET = "sheet-s509";
export const STRUCTURAL_ANNOTATION_PLAN_VIEW = "view-s509-plan";
export const STRUCTURAL_ANNOTATION_REFERENCE_ID = "tos-s509";
export const STRUCTURAL_ANNOTATION_SPOT_ID = "spot-s509-g3";
export const STRUCTURAL_ANNOTATION_BEAMS = { "G-1": "s509-g1", "G-2": "s509-g2", "G-3": "s509-g3", "G-4": "s509-g4" } as const;
export const STRUCTURAL_ANNOTATION_COLUMNS = ["s509-c1", "s509-c2", "s509-c3", "s509-c4", "s509-c5", "s509-c6", "s509-c7", "s509-c8"] as const;
export const STRUCTURAL_ANNOTATION_FOOTINGS = ["s509-f1", "s509-f2", "s509-f3", "s509-f4", "s509-f5", "s509-f6", "s509-f7", "s509-f8"] as const;

const SPAN_FT = 30;
const ROWS_FT = [0, 10, 20, 30] as const;
const SAMPLE_SOURCE = "Showcase sample entered by hand";

interface BeamSample {
  readonly mark: keyof typeof STRUCTURAL_ANNOTATION_BEAMS;
  readonly section: string;
  readonly topOffsetIn: number;
  readonly values: Readonly<Record<string, string | number>>;
}

const BEAMS: readonly BeamSample[] = [
  { mark: "G-1", section: "W18X35", topOffsetIn: 0, values: { ...quantityValues("struct.camber", 0.75 * IN, "mm"), "struct.stud_count": 24, "struct.grade_note": "65 KSI", "struct.reaction_start": 15 * KIP, "struct.reaction_end": 12.5 * KIP, "struct.reaction_source": SAMPLE_SOURCE, "struct.connection_start": "moment", "struct.connection_end": "moment" } },
  { mark: "G-2", section: "W16X26", topOffsetIn: 0, values: { ...quantityValues("struct.camber", 0, "mm"), "struct.reaction_start": 8 * KIP, "struct.reaction_end": 9 * KIP, "struct.reaction_source": SAMPLE_SOURCE, "struct.connection_start": "moment", "struct.connection_end": "shear" } },
  { mark: "G-3", section: "W16X26", topOffsetIn: -6, values: { "struct.reaction_start": 11 * KIP, "struct.reaction_end": 11 * KIP, "struct.reaction_source": SAMPLE_SOURCE, "struct.connection_start": "shear", "struct.connection_end": "moment" } },
  { mark: "G-4", section: "W14X22", topOffsetIn: 0, values: {} },
];

/** The framing: beams, columns and footings, all in the S-509 group. */
export function showcaseStructuralAnnotationMembers(): readonly Command[] {
  const out: Command[] = [];
  BEAMS.forEach((b, row) => {
    const y = ROWS_FT[row];
    if (y === undefined) throw new Error(`S-509: missing row for ${b.mark}`);
    out.push({
      type: "create_element", elementId: STRUCTURAL_ANNOTATION_BEAMS[b.mark], levelId: "L2", kind: "beam", classId: "struct.beam_steel", label: b.section,
      placement: { kind: "line", start: at(0, y), end: at(SPAN_FT, y) }, baseOffsetMm: Math.round(b.topOffsetIn * IN),
      values: { mark: b.mark, "struct.section": b.section, ...b.values },
    });
  });
  let n = 0;
  for (const y of ROWS_FT) {
    for (const x of [0, SPAN_FT]) {
      const i = n++;
      const column = STRUCTURAL_ANNOTATION_COLUMNS[i];
      const footing = STRUCTURAL_ANNOTATION_FOOTINGS[i];
      if (!column || !footing) throw new Error(`S-509: missing column or footing at support ${i + 1}`);
      out.push({
        type: "create_element", elementId: footing, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad",
        placement: { kind: "point", position: at(x, y) }, baseOffsetMm: 0, size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: `F${i + 1}` },
      });
      // Two columns carry the typed base plate; the rest print mark, section and footing only.
      const plate: Record<string, string> = i === 0 ? { "struct.base_plate": "BP1", "struct.base_plate_size": 'PL 14"X14"X1"' } : i === 4 ? { "struct.base_plate": "BP2", "struct.base_plate_size": 'PL 12"X12"X1"', "struct.grade_note": "65 KSI" } : {};
      out.push({
        type: "create_element", elementId: column, levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel",
        placement: { kind: "point", position: at(x, y) }, size: { widthMm: 8 * IN, depthMm: 8 * IN }, topLevelId: "ROOF", topOffsetMm: 0,
        values: { mark: `C-${i + 1}`, "struct.section": "W8X31", ...plate },
      });
    }
  }
  return out;
}

/** The plan view, the reference TOS, the spot elevation and sheet S-509. Run after the members. */
export function showcaseStructuralAnnotationSheet(): readonly Command[] {
  const ids = [...Object.values(STRUCTURAL_ANNOTATION_BEAMS), ...STRUCTURAL_ANNOTATION_COLUMNS, ...STRUCTURAL_ANNOTATION_FOOTINGS];
  const show = { [STRUCTURAL_ANNOTATION_GROUP]: "show" as const };
  return [
    { type: "create_group", groupId: STRUCTURAL_ANNOTATION_GROUP, name: "S-509 Structural annotation", description: "A framing plan with the compact structural annotation, shown only on S-509.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: STRUCTURAL_ANNOTATION_GROUP },
    {
      type: "create_view", viewId: STRUCTURAL_ANNOTATION_PLAN_VIEW, name: "Structural annotation framing plan", viewType: "floor_plan",
      crop: { min: at(-9, -8), max: at(SPAN_FT + 12, 38) },
      props: {
        level: "Level 2", scale: 96, discipline: "structure", groupDisplay: show,
        structuralAnnotation: { notation: "compact", references: [{ id: STRUCTURAL_ANNOTATION_REFERENCE_ID, at: at(-6, -5), levelId: "L2", offsetMm: 0, label: "Typical TOS" }] },
      },
    },
    {
      type: "add_drawing_item", itemId: STRUCTURAL_ANNOTATION_SPOT_ID, ownerId: STRUCTURAL_ANNOTATION_PLAN_VIEW, shape: "dimension",
      points: [at(SPAN_FT / 2, 20), at(SPAN_FT / 2 + 9, 23)],
      dim: { kind: "spot_elevation", offsetMm: 0, refs: [{ elementId: STRUCTURAL_ANNOTATION_BEAMS["G-3"], anchor: "mid" }], style: { units: "ft", roundTo: 0.01, textSizeMm: 2.0 } },
    },
    { type: "create_sheet", sheetId: STRUCTURAL_ANNOTATION_SHEET, number: "S-509", name: "COMPACT STRUCTURAL ANNOTATION", discipline: "structure", group: "Structural", sortOrder: 361.9 },
    { type: "place_viewport", viewportId: "vp-s509-plan", sheetId: STRUCTURAL_ANNOTATION_SHEET, viewId: STRUCTURAL_ANNOTATION_PLAN_VIEW, center: { x: 250, y: 260 } },
    {
      type: "create_text_note", itemId: "note-s509-basis", ownerId: STRUCTURAL_ANNOTATION_SHEET, at: { x: 450, y: 440 }, width: 250, textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "READING THE KEY", bold: true }] },
        { runs: [{ text: "1. EACH BEAM: SECTION, STUDS, CAMBER ABOVE; THE REACTION IN KIPS AT EACH END; [OFFSET FROM THE REFERENCE TOS] AND [GRADE NOTE] BELOW." }] },
        { runs: [{ text: "2. G-2 HAS A STORED CAMBER OF 0: IT IS KNOWN AND PRINTS NOTHING. G-4 HAS NO VALUES ENTERED, SO ITS KEY IS THE SECTION ALONE." }] },
        { runs: [{ text: "3. A FILLED TRIANGLE MARKS A BEAM END SET TO A MOMENT CONNECTION: G-1 BOTH ENDS, G-2 START, G-3 END, G-4 NONE." }] },
        { runs: [{ text: "4. REACTIONS, STUDS AND GRADE NOTES ARE SAMPLES ENTERED BY HAND TO SHOW THE NOTATION. NOTHING HERE IS CALCULATED OR SIZED." }] },
      ],
    },
  ];
}
