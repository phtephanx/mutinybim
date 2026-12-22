// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { CREATE_FEATURE_LINE, IMPORT_LANDXML_SURFACES } from "@permitzip/bim-pack-civil";

// C-107 is a separate test pad east of the campus. Both lanes start flat,
// then rise 6% (north) and 12% (south) from easting 600 m. LandXML is N,E,Z.
const ramp = `<LandXML version="1.2"><Units><Metric linearUnit="meter"/></Units>
<Surfaces><Surface name="C107 Ramp"><Definition surfType="TIN"><Pnts>
<P id="1">391 588 0</P><P id="2">391 600 0</P><P id="3">391 612 1.44</P>
<P id="4">397 588 0</P><P id="5">397 600 0</P><P id="6">397 612 1.44</P>
<P id="7">403 588 0</P><P id="8">403 600 0</P><P id="9">403 612 0.72</P>
<P id="10">409 588 0</P><P id="11">409 600 0</P><P id="12">409 612 0.72</P>
</Pnts><Faces>
<F>1 2 5</F><F>1 5 4</F><F>2 3 6</F><F>2 6 5</F>
<F>4 5 8</F><F>4 8 7</F><F>5 6 9</F><F>5 9 8</F>
<F>7 8 11</F><F>7 11 10</F><F>8 9 12</F><F>8 12 11</F>
</Faces></Definition></Surface></Surfaces></LandXML>`;

export function showcaseSweptTerrain(): readonly Command[] {
  const groupId = "group-c107";
  const sheetId = "sheet-c107";
  const viewId = "view-c107";
  const terrain = { surfaceId: "gs-c107-ramp", maxGradePct: 10 };
  const lane = (id: string, name: string, yMm: number) => ({
    type: CREATE_FEATURE_LINE, id, name, levelId: "L1", role: "swept_path", sweptPathTerrain: terrain,
    // Keep the break in grade in the 3D path as well as the underlying TIN.
    vertices: [597000, 600000, 609000].map(xMm => ({ xMm, yMm, relativeToSurfaceId: terrain.surfaceId })),
  } as unknown as Command);
  const note = (id: string, y: number, size: number, text: string, bold = false): Command => ({
    type: "create_text_note", itemId: "c107-" + id, ownerId: sheetId, at: { x: 45, y }, width: 700,
    textSize: size, paragraphs: [{ runs: [{ text, bold }] }],
  });
  return [
    { type: "create_group", groupId, name: "C-107 Truck ramp study", defaultVisibility: "hide" },
    { type: IMPORT_LANDXML_SURFACES, landXml: ramp, levelId: "L1" } as unknown as Command,
    lane("fl-c107-a", "A  /  SU-30", 406000),
    lane("fl-c107-b", "B  /  SU-30", 394000),
    { type: "assign_elements_to_group", ids: [terrain.surfaceId, "fl-c107-a", "fl-c107-b"], groupId },
    {
      type: "create_view", viewId, name: "SU-30 ramp grades", viewType: "floor_plan",
      crop: { min: { x: 585000, y: 389000 }, max: { x: 615000, y: 411000 } },
      props: {
        discipline: "civil", level: "Level 1", scale: 60, groupDisplay: { [groupId]: "show" },
        civilSite: { mode: "grading", maskBuildingInterior: false, showLegend: false, showSweptPath: true },
      },
    },
    { type: "create_sheet", sheetId, number: "C-107", name: "TRUCK RAMP GRADES", discipline: "civil", group: "Civil", sortOrder: 57 },
    { type: "place_viewport", viewportId: "vp-c107", sheetId, viewId, center: { x: 385, y: 300 }, scale: 60, title: "none" },
    note("title", 42, 6, "SU-30   /   Which ramp exceeds the grade limit?", true),
    note("limit", 62, 4, `Project input   /   ${terrain.maxGradePct}% maximum grade for this synthetic study. No code limit assumed.`, true),
    note("route", 78, 3.5, "Both routes run east from the flat approach. Station zero is the starting front axle. The heavy outline shows the first conflict or the final pose."),
    note("method", 510, 3.5, "Grade is the rise between axles divided by the wheelbase. The marker identifies the first failing sample. Short features can fall between samples."),
    note("replay", 527, 3.5, "Grade only   /   Run civil-swept-terrain on Showcase to compare both SU-30 routes and a read-time custom truck on route B. Saved lines are unchanged."),
    ...clearanceCases(),
  ];
}

// Four independent TIN strips. Local x=0 is the initial front axle. Place
// breaks at the SU-30 front axle, wheelbase midpoint and rear axle in metres.
function clearanceCases(): readonly Command[] {
  const groupId = "group-c108", viewId = "view-c108", sheetId = "sheet-c108";
  const cases = [
    { id: "cross", label: "3% cross slope limit", east: 630, north: 406, limits: { maxCrossSlopePct: 3 },
      z: (_x: number, y: number) => 0.05 * y },
    { id: "crest", label: "250 mm clearance", east: 652, north: 406, limits: { groundClearanceMm: 250 },
      z: (x: number) => -0.10 * Math.abs(x + 3.048) },
    { id: "front", label: "5 deg approach", east: 630, north: 394, limits: { approachAngleDeg: 5 },
      z: (x: number) => 0.20 * Math.max(x, 0) },
    { id: "rear", label: "5 deg departure", east: 652, north: 394, limits: { departureAngleDeg: 5 },
      z: (x: number) => 0.20 * Math.max(-x - 6.096, 0) },
  ];
  const xs = [-9, -6.096, -3.048, 0, 6];
  const surfaces = cases.map(({ id, east, north, z }) => {
    const points = xs.flatMap((x, i) => [-1.5, 1.5].map((y, j) =>
      `<P id="${2 * i + j + 1}">${north + y} ${east + x} ${z(x, y)}</P>`));
    const faces = xs.slice(1).map((_, i) => {
      const a = 2 * i + 1;
      return `<F>${a} ${a + 2} ${a + 3}</F><F>${a} ${a + 3} ${a + 1}</F>`;
    });
    return `<Surface name="C108 ${id}"><Definition surfType="TIN"><Pnts>${points.join("")}</Pnts><Faces>${faces.join("")}</Faces></Definition></Surface>`;
  });
  const landXml = `<LandXML version="1.2"><Units><Metric linearUnit="meter"/></Units><Surfaces>${surfaces.join("")}</Surfaces></LandXML>`;
  const lines = cases.map(({ id, label, east, north, limits }) => ({
    type: CREATE_FEATURE_LINE, id: "fl-c108-" + id, name: "SU-30  /  " + label, levelId: "L1", role: "swept_path",
    sweptPathTerrain: { surfaceId: "gs-c108-" + id, ...limits },
    vertices: [east, east + 3].map(x => ({ xMm: x * 1000, yMm: north * 1000, relativeToSurfaceId: "gs-c108-" + id })),
  } as unknown as Command));
  const note = (id: string, y: number, text: string, title = false): Command => ({
    type: "create_text_note", itemId: "c108-" + id, ownerId: sheetId, at: { x: 45, y }, width: 700,
    textSize: title ? 6 : 4, paragraphs: [{ runs: [{ text, bold: title }] }],
  });
  return [
    { type: "create_group", groupId, name: "C-108 Truck clearance cases", defaultVisibility: "hide" },
    { type: IMPORT_LANDXML_SURFACES, landXml, levelId: "L1" } as unknown as Command,
    ...lines,
    { type: "assign_elements_to_group", ids: cases.flatMap(({ id }) => ["gs-c108-" + id, "fl-c108-" + id]), groupId },
    { type: "create_view", viewId, name: "SU-30 terrain clearance", viewType: "floor_plan",
      crop: { min: { x: 617000, y: 389000 }, max: { x: 661000, y: 411000 } },
      props: {
        discipline: "civil", level: "Level 1", scale: 65, groupDisplay: { [groupId]: "show" },
        civilSite: { mode: "grading", maskBuildingInterior: false, showLegend: false, showSweptPath: true },
      },
    },
    { type: "create_sheet", sheetId, number: "C-108", name: "TRUCK CLEARANCE STUDIES", discipline: "civil", group: "Civil", sortOrder: 58 },
    { type: "place_viewport", viewportId: "vp-c108", sheetId, viewId, center: { x: 385, y: 300 }, scale: 65, title: "none" },
    note("title", 42, "SU-30   /   Four ways the ground can interfere", true),
    note("top", 65, "Top row   /   A 5% cross slope exceeds the 3% input. The crest rises 304.8 mm above the axle chord against 250 mm of clearance."),
    note("bottom", 84, "Bottom row   /   A 20% slope beyond each end of the vehicle tests the front and rear overhangs independently."),
    note("scope", 510, "Synthetic inputs only. Each case checks one limit, starting at the front axle at station zero. The heavy outline shows the first conflict."),
    note("replay", 528, "Run civil-swept-terrain on Showcase for sampled margins. Verify actual vehicle limits and intervening ground before design use."),
  ];
}
