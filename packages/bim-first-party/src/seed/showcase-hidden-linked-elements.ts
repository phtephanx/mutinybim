// SPDX-License-Identifier: Apache-2.0
import { boxAabb, linkedContextOwner, linkedContextSolids, type Command, type CropBox3d, type LinkedSurfaceElement, type LinkedSurfaceSource, type ReferenceDisplay } from "@permitzip/bim-kernel";
import { LINKED_ROOMS_SHOWCASE_SOURCE } from "./showcase-linked-rooms";

/**
 * G-918: one linked element hidden in a view, by its IFC GlobalId, while the
 * rest of its category still draws. Today's case: an architect's file still
 * carries a superseded object (an old rooftop unit modelled as an
 * IfcBuildingElementProxy, say) beside trees, trim and gutters of the same
 * category, so hiding the category hides them all.
 *
 * The linked file is G-913's `scripts/bim/rooms.ifc` (link `showcase-rooms`):
 * two classrooms, each with an exterior wall of the same type. The sheet
 * holds two printed 3D views of it from the south-west: as linked, and with
 * the Classroom's exterior wall hidden by GlobalId. The Art Room's exterior
 * wall, the same IFC category and type, still prints. The table beside them
 * is worked by the kernel's own filter (`linkedContextSolids`), the one the
 * print uses, from the host's index of the file that G-913 carries.
 *
 * The pictures draw the linked file where the host links it (the
 * `showcase-ifc` MCP server, `documents.renderSheet(ctx, "G-918")`); the
 * live canvas and printed plans hide the same element by the same GlobalId.
 */
const SHEET = "sheet-g918-hidden-linked-elements";
const BOTH = "view-g918-linked-walls-both";
const ONE_HIDDEN = "view-g918-linked-wall-hidden";
const TABLE = "view-g918-linked-walls-table";
export const HIDDEN_LINKED_SHOWCASE_SHEET = SHEET;
export const HIDDEN_LINKED_SHOWCASE_VIEWS = { both: BOTH, oneHidden: ONE_HIDDEN, table: TABLE } as const;
/** The linked model and the element G-918 hides: the Classroom's exterior wall in rooms.ifc. */
export const HIDDEN_LINKED_SHOWCASE_LINK = LINKED_ROOMS_SHOWCASE_SOURCE.linkId ?? LINKED_ROOMS_SHOWCASE_SOURCE.modelId;
export const HIDDEN_LINKED_SHOWCASE_GLOBAL_ID = "200000000000000000000E";
/** The neighbour of the same category and type that still draws: the Art Room's exterior wall. */
export const HIDDEN_LINKED_SHOWCASE_NEIGHBOUR = "200000000000000000000f";

/** Both classrooms, from just under their slabs to just over their walls, in model mm. */
const CROP: CropBox3d = { center: { x: -53_000, y: 62_850, z: 1_400 }, halfSize: { x: 7_600, y: 3_600, z: 1_800 }, rotationDeg: 0 };
const SHOWN: ReferenceDisplay = { visible: true, halftone: true };
const ONE_WALL_HIDDEN: ReferenceDisplay = { ...SHOWN, hiddenElements: [HIDDEN_LINKED_SHOWCASE_GLOBAL_ID] };

/** The table's rows: every linked wall, and whether each view prints it (the kernel's own filter). */
export function showcaseHiddenLinkedRows(source: LinkedSurfaceSource = LINKED_ROOMS_SHOWCASE_SOURCE): Record<string, string>[] {
  const bounds = boxAabb(CROP);
  const printed = (display: ReferenceDisplay) => {
    const owners = new Set(linkedContextSolids([source], { props: { references: { [HIDDEN_LINKED_SHOWCASE_LINK]: display } } }, bounds).map((s) => s.owner));
    return (el: LinkedSurfaceElement) => owners.has(linkedContextOwner(source, el));
  };
  const both = printed(SHOWN);
  const oneHidden = printed(ONE_WALL_HIDDEN);
  return source.elements
    .filter((el) => el.ifcClass === "IFCWALL")
    .map((el) => ({
      name: el.name,
      globalId: el.globalId,
      type: el.typeName ?? "",
      both: both(el) ? "Prints" : "Left out",
      oneHidden: oneHidden(el) ? "Prints" : "Hidden by GlobalId",
    }));
}

const COLUMNS = [
  { key: "name", label: "WALL IN THE FILE" },
  { key: "globalId", label: "IFC GLOBALID" },
  { key: "type", label: "TYPE" },
  { key: "both", label: "VIEW 1: AS LINKED" },
  { key: "oneHidden", label: "VIEW 2: ONE WALL HIDDEN" },
];

/** Sheet G-918: two printed 3D views of the linked rooms and the table of what each prints. */
export function showcaseHiddenLinkedElementsSheet(): Command[] {
  const view = (viewId: string, name: string, display: ReferenceDisplay): Command => ({
    type: "create_3d_view", viewId, name, cropBox: CROP, lookFrom: "south_west", projection: "orthographic", showCropBox: false,
    references: { [HIDDEN_LINKED_SHOWCASE_LINK]: display },
  });
  return [
    view(BOTH, "Linked classrooms as linked", SHOWN),
    view(ONE_HIDDEN, "Linked classrooms, superseded wall hidden", ONE_WALL_HIDDEN),
    { type: "set_view_properties", viewId: BOTH, props: { discipline: "architecture", detailLevel: "fine" } },
    { type: "set_view_properties", viewId: ONE_HIDDEN, props: { discipline: "architecture", detailLevel: "fine" } },
    {
      type: "create_view", viewId: TABLE, name: "Linked walls: what each view prints", viewType: "schedule",
      props: {
        discipline: "architecture",
        scheduleV2: {
          name: "Linked walls: what each view prints",
          source: { kind: "static", columns: COLUMNS.map((c) => ({ ...c })), rows: showcaseHiddenLinkedRows() },
          columns: COLUMNS.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.2, emptyText: "—" },
          footerNotes: [
            "Worked by the filter the print uses. Both exterior walls are IFCWALL of the same type: only the one named by GlobalId is left out.",
          ],
        },
      },
    },
    { type: "create_sheet", sheetId: SHEET, number: "G-918", name: "ONE LINKED ELEMENT HIDDEN", discipline: "general", group: "General", sortOrder: 918, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g918-hidden-linked-elements", ownerId: SHEET, at: { x: 19, y: 21 }, width: 318, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: HIDE ONE LINKED ELEMENT IN A VIEW, BY ITS IFC GLOBALID", bold: true }] },
        { runs: [{ text: "An architect's file can still carry superseded objects, such as an old rooftop unit modelled as a proxy at a location it no longer has. Hiding the whole IFC category would also hide the trees, trim and gutters modelled the same way. A view can hide that one element instead: its 3D canvas, its printed plans, sections and 3D views, and renderView and renderSheet all leave it out." }] },
        { runs: [{ text: "Here the linked rooms.ifc (G-913) prints twice. View 2 hides the Classroom's exterior wall by its GlobalId; the Art Room's exterior wall, the same IFC category and type, still prints. Right-click a linked element in 3D or on a floor plan, then Hide in this view, saves the same record; Show all on the linked model's card, or Show beside it in View properties > Hidden linked elements, brings it back." }] },
        { runs: [{ text: `Script: documents.hideLinkedElements(ctx, view, { link: "${HIDDEN_LINKED_SHOWCASE_LINK}", globalIds: ["${HIDDEN_LINKED_SHOWCASE_GLOBAL_ID}"] }); documents.showLinkedElements brings it back. See the hide-linked-elements example.` }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g918-linked-walls-both", sheetId: SHEET, viewId: BOTH, center: { x: 94, y: 118 }, scale: 110 },
    { type: "place_viewport", viewportId: "vp-g918-linked-wall-hidden", sheetId: SHEET, viewId: ONE_HIDDEN, center: { x: 258, y: 118 }, scale: 110 },
    { type: "place_viewport", viewportId: "vp-g918-linked-walls-table", sheetId: SHEET, viewId: TABLE, center: { x: 180, y: 222 }, title: "none" },
  ];
}
