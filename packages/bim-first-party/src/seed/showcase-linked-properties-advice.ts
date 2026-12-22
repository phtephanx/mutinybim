// SPDX-License-Identifier: Apache-2.0
import { ifcAuthoringTool, linkedPropertiesAdvice, type IfcAuthoringEvidence } from "@permitzip/bim-library";
import type { Command } from "@permitzip/bim-kernel";

/**
 * G-923: what the properties panel tells a person who selects an element of a linked IFC that carries no
 * properties. The advice names the program the file says wrote it, never Revit unless the file is Revit's, and is
 * neutral when the file doesn't say. Each row is worked by the IFC adapter's `ifcAuthoringTool` and
 * `linkedPropertiesAdvice`, the functions behind the panel, from what a file states: its IfcApplication's full name
 * and its FILE_NAME header.
 */
const SHEET = "sheet-g923-linked-properties-advice";
const TABLE = "view-g923-linked-properties-advice";
export const LINKED_ADVICE_SHOWCASE_SHEET = SHEET;
export const LINKED_ADVICE_SHOWCASE_TABLE = TABLE;

interface Case {
  readonly file: string;
  readonly states: string;
  readonly evidence: IfcAuthoringEvidence;
}

/** Made-up files, each stating its program a different way. */
const CASES: readonly Case[] = [
  { file: "Revit export", states: "IfcApplication 'Autodesk Revit 2024 (ENU)'", evidence: { applications: ["Autodesk Revit 2024 (ENU)"] } },
  { file: "Revit export converted before applications were kept", states: "Header originating system only: '24.1.0.0 - Exporter 24.1.0.0 - Default UI'", evidence: { originatingSystem: "24.1.0.0 - Exporter 24.1.0.0 - Default UI" } },
  { file: "revit-coordination.ifc, from another program", states: "No IfcApplication; the file's own name says Revit, its originating system 'SketchUp Pro'", evidence: { originatingSystem: "SketchUp Pro" } },
  { file: "Archicad export", states: "IfcApplication 'ARCHICAD-64'", evidence: { applications: ["ARCHICAD-64"] } },
  { file: "Tekla export", states: "IfcApplication 'Tekla Structures'", evidence: { applications: ["Tekla Structures"] } },
  { file: "rooms.ifc (G-913)", states: "IfcApplication 'Synthetic'", evidence: { applications: ["Synthetic"] } },
  { file: "Placeholder name", states: "IfcApplication 'Unknown'", evidence: { applications: ["Unknown"] } },
  { file: "Federated file", states: "IfcApplication 'Autodesk Revit 2024' and 'ARCHICAD-64'", evidence: { applications: ["Autodesk Revit 2024", "ARCHICAD-64"] } },
  { file: "File that doesn't say", states: "No IfcApplication; originating system 'none'", evidence: { originatingSystem: "none" } },
];

/** Paper widths, mm: 295 in all, inside the ANSI B drawing area (about 324 mm), long cells wrap. */
const COLUMNS = [
  { key: "file", label: "LINKED FILE", widthMm: 50 },
  { key: "states", label: "WHAT THE FILE STATES", widthMm: 70 },
  { key: "program", label: "PROGRAM NAMED", widthMm: 28 },
  { key: "title", label: "PANEL TITLE", widthMm: 42 },
  { key: "advice", label: "WHAT THE PANEL SAYS", widthMm: 105 },
];

/** The table's rows: one made-up file each, with the panel's own words for it. */
export function showcaseLinkedAdviceRows(): Record<string, string>[] {
  return CASES.map(({ file, states, evidence }) => {
    const tool = ifcAuthoringTool(evidence);
    const advice = linkedPropertiesAdvice(tool);
    return { file, states, program: tool ?? "Not stated", title: advice.title, advice: advice.body };
  });
}

/** Sheet G-923: the advice for a linked element with no properties names the program that wrote the file. */
export function showcaseLinkedPropertiesAdviceSheet(): Command[] {
  const name = "Linked element with no properties: what the panel advises";
  return [
    {
      type: "create_view", viewId: TABLE, name, viewType: "schedule",
      props: {
        discipline: "architecture",
        scheduleV2: {
          name,
          source: { kind: "static", columns: COLUMNS.map(({ key, label }) => ({ key, label })), rows: showcaseLinkedAdviceRows() },
          columns: COLUMNS.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label, widthMm: c.widthMm })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 1.6, emptyText: "—" },
          footerNotes: [
            "A known program is named the usual way; another application is quoted as the file names it. Of the header, only the originating system counts, and only for a known program.",
            "Two programs, none, or a placeholder name give the neutral advice: never Revit unless the file is Revit's.",
          ],
        },
      },
    },
    { type: "create_sheet", sheetId: SHEET, number: "G-923", name: "LINKED PROPERTIES ADVICE", discipline: "general", group: "General", sortOrder: 923, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g923-linked-properties-advice", ownerId: SHEET, at: { x: 19, y: 21 }, width: 320, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "A LINKED ELEMENT WITH NO PROPERTIES: THE ADVICE NAMES THE PROGRAM THAT WROTE THE FILE.", bold: true }] },
        { runs: [{ text: "Select an element of a linked IFC that carries no property sets. The panel asks for the file again from the program the file names (its IfcApplication, or a known program in its header), and from \"the program that made it\" when the file doesn't say. Revit's wording stays for Revit's files." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g923-linked-properties-advice", sheetId: SHEET, viewId: TABLE, center: { x: 180, y: 95 }, title: "none" },
  ];
}
