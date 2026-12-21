// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { SHOWCASE_PRESENTATION_RENDER_DUSK_PNG } from "./showcase-presentation-render-dusk-png";
import { SHOWCASE_PRESENTATION_RENDER_PNG } from "./showcase-presentation-render-png";

/**
 * G-029: final stills a script made. `rendering.renderStill` asked the
 * server to path trace the campus hero view from the saved model; the PNG came
 * back as an export file row (like a GLB) and is placed here as a sheet
 * picture, with the call, its quality tier and its limits beside it. A second
 * still renders the A-1102 amenity deck at dusk, where the glowing lights
 * (emissive materials) draw bright and light the deck. Each picture is its
 * file, unchanged (`showcase-presentation-render-png.ts`,
 * `showcase-presentation-render-dusk-png.ts`).
 */
export const PRESENTATION_RENDER_SHEET = "sheet-g029-render";
export const PRESENTATION_RENDER_IMAGE = "img-g029-hero-render";
export const PRESENTATION_RENDER_DUSK_IMAGE = "img-g029-dusk-render";

export function showcasePresentationRenderSheet(): readonly Command[] {
  const p = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  return [
    { type: "create_sheet", sheetId: PRESENTATION_RENDER_SHEET, number: "G-029", name: "PRESENTATION RENDER FROM A SCRIPT", discipline: "general", group: "Presentation", sortOrder: 816 },
    // 480 x 270 px at 16:9: 576 mm wide by 324 mm tall, top-left at (40, 40).
    {
      type: "add_drawing_item",
      itemId: PRESENTATION_RENDER_IMAGE,
      ownerId: PRESENTATION_RENDER_SHEET,
      shape: "figure",
      points: [{ x: 40, y: 40 }, { x: 616, y: 364 }],
      figure: { kind: "image", image: { uri: SHOWCASE_PRESENTATION_RENDER_PNG, name: "Campus hero, path traced on the server", mime: "image/png" } },
    },
    {
      type: "create_text_note", itemId: "note-g029-caption", ownerId: PRESENTATION_RENDER_SHEET, at: { x: 40, y: 372 }, width: 576, textSize: 2.8,
      paragraphs: [p("CAMPUS HERO (view-3d-hero): 480 x 270 px, 128 samples per pixel, 2 bounces, the view's own sun (13:30 on June 21 at the site). Rendered from the Showcase model before this sheet was added.")],
    },
    // The same 480 x 270 px at 320 x 180 mm, below the hero, with its caption beside it.
    {
      type: "add_drawing_item",
      itemId: PRESENTATION_RENDER_DUSK_IMAGE,
      ownerId: PRESENTATION_RENDER_SHEET,
      shape: "figure",
      points: [{ x: 40, y: 400 }, { x: 360, y: 580 }],
      figure: { kind: "image", image: { uri: SHOWCASE_PRESENTATION_RENDER_DUSK_PNG, name: "Amenity deck at dusk, path traced on the server", mime: "image/png" } },
    },
    {
      type: "create_text_note", itemId: "note-g029-dusk-caption", ownerId: PRESENTATION_RENDER_SHEET, at: { x: 376, y: 400 }, width: 240, textSize: 2.8,
      paragraphs: [
        p("AMENITY DECK AT DUSK (A-1102, view-a1102-landscape-3d)", true),
        p(""),
        p("480 x 270 px, 256 samples per pixel, 2 bounces, the dusk preset at +1 stop."),
        p('rendering.renderStill(ctx, { view: "view-a1102-landscape-3d", width: 480, height: 270, samples: 256, exposure: 1 })'),
        p("The uplights, string-light bulbs, pool light and fire pit glow by their emissive materials (rendering.materials(ctx, { emissive: true })): each draws at its colour times its intensity, as the 3D viewer shows it, and lights what it faces. The deck, bench and palms take their warm light."),
        p(""),
        p("The render ran past 40 s, so bim_run_script answered pending with its progress; the same call again returned this file."),
      ],
    },
    {
      type: "create_text_note", itemId: "note-g029-about", ownerId: PRESENTATION_RENDER_SHEET, at: { x: 640, y: 40 }, width: 150, textSize: 3.2,
      paragraphs: [
        p("PRESENTATION RENDER  •  MADE BY A SCRIPT", true),
        p(""),
        p("THE CALL", true),
        p('rendering.renderStill(ctx, { view: "view-3d-hero", width: 480, height: 270, samples: 128, bounces: 2 })'),
        p(""),
        p("HOW IT WORKS", true),
        p("• The script only asks. Once the run (or the approved edit) is saved, the server path traces that saved revision in a render job with its own memory and time limits, and returns the PNG as an export file row: a download link on a hosted server, a file path on your own computer."),
        p("• The render's threads run at the server's lowest processor priority, so other people's runs stay quick. When the server gives a render less than half the processor time its threads ask (a busy or throttled machine), its warnings say so, with trace_cpu_ms in its metadata."),
        p("• A hosted server may send its renders to a render machine of its own: the same render job, the same file byte for byte, and the editor never waits on a render. When that machine is busy or out of reach, the render is refused in words."),
        p("• Modeled parts are traced from their solids, as the 3D viewer draws them, on whichever machine renders. If the solid geometry engine can't load there, the file's warnings say so."),
        p("• rendering.renderFlythrough renders a camera path the same way, as a ZIP of numbered PNG frames with flythrough.json and an ffmpeg line for video. The server has no video encoder, so it writes no MP4 or WebM."),
        p(""),
        p("QUALITY: CPU PATH TRACED", true),
        p("• Sun and sky light, soft sun shadows, diffuse and metallic surfaces, indirect light. Glowing (emissive) materials draw bright and light the scene, so a dusk or night still shows its lights. A fixture lights only through an emissive material (its photometry is not traced); no textures or refraction."),
        p("• A render still running after 40 s answers pending, with progress for a client that asks; the same call again reads the file."),
        p(""),
        p("LIMITS (REFUSED IN WORDS, NOTHING RENDERED)", true),
        p("• Still: 2,560 px a side, 2560 x 1440 in all, 256 samples, 6 bounces, 66.4 million pixel samples."),
        p("• Flythrough: 1280 x 720 frames, 32 samples, 30 fps, 30 s, 360 frames."),
        p("• Each job: 180 s, 3 million triangles, 2 renders a run."),
        p(""),
        p("TRY IT", true),
        p('bim_script_reference({ example: "presentation-render" }), or npm run example -- presentation-render.'),
      ],
    },
  ];
}
