/**
 * @jest-environment node
 *
 * Round 7 lane C: a ceiling plan draws the ceilings on its level: outline,
 * openings, the height at the middle, a cloud dashed with its role, and a
 * sloped plane's arrow with its rise. A floor plan of the same level draws
 * none of it (its cut is below the ceiling).
 *
 * Fails on the old code: the plan drawing had no `ceiling` case, so a
 * ceiling plan showed nothing of a typed ceiling.
 */
import { asElementId, buildViewPickIndex, buildViewScene, pickAt, pickInBox, planAutoPartMarks, type ModelState, type Primitive } from "../src";
import { commit, FT, officeModel, OFFICE, rect } from "./c7c-fixtures";

function texts(prims: readonly Primitive[]): string[] {
  return prims.flatMap((p) => (p.kind === "text" ? [p.text] : []));
}

function withViews(m: ModelState): ModelState {
  const crop = { min: { x: -5 * FT, y: -5 * FT }, max: { x: 45 * FT, y: 25 * FT } };
  m = commit(m, { type: "create_view", viewId: "rcp-1", name: "Level 1 RCP", viewType: "ceiling_plan", props: { level: "Level 1" }, crop });
  return commit(m, { type: "create_view", viewId: "fp-1", name: "Level 1", viewType: "floor_plan", props: { level: "Level 1" }, crop });
}

describe("c7c ceiling plans draw ceilings", () => {
  const m = withViews(
    commit(officeModel(), {
      type: "create_ceiling",
      ceilings: [
        { ceilingId: "c1", levelId: "lvl-1", spaceId: "s101", outline: OFFICE, heightMm: 9 * FT, holes: [rect(1 * FT, 1 * FT, 3 * FT, 3 * FT)] },
        { ceilingId: "cl", levelId: "lvl-1", outline: rect(25 * FT, 0, 35 * FT, 10 * FT), form: "cloud", heightMm: 10 * FT },
        { ceilingId: "sl", levelId: "lvl-1", outline: rect(25 * FT, 12 * FT, 41 * FT, 20 * FT), heightMm: 8 * FT, reference: { x: 25 * FT, y: 12 * FT }, slope: { directionDeg: 0, pitch: 0.25 } },
      ],
    }),
  );

  it("draws each ceiling's height, role and slope in the ceiling plan", () => {
    const { scene } = buildViewScene(m, "rcp-1");
    const words = texts(scene.primitives);
    expect(words).toContain("9'-0\"");
    expect(words).toContain("CLOUD 10'-0\"");
    expect(words).toContain("UP 3 IN 12");
    // The sloped plane's middle is 8 ft up its 16 ft run at 3 in 12: 8 ft + 2 ft.
    expect(words).toContain("10'-0\"");
    const dashed = scene.primitives.filter((p) => p.kind === "line" && p.dash !== undefined);
    expect(dashed.length).toBeGreaterThanOrEqual(4);
  });

  it("uses the same dashed outline and label for an open role or form, ignoring a retained grid", () => {
    const sceneFor = (mode: "form" | "role") => {
      const open = commit(m, { type: "edit_ceiling", ceilingId: "c1", [mode]: "open_to_structure", grid: { spacingXMm: 609.6, spacingYMm: 609.6 } });
      const { scene, frame } = buildViewScene(open, "rcp-1");
      const view = open.elements[asElementId("rcp-1")];
      if (view?.kind !== "view") throw new Error("Missing the ceiling plan");
      expect(planAutoPartMarks(open, view, frame).find((h) => h.partId === "c1")?.text).toBe("OPEN TO STRUCTURE");
      expect(texts(scene.primitives)).toContain("OPEN TO STRUCTURE");
      return scene.primitives;
    };
    expect(sceneFor("role")).toEqual(sceneFor("form"));
  });

  it("prints and picks the height in the model's units", () => {
    const metric = commit(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    const { scene, frame } = buildViewScene(metric, "rcp-1");
    const words = texts(scene.primitives).map((w) => w.replace(/\s/gu, " "));
    for (const label of ["2 743 mm", "CLOUD 3 048 mm"]) expect(words).toContain(label);
    expect(words.filter((w) => /\d'-\d/.test(w))).toEqual([]);
    const view = metric.elements[asElementId("rcp-1")];
    if (view?.kind !== "view") throw new Error("Missing the ceiling plan");
    expect(planAutoPartMarks(metric, view, frame).find((h) => h.partId === "cl")?.text.replace(/\s/gu, " ")).toBe("CLOUD 3 048 mm");
  });

  it("a floor plan of the same level draws none of it", () => {
    const { scene } = buildViewScene(m, "fp-1");
    const words = texts(scene.primitives);
    expect(words).not.toContain("9'-0\"");
    expect(words).not.toContain("CLOUD 10'-0\"");
  });
});

describe("hosted ceiling sections", () => {
  const model = commit(officeModel(), {
    type: "create_ceiling",
    ceilings: [{ ceilingId: "cloud", levelId: "lvl-1", spaceId: "s101", outline: rect(1000, 1000, 5000, 4000), form: "cloud", heightMm: 2600 }],
  });
  function section(y: number, viewType = "section") {
    const m = commit(model, {
      type: "create_view", viewId: "cut", name: "Cut", viewType,
      props: { section: { start: { x: -1000, y }, end: { x: 7000, y }, direction: 1, depthMm: 5000 } },
      crop: { min: { x: 0, y: 0 }, max: { x: 8000, y: 5000 } },
    });
    const view = m.elements[asElementId("cut")];
    if (view?.kind !== "view") throw new Error("Missing section");
    return buildViewPickIndex(m, view);
  }

  it("picks only the drawn span at its elevation and honors crossing and window selections", () => {
    const index = section(3000);
    for (const x of [2000, 4000, 6000]) expect(pickAt(index, { x, y: 2600 }, 0)).toContain("cloud");
    expect(pickAt(index, { x: 6001, y: 2600 }, 0)).not.toContain("cloud");
    expect(pickAt(index, { x: 4000, y: 2610 }, 9)).not.toContain("cloud");
    expect(pickAt(index, { x: 4000, y: 2610 }, 10)).toContain("cloud");
    const a = { x: 3500, y: 2500 };
    const b = { x: 4500, y: 2700 };
    expect(pickInBox(index, a, b, "crossing")).toContain("cloud");
    expect(pickInBox(index, a, b, "window")).not.toContain("cloud");
    expect(pickInBox(index, { x: 2000, y: 2500 }, { x: 6000, y: 2700 }, "window")).toContain("cloud");
    for (const other of [section(1000), section(500), section(3000, "elevation")]) expect(other.footprints.has("cloud")).toBe(false);
  });

  it("preserves gaps between separate cuts and drops cuts when the host disappears", () => {
    const index = section(3000);
    const cloud = index.model.elements[asElementId("cloud")];
    if (cloud?.kind !== "ceiling") throw new Error("Missing cloud");
    const outline = [{ x: 1000, y: 4000 }, { x: 3000, y: 1000 }, { x: 5000, y: 4000 }, { x: 3000, y: 2000 }];
    const elements = { ...index.model.elements, [cloud.id]: { ...cloud, outline } };
    const split = buildViewPickIndex({ ...index.model, elements }, index.view, index, [cloud.id]);
    for (const x of [2800, 5200]) expect(pickAt(split, { x, y: 2600 }, 0)).toContain("cloud");
    expect(pickAt(split, { x: 4000, y: 2600 }, 0)).not.toContain("cloud");
    expect(pickInBox(split, { x: 3500, y: 2500 }, { x: 4500, y: 2700 }, "crossing")).not.toContain("cloud");
    const orphan = { ...elements };
    delete orphan[asElementId("s101")];
    const updated = buildViewPickIndex({ ...index.model, elements: orphan }, index.view, split, ["s101"]);
    expect(updated.footprints.has("cloud")).toBe(false);
  });
});
