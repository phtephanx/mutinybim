/**
 * @jest-environment node
 *
 * A georeferenced site aerial: placed by its lat/lon or State Plane box at
 * its true ground size and turned with true north, stored with its credit,
 * and drawn under a floor plan (clipped to the crop, halftone, with a credit
 * line) only where the plan's `siteImagery` prop switches it on.
 */
import {
  buildSiteImageryDrapeFromGeoBounds,
  buildSiteImageryDrapeFromProjectedBounds,
  buildViewScene,
  sceneToSvg,
  siteImageryCorners,
  VIEW_SITE_IMAGERY_FEATURE,
  type ModelState,
  type SiteElement,
  type ViewElement,
} from "../src";
import { commit, FT, officeModel, tryCommit } from "./c7c-fixtures";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const ORIGIN = { latitudeDeg: 37.5407, longitudeDeg: -77.436 };
const BOX = { south: 37.539, west: -77.438, north: 37.542, east: -77.434 };

const siteOf = (m: ModelState) => Object.values(m.elements).find((e): e is SiteElement => e.kind === "site")!;
const viewOf = (m: ModelState, id: string) => m.elements[id] as ViewElement;

describe("site imagery drape builders", () => {
  it("keeps the picture's true ground size and turns it against true north", () => {
    const flat = buildSiteImageryDrapeFromGeoBounds(PNG, BOX, ORIGIN);
    const turned = buildSiteImageryDrapeFromGeoBounds(PNG, BOX, { ...ORIGIN, trueNorthDeg: 30 });
    const w = (d: typeof flat) => d.boundsMm.maxX - d.boundsMm.minX;
    const h = (d: typeof flat) => d.boundsMm.maxY - d.boundsMm.minY;
    expect(flat.rotationDeg).toBeUndefined();
    expect(turned.rotationDeg).toBeCloseTo(-30, 6);
    // Same size, not the stretched bounding box of a turned rectangle.
    expect(w(turned)).toBeCloseTo(w(flat), 0);
    expect(h(turned)).toBeCloseTo(h(flat), 0);
    // About 352 m × 333 m.
    expect(w(flat) / 1000).toBeGreaterThan(340);
    expect(w(flat) / 1000).toBeLessThan(365);
    // True north 30° clockwise of plan north: the picture's north edge leans right (east) on plan.
    const c = siteImageryCorners(turned);
    expect(c.tl.x).toBeGreaterThan(c.bl.x);
    expect(c.tl.y).toBeGreaterThan(c.bl.y);
  });

  it("maps a State Plane (ftUS) box through the site's shared coordinates", () => {
    const usFt = 1_200_000 / 3937;
    const drape = buildSiteImageryDrapeFromProjectedBounds(
      PNG,
      { minEasting: 931_100, minNorthing: 730_000, maxEasting: 933_710, maxNorthing: 732_160, unit: "ftUS" },
      { basePoint: { x: 0, y: 0 }, basePointShared: { eastWest: 932_300 * usFt, northSouth: 731_050 * usFt }, trueNorthDeg: 0 },
      { attribution: "USDA NAIP Nov 2019, public domain", license: "public-domain" },
    );
    expect(drape.boundsMm.minX).toBeCloseTo(-1200 * usFt, 0);
    expect(drape.boundsMm.maxX).toBeCloseTo(1410 * usFt, 0);
    expect(drape.boundsMm.minY).toBeCloseTo(-1050 * usFt, 0);
    expect(drape.boundsMm.maxY).toBeCloseTo(1110 * usFt, 0);
    expect(drape.attribution).toMatch(/NAIP/);
  });
});

describe("site imagery on plans", () => {
  const drape = buildSiteImageryDrapeFromGeoBounds(PNG, BOX, ORIGIN, { opacity: 0.8, attribution: "USDA NAIP 2023, public domain", capturedOn: "2023-06", license: "public-domain" });
  const crop = { min: { x: -50 * FT, y: -50 * FT }, max: { x: 150 * FT, y: 100 * FT } };
  let m = officeModel("site-imagery");
  m = commit(m, { type: "set_site_visual_context", imageryDrape: drape });
  m = commit(m, { type: "create_view", viewId: "plan-aerial", name: "Site Aerial", viewType: "floor_plan", props: { level: "Level 1", scale: 240 }, crop });
  m = commit(m, { type: "create_view", viewId: "plan-plain", name: "Site Plain", viewType: "floor_plan", props: { level: "Level 1", scale: 240 }, crop });
  m = commit(m, { type: "set_view_properties", viewId: "plan-aerial", props: { siteImagery: { show: true, opacityPct: 55.4, halftone: true } } });

  it("stores the drape's credit and the plan's setting", () => {
    expect(siteOf(m).visualContext?.imageryDrape).toMatchObject({ attribution: "USDA NAIP 2023, public domain", capturedOn: "2023-06", license: "public-domain", opacity: 0.8 });
    expect(viewOf(m, "plan-aerial").props?.siteImagery).toEqual({ show: true, opacityPct: 55, halftone: true });
  });

  it("draws the aerial under that plan only, clipped to its crop, with the credit", () => {
    const { scene } = buildViewScene(m, "plan-aerial");
    expect(scene.images).toHaveLength(1);
    const im = scene.images![0]!;
    expect(im.uri).toBe(PNG);
    expect(im.grayscale).toBe(true);
    expect(im.opacity).toBeCloseTo(0.55 * 0.8, 3);
    expect(im.clip).toHaveLength(4);
    // The picture is larger than the crop: the clip is the crop, inside the picture.
    const xs = im.clip!.map((q) => q.x);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(im.at.x);
    expect(Math.max(...xs)).toBeLessThanOrEqual(im.at.x + im.size.x);
    const credit = scene.primitives.find((p) => p.kind === "text" && p.text.startsWith("Imagery:"));
    expect(credit).toMatchObject({ text: "Imagery: USDA NAIP 2023, public domain, 2023-06", mask: true });
    const svg = sceneToSvg(scene);
    expect(svg).toContain(`href="${PNG}"`);
    expect(svg).toContain("feColorMatrix");
    expect(buildViewScene(m, "plan-plain").scene.images ?? []).toHaveLength(0);
  });

  it("turns the picture with true north", () => {
    let turned = commit(m, { type: "set_true_north", angleDeg: 20 });
    turned = commit(turned, { type: "set_site_visual_context", imageryDrape: buildSiteImageryDrapeFromGeoBounds(PNG, BOX, { ...ORIGIN, trueNorthDeg: 20 }) });
    const im = buildViewScene(turned, "plan-aerial").scene.images![0]!;
    expect(im.corners).toBeDefined();
    expect(im.corners!.tl.x).toBeGreaterThan(im.corners!.bl.x);
    expect(sceneToSvg(buildViewScene(turned, "plan-aerial").scene)).toMatch(/<image[^>]*transform="matrix\(/);
  });

  it("switches off, and refuses where it can't show or be read", () => {
    const off = commit(m, { type: "set_view_properties", viewId: "plan-aerial", props: { siteImagery: null } });
    expect(viewOf(off, "plan-aerial").props?.siteImagery).toBeUndefined();
    expect(buildViewScene(off, "plan-aerial").scene.images ?? []).toHaveLength(0);

    const rcp = tryCommit(m, { type: "create_view", viewId: "rcp-1", name: "Level 1 RCP", viewType: "ceiling_plan", props: { level: "Level 1", siteImagery: { show: true } }, crop });
    expect(rcp).toMatchObject({ ok: false, message: expect.stringContaining("floor plans only") });

    const older = tryCommit(m, { type: "set_view_properties", viewId: "plan-plain", props: { siteImagery: { show: true } } }, (f) => f !== VIEW_SITE_IMAGERY_FEATURE);
    expect(older).toMatchObject({ ok: false, message: expect.stringContaining("older version") });
  });

  it("normalizes the drape's turn and refuses an unsafe picture", () => {
    const turned = commit(m, { type: "set_site_visual_context", imageryDrape: { ...drape, rotationDeg: -350 } });
    expect(siteOf(turned).visualContext?.imageryDrape?.rotationDeg).toBeCloseTo(10, 6);
    const zero = commit(turned, { type: "set_site_visual_context", imageryDrape: { ...drape, rotationDeg: 0 } });
    expect(siteOf(zero).visualContext?.imageryDrape?.rotationDeg).toBeUndefined();
    const js = tryCommit(m, { type: "set_site_visual_context", imageryDrape: { ...drape, uri: "javascript:alert(1)" } });
    expect(js.ok).toBe(false);
  });
});
