import type { Command } from "@permitzip/bim-kernel";

/** A saved discipline-specific 3D view of existing Showcase objects. */
export function showcaseStructural3dDisciplineCommands(): readonly Command[] {
  const viewId = "view-g031-structural-discipline";
  const sheetId = "sheet-g031-structural-discipline";
  return [
    {
      type: "create_3d_view",
      viewId,
      name: "G-031 Structural discipline context",
      fit: { elementIds: ["bm-rf-b2", "w-l2-para-e", "rtu-1"] },
      projection: "orthographic",
    },
    {
      type: "set_view_properties", viewId,
      props: {
        discipline: "structure",
        hiddenElementIds: ["roof-east-flat", "roof-west-shed", "deck-roof-east", "deck-roof-west"],
        categoryOverrides: { lighting_fixtures: { visible: false } },
      },
    },
    { type: "create_sheet", sheetId, number: "G-031", name: "STRUCTURAL 3D DISCIPLINE CONTEXT", discipline: "general", group: "Coordination", sortOrder: 818 },
    { type: "place_viewport", viewportId: "vp-g031-structural-discipline", sheetId, viewId, center: { x: 402, y: 286 } },
    {
      type: "create_text_note", itemId: "note-g031-structural-discipline", ownerId: sheetId,
      at: { x: 30, y: 24 }, width: 540, textSize: 3.1,
      paragraphs: [
        { runs: [{ text: "STRUCTURAL WORK IN INK  /  OTHER DISCIPLINES AS VISIBLE CONTEXT", bold: true }] },
        { runs: [{ text: "The roof, decks and lights are hidden to expose the framing. This Structural 3D view keeps the existing roof beam in ink while the architecture wall and mechanical RTU remain visible as halftone context." }] },
        { runs: [{ text: "The same discipline rule is applied by printed drawing and live 3D display. Visibility/category overrides still apply; this view does not perform a structural design check." }] },
      ],
    },
  ];
}
