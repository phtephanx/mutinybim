/**
 * @jest-environment node
 *
 * Import score (`scoreIfcImport`): every object in a hand-written file, what
 * became of it after landing, and how its body compares with the original's.
 * Shapes come through a fake port here (boxes written by hand), so each fit is
 * proven on its own; `packages/bim-cli/__tests__/import-score.test.ts` runs the
 * real engine. Negative controls: a material named like a GlobalId and a
 * spatial zone are not objects; an annotation the importer skips is "never
 * mentioned"; an open mesh is "not checked", never within.
 */
import type { ModelState } from "@permitzip/bim-kernel";
import { compareIfcImportScores, isIfcImportScore, scoreIfcImport, type IfcImportScore, type IfcImportShapes, type IfcShapeMeasure } from "../src";
import { IfcText, architectureAndStructure, hostModel } from "./i9-fixtures";
import { F1, F2, LANDING, LEVELS, stairFile } from "./stair-flight-fixtures";

const box = (min: readonly [number, number, number], max: readonly [number, number, number], opts: { closed?: boolean; volumeM3?: number } = {}): IfcShapeMeasure => ({
  minMm: min,
  maxMm: max,
  volumeM3: opts.volumeM3 ?? ((max[0] - min[0]) * (max[1] - min[1]) * (max[2] - min[2])) / 1e9,
  closed: opts.closed ?? true,
  triangles: 12,
});
const shift = (m: IfcShapeMeasure, dz: number): IfcShapeMeasure => ({ ...m, minMm: [m.minMm[0], m.minMm[1], m.minMm[2] + dz], maxMm: [m.maxMm[0], m.maxMm[1], m.maxMm[2] + dz] });

/** A fake engine: the original's meshes by GlobalId, and the native body of each record by the GlobalId it came from. */
function port(original: Readonly<Record<string, IfcShapeMeasure>>, nativeBySource: Readonly<Record<string, IfcShapeMeasure>>): IfcImportShapes {
  return {
    engine: "hand-written boxes",
    original: new Map(Object.entries(original)),
    native(model: ModelState) {
      const out = new Map<string, IfcShapeMeasure>();
      for (const el of Object.values(model.elements)) {
        const from = (Reflect.get(el, "provenance") as { readonly ifcGlobalId?: string } | undefined)?.ifcGlobalId;
        const m = from ? nativeBySource[from] : undefined;
        if (m) out.set(el.id, m);
      }
      return out;
    },
  };
}

/** A wall with a door, a slab, a column with no placement, a curtain wall with no shape, and things that are not objects or that the importer skips. */
function mixedFile() {
  const t = IfcText.start("mm");
  t.storey("Level 1", 0);
  const wall = t.wall("Level 1", "Wall A", [0, 0], 6000, 200, 3000);
  t.door("Level 1", wall, [0, 0], 1500, 900, 2100, "D-101");
  t.product("Level 1", "IFCSLAB", "Floor", [0, 0, -250], t.body([t.extrude(t.polygon([[0, 0], [6000, 0], [6000, 5000], [0, 5000]]), 250)]), ".FLOOR.");
  t.product("Level 1", "IFCCURTAINWALL", "Storefront", [0, 5000, 0], null, ".NOTDEFINED.");
  // Not objects: a material whose name is 22 GlobalId characters, and a spatial zone.
  t.add("IFCMATERIAL", "'0123456789ABCDEFabcdef',$,$");
  t.product("Level 1", "IFCSPATIALZONE", "Zone", [0, 0, 0], t.body([t.extrude(t.rect(1000, 1000), 3000)]), "$,.NOTDEFINED.");
  // Objects the importer does not read as products: an annotation (drawn) and a surface feature.
  t.product("Level 1", "IFCANNOTATION", "Note", [100, 100, 0], t.body([t.extrude(t.rect(10, 10), 1)], "Annotation", "Annotation2D"));
  t.product("Level 1", "IFCSURFACEFEATURE", "Marking", [0, 0, 0], t.body([t.extrude(t.rect(500, 100), 1)]), ".MARK.");
  // A column with no placement: the reader says so.
  const shape = t.body([t.extrude(t.rect(400, 400), 3000)]);
  const column = t.add("IFCCOLUMN", `${t.guid()},$,'C9',$,$,$,#${shape},$,.COLUMN.`);
  return { text: t.text(), wall, column };
}

const rowOf = (s: IfcImportScore, name: string) => {
  const row = s.objects.find((o) => o.name === name);
  if (!row) throw new Error(`no row named ${name}`);
  return row;
};

describe("scoreIfcImport: what became of every object", () => {
  it("uses the STEP row for every unreadable object, even when a name looks like another object's GlobalId", () => {
    const t = IfcText.start("mm");
    t.storey("Level 1", 0);
    const name = "0123456789ABCDEFabcdef";
    t.product("Level 1", "IFCANNOTATION", "Note", [100, 100, 0], null);
    const shape = t.body([t.extrude(t.rect(400, 400), 3000)]);
    for (let i = 0; i < 65; i++) t.add("IFCCOLUMN", `${t.guid()},$,'${name}',$,$,$,#${shape},$,.COLUMN.`);
    const text = t.text().replace(/IFCANNOTATION\('[^']+'/, `IFCANNOTATION('${name}'`);
    const s = scoreIfcImport(text, { fileName: "named.ifc", host: hostModel() });
    expect(rowOf(s, "Note")).toMatchObject({ globalId: name, outcome: "not_mentioned" });
    expect(s.objects.filter((o) => o.entity === "IfcColumn" && o.reason?.includes("no placement reference"))).toHaveLength(65);
  });

  it("counts things, not materials or zones, and says why each one stayed linked", () => {
    const s = scoreIfcImport(mixedFile().text, { fileName: "mixed.ifc", host: hostModel() });
    expect(s.objects.map((o) => o.entity).sort()).toEqual(["IfcAnnotation", "IfcColumn", "IfcCurtainWall", "IfcDoor", "IfcSlab", "IfcSurfaceFeature", "IfcWall"]);
    expect(s.objects.some((o) => o.globalId === "0123456789ABCDEFabcdef")).toBe(false);
    expect(rowOf(s, "Wall A")).toMatchObject({ outcome: "native", hasShape: true, drawable: null, fit: "not_measured" });
    expect(rowOf(s, "Door")).toMatchObject({ outcome: "redrawn", fit: "not_measured" });
    expect(rowOf(s, "Floor")).toMatchObject({ outcome: "native" });
    expect(rowOf(s, "Storefront")).toMatchObject({ outcome: "linked", hasShape: false, reason: expect.stringMatching(/^not read: it has no shape of its own/) });
    expect(rowOf(s, "C9")).toMatchObject({ outcome: "linked", reason: expect.stringMatching(/^not read: .*has no placement reference/) });
    expect(rowOf(s, "Note")).toMatchObject({ outcome: "not_mentioned" });
    expect(s.counts).toMatchObject({ objects: 7, drawable: null, native: 2, redrawn: 1, notMeasured: 2, redrawnNotMeasured: 1 });
    expect(s.counts.native + s.counts.redrawn + s.counts.linked + s.counts.notMentioned).toBe(s.counts.objects);
    expect(s.engine).toBeNull();
    // The importer read the zone as a product; the score says it doesn't count it.
    expect(s.notes.join(" ")).toMatch(/IfcSpatialZone/);
  });

  it("compares each native body with the original against 10 mm and 2 %", () => {
    const { text } = mixedFile();
    const wallBox = box([0, -100, 0], [6000, 100, 3000]);
    const slabBox = box([0, 0, -250], [6000, 5000, 0]);
    const doorBox = box([1050, -25, 0], [1950, 25, 2100]);
    const sources = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel() }).objects;
    const id = (name: string) => sources.find((o) => o.name === name)?.globalId ?? "";
    const score = (orig: Record<string, IfcShapeMeasure>, nat: Record<string, IfcShapeMeasure>) => scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel(), shapes: port(orig, nat) });

    const same = score({ [id("Wall A")]: wallBox, [id("Floor")]: slabBox, [id("Door")]: doorBox }, { [id("Wall A")]: wallBox, [id("Floor")]: slabBox, [id("Door")]: doorBox });
    expect(rowOf(same, "Wall A")).toMatchObject({ fit: "within", offMm: 0, volumePct: 0, drawable: true });
    expect(rowOf(same, "Door")).toMatchObject({ outcome: "redrawn", fit: "within", offMm: 0, widthMm: 0, heightMm: 0 });
    expect(rowOf(same, "Note")).toMatchObject({ drawable: false });
    expect(same.counts).toMatchObject({ within: 2, redrawnWithin: 1, drawable: 3, off: 0 });

    // 9 mm is within; 11 mm is off; 3 % more volume in the same box is off.
    expect(rowOf(score({ [id("Wall A")]: wallBox }, { [id("Wall A")]: shift(wallBox, 9) }), "Wall A")).toMatchObject({ fit: "within", offMm: 9 });
    expect(rowOf(score({ [id("Wall A")]: wallBox }, { [id("Wall A")]: shift(wallBox, 11) }), "Wall A")).toMatchObject({ fit: "off", offMm: 11 });
    expect(rowOf(score({ [id("Wall A")]: wallBox }, { [id("Wall A")]: { ...wallBox, volumeM3: wallBox.volumeM3 * 1.03 } }), "Wall A")).toMatchObject({ fit: "off", volumePct: 3 });
    // Our body 30 mm taller than our own 2100 mm hole: our drawing is wrong, so it is off.
    expect(rowOf(score({ [id("Door")]: doorBox }, { [id("Door")]: box([1050, -25, 0], [1950, 25, 2130]) }), "Door")).toMatchObject({ fit: "off", judgedBy: "stated", ownBodyOffMm: 30, heightMm: 30, offMm: 0 });
    // Our door fills the wall's thickness, the file's is a 50 mm frame off its middle: depth is reported, not judged.
    expect(rowOf(score({ [id("Door")]: doorBox }, { [id("Door")]: box([1050, -100, 0], [1950, 100, 2100]) }), "Door")).toMatchObject({ fit: "within", offMm: 0, depthMm: 0 });
    expect(rowOf(score({ [id("Door")]: box([1050, 25, 0], [1950, 75, 2100]) }, { [id("Door")]: box([1050, -100, 0], [1950, 100, 2100]) }), "Door")).toMatchObject({ fit: "within", offMm: 0, depthMm: 50 });
    // Moved 50 mm along the wall, it is off.
    expect(rowOf(score({ [id("Door")]: doorBox }, { [id("Door")]: box([1100, -100, 0], [2000, 100, 2100]) }), "Door")).toMatchObject({ fit: "off", offMm: 50 });
    // The file's door 500 mm across the wall: its centre is 400 mm outside our body's depth, so it is off.
    expect(rowOf(score({ [id("Door")]: box([1050, 475, 0], [1950, 525, 2100]) }, { [id("Door")]: box([1050, -100, 0], [1950, 100, 2100]) }), "Door")).toMatchObject({ fit: "off", offMm: 400, depthMm: 500 });
    // 10 mm past our body's face is still within.
    expect(rowOf(score({ [id("Door")]: box([1050, 85, 0], [1950, 135, 2100]) }, { [id("Door")]: box([1050, -100, 0], [1950, 100, 2100]) }), "Door")).toMatchObject({ fit: "within", offMm: 10, depthMm: 110 });
    // Judged as printed: 10.04 mm reads 10 mm and is within; 10.06 mm reads 10.1 mm and is off.
    expect(rowOf(score({ [id("Wall A")]: wallBox }, { [id("Wall A")]: shift(wallBox, 10.04) }), "Wall A")).toMatchObject({ fit: "within", offMm: 10 });
    expect(rowOf(score({ [id("Wall A")]: wallBox }, { [id("Wall A")]: shift(wallBox, 10.06) }), "Wall A")).toMatchObject({ fit: "off", offMm: 10.1 });
  });

  it("judges a door in an angled wall along the wall, and leaves it not checked when its pieces face different ways", () => {
    // A file stating neither a size nor an opening, so the bodies are what is compared.
    const text = mixedFile().text.replace("2100.,900.,.DOOR.", "$,$,.DOOR.").replace(/#\d+=IFCREL(FILLS|VOIDS)ELEMENT\([^;]*\);\n?/g, "");
    const door = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel() }).objects.find((o) => o.name === "Door")!.globalId;
    // Our door body: 900 mm along a wall at 30°, 200 mm deep, centred on (1500, 0).
    const u = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)] as const;
    const at = (along: number, across = 0): [number, number] => [1500 + along * u[0] - across * u[1], along * u[1] + across * u[0]];
    const onU = 1500 * u[0], onV = -1500 * u[1];
    const plan = { along: u, alongMm: [onU - 450, onU + 450] as const, acrossMm: [onV - 100, onV + 100] as const };
    const ours: IfcShapeMeasure = { ...box([1050, -300, 0], [1950, 300, 2100]), angled: true, plan };
    // The file's door as a small box about a point: only its centre, bottom and height are used at an angle.
    const theirs = ([x, y]: [number, number]) => box([x - 20, y - 20, 0], [x + 20, y + 20, 2100]);
    const fit = (original: IfcShapeMeasure, native: IfcShapeMeasure) => rowOf(scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel(), shapes: port({ [door]: original }, { [door]: native }) }), "Door");
    expect(fit(theirs(at(0, 25)), ours)).toMatchObject({ fit: "within", offMm: 0, depthMm: 25, widthMm: null });
    expect(fit(theirs(at(300)), ours)).toMatchObject({ fit: "off", offMm: 300, depthMm: 0 });
    expect(fit(theirs(at(0, 500)), ours)).toMatchObject({ fit: "off", offMm: 400 });
    // No one direction to measure along: not checked, never within; still off on its bottom.
    const facingAway: IfcShapeMeasure = { ...box([1050, -300, 0], [1950, 300, 2100]), angled: true };
    const s = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel(), shapes: port({ [door]: theirs(at(300)) }, { [door]: facingAway }) });
    expect(rowOf(s, "Door")).toMatchObject({ fit: "not_checked", depthMm: null });
    expect(s.counts).toMatchObject({ redrawnWithin: 0, redrawnNotChecked: 1 });
    const lifted = { ...facingAway, minMm: [1050, -300, 50] as const, maxMm: [1950, 300, 2150] as const };
    expect(fit(theirs(at(0)), lifted).fit).toBe("off");
  });

  describe("a door or window, against what the file states", () => {
    // mixedFile's door: 900 x 2100, 1500 mm along Wall A (which runs along +x from 0, 0), filling an opening.
    const { text } = mixedFile();
    const ids = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel() }).objects;
    const door = ids.find((o) => o.name === "Door")!.globalId;
    const opening = /IFCOPENINGELEMENT\('([^']+)'/.exec(text)![1]!;
    const hole = box([1050, -100, 0], [1950, 100, 2100]);
    const ours = box([1050, -100, 0], [1950, 100, 2100]);
    const run = (t: string, original: Record<string, IfcShapeMeasure>, mine: IfcShapeMeasure = ours) => scoreIfcImport(t, { fileName: "door.ifc", host: hostModel(), shapes: port(original, { [door]: mine }) });

    it("is right when what we store and cut match its stated size and opening, and counts a body with frame trim on its own", () => {
      // The file's body: 76 mm of trim each side and over the head, proud of both faces: what a schedule and the hole don't use.
      const s = run(text, { [door]: box([974, -125, 0], [2026, 125, 2176]), [opening]: hole });
      expect(rowOf(s, "Door")).toMatchObject({ fit: "within", judgedBy: "stated", statedWidthMm: 0, statedHeightMm: 0, openingOffMm: 0, openingWidthMm: 0, openingHeightMm: 0, bodyDiffers: true, widthMm: 152, heightMm: 76 });
      expect(s.counts).toMatchObject({ redrawnWithin: 1, redrawnOff: 0, redrawnBodyDiffers: 1 });
      // A frame 20 mm smaller than its opening is the same: reported, not off.
      const gap = run(text, { [door]: box([1060, -25, 0], [1940, 25, 2080]), [opening]: hole });
      expect(rowOf(gap, "Door")).toMatchObject({ fit: "within", bodyDiffers: true });
      // A body that matches is not counted.
      expect(rowOf(run(text, { [door]: ours, [opening]: hole }), "Door")).toMatchObject({ fit: "within", judgedBy: "stated" });
      expect(rowOf(run(text, { [door]: ours, [opening]: hole }), "Door").bodyDiffers).toBeUndefined();
    });

    it("is off when its stored size cuts a smaller hole than the file's opening (a leaf size stated, the opening bigger)", () => {
      // The file states the 900 x 2100 leaf; its opening and frame are 1100 x 2190. We store the leaf and cut a hole that size.
      const s = run(text, { [door]: box([950, -100, 0], [2050, 100, 2190]), [opening]: box([950, -200, 0], [2050, 200, 2190]) });
      expect(rowOf(s, "Door")).toMatchObject({ fit: "off", judgedBy: "stated", statedWidthMm: 0, statedHeightMm: 0, openingWidthMm: 200, openingHeightMm: 90, openingOffMm: 0 });
      expect(s.counts).toMatchObject({ redrawnOff: 1, redrawnWithin: 0 });
    });

    it("is off when its opening is somewhere else along the wall, or when we store another size than it states", () => {
      expect(rowOf(run(text, { [door]: ours, [opening]: box([1100, -200, 0], [2000, 200, 2100]) }), "Door")).toMatchObject({ fit: "off", openingOffMm: 50 });
      const taller = text.replace("2100.,900.,.DOOR.", "2150.,900.,.DOOR.");
      expect(taller).not.toBe(text);
      // The record takes the stated 2150; the body it is compared with here stays 2100, so only the opening says off.
      expect(rowOf(run(taller, { [door]: ours, [opening]: hole }), "Door")).toMatchObject({ fit: "off", statedHeightMm: 0, openingHeightMm: 50 });
    });

    it("reads an opening's width from its own frame when that is square to the wall", () => {
      // An opening drawn in its own axes turned a quarter: its length is its across extent.
      const turned: IfcShapeMeasure = { ...box([1050, -200, 0], [1950, 200, 2100]), plan: { along: [0, 1], alongMm: [-200, 200], acrossMm: [-1950, -1050] } };
      expect(rowOf(run(text, { [door]: ours, [opening]: turned }), "Door")).toMatchObject({ fit: "within", openingWidthMm: 0, openingOffMm: 0 });
      const wider: IfcShapeMeasure = { ...turned, plan: { along: [0, 1], alongMm: [-200, 200], acrossMm: [-2050, -950] } };
      expect(rowOf(run(text, { [door]: ours, [opening]: wider }), "Door")).toMatchObject({ fit: "off", openingWidthMm: 200 });
    });

    it("without an opening drawn, can't tell a stated size its body doesn't confirm, and judges the body's place", () => {
      // The importer copied the stated size, and the body is trim-wide: nothing in the file confirms the size.
      const trim = run(text, { [door]: box([974, -125, 0], [2026, 125, 2176]) });
      expect(rowOf(trim, "Door")).toMatchObject({ fit: "not_checked", judgedBy: "stated", statedWidthMm: 0, bodyDiffers: true, sizeNotCompared: true });
      expect(trim.counts).toMatchObject({ redrawnWithin: 0, redrawnOff: 0, redrawnNotChecked: 1, redrawnSizeNotCompared: 1, redrawnBodyDiffers: 1 });
      // A body that matches confirms it.
      expect(rowOf(run(text, { [door]: ours }), "Door")).toMatchObject({ fit: "within", judgedBy: "stated" });
      expect(rowOf(run(text, { [door]: ours }), "Door").sizeNotCompared).toBeUndefined();
      expect(rowOf(run(text, { [door]: box([1100, -100, 0], [2000, 100, 2100]) }), "Door")).toMatchObject({ fit: "off", judgedBy: "stated", offMm: 50 });
      expect(rowOf(run(text, { [door]: shift(ours, 30) }), "Door")).toMatchObject({ fit: "off", offMm: 30 });
    });

    // The review's cases: nothing may be called right that wasn't compared with a shape in the file.
    const moveY = (m: IfcShapeMeasure, dy: number): IfcShapeMeasure => ({ ...m, minMm: [m.minMm[0], m.minMm[1] + dy, m.minMm[2]], maxMm: [m.maxMm[0], m.maxMm[1] + dy, m.maxMm[2]] });
    const noOpening = text.replace(/#\d+=IFCREL(FILLS|VOIDS)ELEMENT\([^;]*\);\n?/g, "");

    it("is off when the file's door and opening are in another wall, 3 m across", () => {
      expect(rowOf(run(text, { [door]: moveY(ours, 3000), [opening]: moveY(hole, 3000) }), "Door")).toMatchObject({ fit: "off", openingOffMm: 3000, bodyBeyondTrim: true });
      // Across the wall, the opening must go through all of ours. Cut deeper on one side, as files often do, it is right.
      const deep = box([1050, -100, 0], [1950, 300, 2100]);
      expect(rowOf(run(text, { [door]: ours, [opening]: deep }), "Door")).toMatchObject({ fit: "within", openingOffMm: 0 });
      // Shifted so that it leaves 30 mm of our 200 mm wall uncut, it is off.
      expect(rowOf(run(text, { [door]: ours, [opening]: moveY(box([1050, -100, 0], [1950, 100, 2100]), 30) }), "Door")).toMatchObject({ fit: "off", openingOffMm: 30 });
    });

    it("compares an unstated width with the body: only the height stated, the file's body 50 mm wider", () => {
      const half = noOpening.replace("2100.,900.,.DOOR.", "2100.,$,.DOOR.");
      expect(half).not.toBe(noOpening);
      // Within trim, but the width is stated nowhere: the body is what there is to compare it with, so it is off.
      const r = rowOf(run(half, { [door]: box([1025, -100, 0], [1975, 100, 2100]) }), "Door");
      expect(r).toMatchObject({ fit: "off", judgedBy: "stated", statedWidthMm: null, statedHeightMm: 0, bodyDiffers: true });
      expect(r.bodyBeyondTrim).toBeUndefined();
      expect(rowOf(run(half, { [door]: ours }), "Door")).toMatchObject({ fit: "within", statedWidthMm: null });
    });

    it("is off when our own 3D body is not in our hole, though the hole matches the file", () => {
      expect(rowOf(run(text, { [door]: ours, [opening]: hole }, shift(ours, 2000)), "Door")).toMatchObject({ fit: "off", ownBodyOffMm: 2000 });
      expect(rowOf(run(text, { [door]: ours, [opening]: hole }, box([1050, -100, 0], [1965, 100, 2100])), "Door")).toMatchObject({ fit: "off", ownBodyOffMm: 15 });
    });

    it("is off when the file's body is too far from the hole to be trim, with no opening drawn", () => {
      // 300 mm past each jamb: no casing is that wide.
      expect(rowOf(run(noOpening, { [door]: box([750, -100, 0], [2250, 100, 2100]) }), "Door")).toMatchObject({ fit: "off", bodyBeyondTrim: true });
      // 100 mm past each jamb is still trim: can't tell.
      expect(rowOf(run(noOpening, { [door]: box([950, -100, 0], [2050, 100, 2100]) }), "Door")).toMatchObject({ fit: "not_checked", sizeNotCompared: true, bodyDiffers: true });
    });

    it("is off when its sill is 300 mm off", () => {
      expect(rowOf(run(text, { [door]: shift(ours, -300), [opening]: shift(hole, -300) }), "Door")).toMatchObject({ fit: "off", openingOffMm: 300 });
    });

    it("compares the hole with the opening by their centres' difference, far from the origin and at an angle", () => {
      // A wall at 107°, some 450 m from the origin and square to the way there, as a surveyed site sits. The file's
      // opening has its own frame a hair (0.002°) off the wall's, as a file's own placements are; our wall's ends are
      // rounded on import. Two positions that far out, each projected on its own axis, would be 15 mm apart.
      const deg = 107, ang = (deg * Math.PI) / 180, u = [Math.cos(ang), Math.sin(ang)] as const;
      const start = [431234.57, 128765.43] as const;
      const t = IfcText.start("mm");
      t.storey("Level 1", 0);
      const wall = t.wall("Level 1", "Far wall", start, 6000, 200, 3000, deg);
      const c = [start[0] + u[0] * 1500, start[1] + u[1] * 1500] as const;
      const lvl = t.storeyPlacements.get("Level 1")!;
      const op = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Opening',$,$,#${t.place(lvl, t.axis3([c[0], c[1], 0], undefined, [u[0], u[1], 0]))},#${t.body([t.extrude(t.rect(900, 400), 2100)])},$,.OPENING.`);
      t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${op}`);
      const d = t.product("Level 1", "IFCDOOR", "Far door", [c[0], c[1], 0], t.body([t.extrude(t.rect(900, 50), 2100)]), "2100.,900.,.DOOR.,.SINGLE_SWING_LEFT.,$", { axis: [u[0], u[1], 0] });
      t.add("IFCRELFILLSELEMENT", `${t.guid()},$,$,$,#${op},#${d}`);
      const far = t.text();
      const plain = scoreIfcImport(far, { fileName: "far.ifc", host: hostModel() });
      expect(rowOf(plain, "Far door").outcome).toBe("redrawn");
      const doorId = rowOf(plain, "Far door").globalId;
      const openingId = /IFCOPENINGELEMENT\('([^']+)'/.exec(far)![1]!;
      /** A box `len` along `dir` and `depth` across it about `centre`, 0 to 2100 mm up; with its own plan frame when `plan`. */
      const turned = (centre: readonly [number, number], dir: number, len: number, depth: number, plan: boolean): IfcShapeMeasure => {
        const ux = Math.cos(dir), uy = Math.sin(dir);
        const ex = (Math.abs(ux) * len + Math.abs(uy) * depth) / 2, ey = (Math.abs(uy) * len + Math.abs(ux) * depth) / 2;
        const m = box([centre[0] - ex, centre[1] - ey, 0], [centre[0] + ex, centre[1] + ey, 2100]);
        if (!plan) return m;
        const on = centre[0] * ux + centre[1] * uy, off = -centre[0] * uy + centre[1] * ux;
        return { ...m, angled: true, plan: { along: [ux, uy], alongMm: [on - len / 2, on + len / 2], acrossMm: [off - depth / 2, off + depth / 2] } };
      };
      const hair = ang + (0.002 * Math.PI) / 180;
      const score = (shiftMm: number) => {
        const at = [c[0] + u[0] * shiftMm, c[1] + u[1] * shiftMm] as const;
        return rowOf(scoreIfcImport(far, { fileName: "far.ifc", host: hostModel(), shapes: port({ [doorId]: turned(at, ang, 900, 50, false), [openingId]: turned(at, hair, 900, 400, true) }, { [doorId]: turned(c, ang, 900, 200, true) }) }), "Far door");
      };
      const right = score(0);
      expect(right).toMatchObject({ fit: "within", judgedBy: "stated" });
      expect(right.openingOffMm).toBeLessThanOrEqual(1);
      expect(right.openingWidthMm).toBeLessThanOrEqual(1);
      // A real 11 mm shift along the wall is reported.
      const moved = score(11);
      expect(moved.fit).toBe("off");
      expect(moved.openingOffMm).toBeCloseTo(11, 0);
    });

    it("when the file states neither a size nor an opening, compares the bodies as before", () => {
      // No overall size, and no opening: the wall is whole and the door finds it by its shape.
      const bare = text.replace("2100.,900.,.DOOR.", "$,$,.DOOR.").replace(/#\d+=IFCREL(FILLS|VOIDS)ELEMENT\([^;]*\);\n?/g, "");
      expect(bare).not.toMatch(/IFCREL(FILLS|VOIDS)ELEMENT/);
      const s = run(bare, { [door]: box([974, -125, 0], [2026, 125, 2176]), [opening]: hole });
      expect(rowOf(s, "Door")).toMatchObject({ outcome: "redrawn", fit: "off", judgedBy: "body", widthMm: 152 });
      expect(rowOf(s, "Door").bodyDiffers).toBeUndefined();
      expect(rowOf(run(bare, { [door]: ours }), "Door")).toMatchObject({ fit: "within", judgedBy: "body" });
    });
  });

  it("never counts an open mesh as right: its volume can't be measured, so it is not checked", () => {
    const { text } = mixedFile();
    const wall = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel() }).objects.find((o) => o.name === "Wall A")!.globalId;
    // A surface that fills a small part of the same box: the box matches, the shape does not.
    const sheet = box([0, -100, 0], [6000, 100, 3000], { closed: false, volumeM3: 0.01 });
    const s = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel(), shapes: port({ [wall]: sheet }, { [wall]: box([0, -100, 0], [6000, 100, 3000]) }) });
    expect(rowOf(s, "Wall A")).toMatchObject({ fit: "not_checked", volumePct: null });
    expect(s.counts).toMatchObject({ within: 0, notChecked: 1 });
    // Open on our side too.
    const ours = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel(), shapes: port({ [wall]: box([0, -100, 0], [6000, 100, 3000]) }, { [wall]: sheet }) });
    expect(rowOf(ours, "Wall A").fit).toBe("not_checked");
    // An open mesh outside the size limit is still off.
    expect(rowOf(scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel(), shapes: port({ [wall]: sheet }, { [wall]: shift(sheet, 50) }) }), "Wall A").fit).toBe("off");
  });

  it("says when a record has no 3D body, and when the engine drew nothing to compare with", () => {
    const { text } = mixedFile();
    const s = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel(), shapes: port({}, {}) });
    expect(rowOf(s, "Wall A")).toMatchObject({ fit: "no_body", drawable: false });
    const wall = rowOf(s, "Wall A").globalId;
    const t = scoreIfcImport(text, { fileName: "mixed.ifc", host: hostModel(), shapes: port({}, { [wall]: box([0, 0, 0], [1, 1, 1]) }) });
    expect(rowOf(t, "Wall A")).toMatchObject({ fit: "not_measured" });
    expect(t.counts).toMatchObject({ noBody: 1, notMeasured: 1, redrawnNoBody: 1 });
  });

  it("gives the planner's own reason for an object it refuses before any rule runs", () => {
    // Two walls with one GlobalId: the planner keeps both linked and says why.
    const text = architectureAndStructure().text.replace("'0000000000000000000007'", "'0000000000000000000006'");
    const s = scoreIfcImport(text, { fileName: "dup.ifc", host: hostModel() });
    const twins = s.objects.filter((o) => o.globalId === "0000000000000000000006");
    expect(twins).toHaveLength(2);
    for (const o of twins) expect(o).toMatchObject({ outcome: "linked", reason: expect.stringMatching(/same GlobalId/) });
    expect(s.notes.join(" ")).toMatch(/used by more than one object/);
  });

  it("compares a stair and its flights, which make one record, as their union", () => {
    const text = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING);
    const plain = scoreIfcImport(text, { fileName: "stair.ifc", host: hostModel(LEVELS) });
    const ids = Object.fromEntries(plain.objects.map((o) => [o.entity === "IfcSlab" ? "landing" : o.entity === "IfcStair" ? "stair" : o.name ?? o.globalId, o.globalId]));
    expect(plain.objects.filter((o) => o.outcome === "redrawn" || o.outcome === "native").map((o) => o.sharedBy)).toEqual([4, 4, 4, 4]);
    const flights = plain.objects.filter((o) => o.entity === "IfcStairFlight").map((o) => o.globalId);
    expect(flights).toHaveLength(2);
    // Each flight drawn on its own; the stair itself has no shape. Our stair covers both.
    const s = scoreIfcImport(text, {
      fileName: "stair.ifc",
      host: hostModel(LEVELS),
      shapes: port({ [flights[0]!]: box([-550, 0, 0], [550, 3080, 2100]), [flights[1]!]: box([935, 0, 2100], [2035, 3080, 4570]), [ids.landing!]: box([-550, 3080, 2000], [2035, 4230, 2100]) }, { [ids.stair!]: box([-550, 0, 0], [2035, 4230, 4570]) }),
    });
    expect(s.objects.filter((o) => o.outcome !== "linked").map((o) => o.fit)).toEqual(["within", "within", "within", "within"]);
  });

  it("reads an empty file as no objects, and refuses text that is not STEP", () => {
    const empty = ["ISO-10303-21;", "HEADER;", "FILE_SCHEMA(('IFC4'));", "ENDSEC;", "DATA;", "ENDSEC;", "END-ISO-10303-21;"].join("\n");
    const s = scoreIfcImport(empty, { fileName: "empty.ifc" });
    expect(s.counts).toMatchObject({ objects: 0, native: 0, linked: 0, notMentioned: 0 });
    expect(() => scoreIfcImport("not an ifc file", { fileName: "x.ifc" })).toThrow(/STEP/);
    expect(() => scoreIfcImport(empty.replace("ENDSEC;\nEND", "END"), { fileName: "x.ifc" })).toThrow(/ENDSEC/);
  });
});

describe("compareIfcImportScores", () => {
  const base = () => scoreIfcImport(mixedFile().text, { fileName: "mixed.ifc", digest: "sha384:aa", host: hostModel() });

  it("finds nothing worse in the same run, and names what got worse", () => {
    const before = base();
    expect(compareIfcImportScores(before, before)).toMatchObject({ worse: [], better: [], objectsWorse: [], mismatch: [] });
    // The wall stays linked in the newer run.
    const after: IfcImportScore = {
      ...before,
      counts: { ...before.counts, native: before.counts.native - 1, notMeasured: before.counts.notMeasured - 1, linked: before.counts.linked + 1 },
      objects: before.objects.map((o) => (o.name === "Wall A" ? { stepId: o.stepId, globalId: o.globalId, entity: o.entity, name: o.name, hasShape: o.hasShape, drawable: o.drawable, outcome: "linked", reason: "a new rule refused it" } : o)),
    };
    const c = compareIfcImportScores(before, after);
    expect(c.worse.map((w) => w.count).sort()).toEqual(["linked", "native"]);
    expect(c.better.map((w) => w.count)).toEqual(["notMeasured"]);
    expect(c.objectsWorse).toEqual([expect.objectContaining({ entity: "IfcWall", before: "native not_measured", after: "linked" })]);
    expect(compareIfcImportScores(after, before).worse.map((w) => w.count)).toEqual(["notMeasured"]);
  });

  it("reads a score saved before redrawnBodyDiffers was counted, and never compares that count", () => {
    const now = scoreIfcImport(mixedFile().text, { fileName: "mixed.ifc", digest: `sha384:${"a".repeat(96)}`, host: hostModel() });
    const { redrawnBodyDiffers, ...older } = now.counts;
    expect(redrawnBodyDiffers).toBe(0);
    const saved = JSON.parse(JSON.stringify({ ...now, counts: older })) as unknown;
    expect(isIfcImportScore(saved)).toBe(true);
    expect(isIfcImportScore({ ...now, counts: { ...now.counts, redrawnBodyDiffers: 1 } })).toBe(false);
    expect(compareIfcImportScores(saved as IfcImportScore, now)).toMatchObject({ worse: [], better: [], mismatch: [] });
    expect(compareIfcImportScores(now, { ...now, counts: { ...now.counts, redrawnBodyDiffers: 5 } }).worse).toEqual([]);
  });

  it("refuses to compare different files, or a measured run with an unmeasured one", () => {
    const before = base();
    const differentRows = before.objects.map((r, i) => i === 0 ? { ...r, stepId: 9999 } : r);
    expect(compareIfcImportScores(before, { ...before, objects: differentRows })).toMatchObject({
      mismatch: [expect.stringMatching(/different object sets/)], worse: [], better: [], objectsWorse: [],
    });
    const noDigest = { ...before, file: { name: before.file.name, schema: before.file.schema } };
    expect(compareIfcImportScores(before, noDigest).mismatch).toEqual([expect.stringMatching(/digest/)]);
    expect(compareIfcImportScores(noDigest, noDigest).mismatch).toEqual([expect.stringMatching(/digest/)]);
    expect(compareIfcImportScores(before, { ...before, file: { ...before.file, digest: "sha384:bb" } }).mismatch).toEqual([expect.stringMatching(/different files/)]);
    expect(compareIfcImportScores(before, { ...before, engine: "web-ifc" }).mismatch).toEqual([expect.stringMatching(/measured shapes/)]);
    // A new engine draws some objects differently: that is not the import getting worse.
    const drawn = { ...before, engine: "web-ifc 0.0.81" };
    expect(compareIfcImportScores(drawn, { ...drawn, engine: "web-ifc 0.0.82" }).mismatch).toEqual([expect.stringMatching(/different engines/)]);
    expect(compareIfcImportScores(drawn, drawn).mismatch).toEqual([]);
  });
});
