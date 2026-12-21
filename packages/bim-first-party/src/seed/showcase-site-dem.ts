// SPDX-License-Identifier: Apache-2.0
import { lineStyleFor, siteBoundingBoxWgs84, type Command } from "@permitzip/bim-kernel";
import { ingestDemGridToGradingSurface } from "@permitzip/bim-pack-civil";

// Frozen synthetic transect, independent of the aerial above it. Keep in
// step with the offline site-dem-grid example. Never call a provider here.
const ridge = [40, 42, 45, 48, 51, 49, 50, 53, 76, 66, 54, 50, 47, 43, 40, 39, 38, 39, 40, 42, 43];

export function showcaseSiteDem(): Command[] {
  const origin = { latitudeDeg: 43, longitudeDeg: -80 };
  const surface = ingestDemGridToGradingSurface({
    cols: 21, rows: 21, boundsWgs84: siteBoundingBoxWgs84(origin, 300),
    elevationsM: Array.from({ length: 21 }, (_, r) => ridge.map(z => z + (r - 10) / 10)).flat(),
    demSource: { kind: "synthetic", provider: "Synthetic ridge", resolutionM: 30, spacingM: 30 },
  }, origin, { role: "proposed" });
  if (!surface) throw new Error("C-001 needs the complete ridge fixture.");
  const ownerId = "sheet-c001";
  const item = (id: string, x: number, y: number, textSize: number, text: string, bold = false): Command => ({
    type: "create_text_note", itemId: "dem-" + id, ownerId, at: { x, y }, width: 760 - x,
    textSize, paragraphs: [{ runs: [{ text, bold }] }],
  });
  const plot = (z: number, i: number) => ({ x: 200 + i * 19.5, y: 551 - (z - 38) * 1.35 });
  const fine = ridge.map(plot);
  // Seven equally spaced samples of the same piecewise-linear profile.
  const samples = Array.from({ length: 7 }, (_, k) => {
    const i = k * 20 / 6;
    const left = ridge[Math.floor(i)]!;
    return left + (ridge[Math.ceil(i)]! - left) * (i % 1);
  });
  const coarse = samples.map((z, k) => plot(z, k * 20 / 6));
  const top = Math.max(...ridge);
  const previous = Math.max(...samples);
  return [
    item("title", 155, 57, 6, "Where does the ridge go?", true),
    item("intro", 155, 75, 4, "The synthetic ridge below demonstrates grid spacing. Its heights are independent of this aerial."),
    item("grid", 155, 91, 4, `21 × 21 samples   /   ${surface.points.length} points   /   ${surface.faces.length} triangles   /   Run site-dem-grid to build the example.`),
    item("profile", 155, 478, 4, "SYNTHETIC RIDGE    /    600 m west to east    /    Heights exaggerated", true),
    { type: "add_drawing_item", itemId: "dem-profile-fine", ownerId, shape: "polyline", points: fine, lineStyle: lineStyleFor("wide") },
    { type: "add_drawing_item", itemId: "dem-profile-coarse", ownerId, shape: "polyline", points: coarse, lineStyle: lineStyleFor("dashed") },
    item("peak", 365, 498, 3.6, `${top} m`, true),
    item("difference", 155, 567, 3.8, `Solid   /   30 m spacing, peak ${top} m.       Dashed   /   100 m spacing, peak ${previous} m.       Missed rise   /   ${top - previous} m.`),
  ];
}
