/**
 * @jest-environment node
 *
 * #925: a roof with no shape of its own is made of its slabs (`IfcRelAggregates`), each a plate on a slope. Revit
 * writes a gable roof so (BasicHouse): two `IfcSlab` `.ROOF.` parts, each a rectangle profile in its sloped plane
 * pushed straight up its thickness. Such a roof comes in as one Architecture roof (shed, gable or hip) when its
 * plates are exactly that roof, and its slabs come in with it. Plates that aren't one roof come in a roof each; a
 * plate cut square to its slope (its edges not plumb) can't be a roof here, so the roof and its slabs stay linked.
 *
 * Fails on the code before it: the `IfcRoof` was dropped as "it has no shape of its own", and each slab stayed
 * linked as "it isn't flat (sloped or shaped)".
 */
import { asRoof, roofFaceAt } from "@permitzip/bim-pack-architecture";
import type { BimElement } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

const RISE = 0.25;

interface Plane {
  /** Plan rectangle: x from, x to, y from, y to. */
  readonly box: readonly [number, number, number, number];
  /** Which way it rises: +1 toward +y, -1 toward -y. */
  readonly up: 1 | -1;
  /** Its underside at its low edge, above the roof's placement. */
  readonly eaves: number;
  readonly rise?: number;
  /** Push it square to its slope instead of straight up. */
  readonly square?: true;
  /** A flat slab. */
  readonly flat?: true;
}

/** A roof at `z` on Level 1 with no shape of its own, made of these slabs. */
function roofFile(planes: readonly Plane[], thickness = 40, z = 2400, cut?: "slab" | "roof"): string {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  const storeyPlace = t.storeyPlacements.get("Level 1") ?? null;
  const roofPlace = t.place(storeyPlace, t.axis3([0, 0, z]));
  const roof = t.add("IFCROOF", `${t.guid()},$,'Roof',$,$,#${roofPlace},$,$,.NOTDEFINED.`);
  const storey = t.storeys.get("Level 1");
  if (storey) t.contained.set(storey, [roof]);
  const parts = planes.map((pl) => {
    const [x0, x1, y0, y1] = pl.box;
    const rise = pl.flat ? 0 : (pl.rise ?? RISE);
    const c = 1 / Math.hypot(1, rise);
    const run = y1 - y0;
    // The profile's plane: through the middle of the plate, its normal tilted against the way it rises.
    const mid = [(x0 + x1) / 2, (y0 + y1) / 2, pl.eaves + (run / 2) * rise] as const;
    const normal = [0, -pl.up * rise * c, c] as const;
    const position = t.axis3(mid, normal, [1, 0, 0]);
    // Straight up, in the profile's own axes (its y runs up the slope when it rises toward +y).
    const along: readonly [number, number, number] = pl.square ? [0, 0, 1] : [0, pl.up * rise * c, c];
    const body = t.body([t.extrude(t.rect(x1 - x0, run / c), thickness, position, along)]);
    const place = t.place(roofPlace, t.axis3([0, 0, 0]));
    return t.add("IFCSLAB", `${t.guid()},$,'Roof plane',$,$,#${place},#${body},$,.ROOF.`);
  });
  t.add("IFCRELAGGREGATES", `${t.guid()},$,$,$,#${roof},(${parts.map((p) => `#${p}`).join(",")})`);
  if (cut) {
    // Through the first plane, whose underside here is 500 mm above the eaves.
    const at = t.place(roofPlace, t.axis3([6000, 2000, 0]));
    const body = t.body([t.extrude(t.rect(800, 800), 1200)]);
    const opening = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Skylight opening',$,$,#${at},#${body},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${cut === "slab" ? parts[0] : roof},#${opening}`);
  }
  return t.text();
}

function run(text: string) {
  const host = hostModel();
  const plan = importIfc(text, { model: host, referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Sloped roofs", disciplines: ["architecture"] });
  const roofs = plan.records.filter((r) => String(r.kind) === "architecture.roof");
  const slabs = plan.records.filter((r) => r.kind === "slab");
  const linked = plan.report.classes.flatMap((c) => c.linked.map((l) => `${c.label}: ${l.reason}`));
  return { plan, host, roofs, slabs, linked };
}

const box = (r: BimElement) => {
  const roof = asRoof(r);
  if (!roof) throw new Error("not a roof");
  const xs = roof.outline.map((p) => p.x);
  const ys = roof.outline.map((p) => p.y);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
};

describe("#925 a sloped roof made of its slabs comes in as a roof", () => {
  it("two planes meeting at a ridge in the middle come in as one gable roof, and its slabs with it", () => {
    const { plan, host, roofs, slabs, linked } = run(roofFile([
      { box: [0, 12_000, 0, 4000], up: 1, eaves: 0 },
      { box: [0, 12_000, 4000, 8000], up: -1, eaves: 0 },
    ]));
    expect(linked).toEqual([]);
    expect(slabs).toEqual([]);
    expect(roofs).toHaveLength(1);
    expect(roofs[0]).toHaveProperty("provenance.ifcPartGlobalIds", [expect.any(String), expect.any(String)]);
    const roof = asRoof(roofs[0] as BimElement);
    expect(roof).toMatchObject({ levelId: "L1", form: "gable", thicknessMm: 40, baseOffsetMm: 2400 });
    expect(roof?.slope?.rise).toBeCloseTo(RISE, 6);
    expect([90, 270]).toContain(roof?.slope?.directionDeg);
    expect(box(roofs[0] as BimElement)).toEqual([0, 12_000, 0, 8000]);
    // Its underside: 2400 at the eaves, 2400 + 4000 / 4 at the ridge.
    if (!roof) throw new Error("no roof");
    expect(roofFaceAt(roof, host.elements, { x: 6000, y: 0 })?.underside).toBeCloseTo(2400, 3);
    expect(roofFaceAt(roof, host.elements, { x: 6000, y: 4000 })?.underside).toBeCloseTo(3400, 3);
    expect(roofFaceAt(roof, host.elements, { x: 6000, y: 8000 })?.underside).toBeCloseTo(2400, 3);
    // The roof and both its slabs are counted as brought in.
    expect(plan.report.classes.reduce((s, c) => s + c.converted, 0)).toBe(3);
  });

  it.each(["slab", "roof"] as const)("keeps a gable linked when a separate opening cuts the %s", (cut) => {
    const { roofs, slabs, linked, plan } = run(roofFile([
      { box: [0, 12_000, 0, 4000], up: 1, eaves: 0 },
      { box: [0, 12_000, 4000, 8000], up: -1, eaves: 0 },
    ], 40, 2400, cut));
    expect(roofs).toHaveLength(0);
    expect(slabs).toHaveLength(0);
    expect(linked.some((s) => s.startsWith("Roofs:") && s.includes("opening"))).toBe(true);
    expect(plan.report.classes.reduce((sum, c) => sum + c.converted, 0)).toBe(0);
  });

  it("does not turn the readable part of an incomplete gable into a shed", () => {
    const file = roofFile([
      { box: [0, 12_000, 0, 4000], up: 1, eaves: 0 },
      { box: [0, 12_000, 4000, 8000], up: -1, eaves: 0 },
    ]);
    for (const damaged of [
      file.replace(/IFCSLAB\('[^']*'/, "IFCSLAB($"),
      file.replace(/(IFCRELAGGREGATES\([^;]+,\()#\d+,/, "$1#999999,"),
      file.replace(/(IFCRELAGGREGATES\([^;]+,\()#\d+,/, "$1$,"),
      file.replace(/(IFCRELAGGREGATES\([^;]+,\()#\d+,(#\d+)/, "$1$2,$2"),
    ]) {
      expect(damaged).not.toBe(file);
      const { roofs, linked, plan } = run(damaged);
      expect(roofs).toHaveLength(0);
      expect(linked.some((s) => s.includes("incomplete or repeated parts"))).toBe(true);
      expect(plan.report.classes.reduce((sum, c) => sum + c.converted, 0)).toBe(0);
    }
  });

  it("one sloped plane comes in as a shed roof rising its way", () => {
    const { roofs, linked } = run(roofFile([{ box: [0, 6000, 0, 4000], up: 1, eaves: 300 }], 200));
    expect(linked).toEqual([]);
    const roof = asRoof(roofs[0] as BimElement);
    expect(roof).toMatchObject({ form: "shed", thicknessMm: 200, baseOffsetMm: 2700, slope: { directionDeg: 90, rise: RISE } });
    expect(box(roofs[0] as BimElement)).toEqual([0, 6000, 0, 4000]);
  });

  it("two planes that aren't one gable (eaves at different heights) come in as a shed roof each", () => {
    const { roofs, slabs, linked, plan } = run(roofFile([
      { box: [0, 12_000, 0, 4000], up: 1, eaves: 0 },
      { box: [0, 12_000, 4000, 7000], up: -1, eaves: 250 },
    ]));
    expect(linked).toEqual([]);
    expect(slabs).toEqual([]);
    for (const roof of roofs) expect(roof).not.toHaveProperty("provenance.ifcPartGlobalIds");
    expect(roofs.map((r) => asRoof(r)?.form)).toEqual(["shed", "shed"]);
    expect(roofs.map((r) => asRoof(r)?.baseOffsetMm)).toEqual([2400, 2650]);
    expect(roofs.map((r) => asRoof(r)?.slope?.directionDeg)).toEqual([90, 270]);
    expect(plan.report.notes.some((n) => n.includes("each came in as a roof of its own"))).toBe(true);
  });

  it("a plate pushed square to its slope stays linked, and the slabs with it, saying why", () => {
    const { roofs, linked } = run(roofFile([
      { box: [0, 12_000, 0, 4000], up: 1, eaves: 0, square: true },
      { box: [0, 12_000, 4000, 8000], up: -1, eaves: 0, square: true },
    ]));
    expect(roofs).toEqual([]);
    expect(linked).toContain("Roofs: a sloped plate of it has edges that aren't plumb (cut square to its slope), and a roof here has plumb edges");
    expect(linked.some((l) => l.endsWith("it isn't flat (sloped or shaped)"))).toBe(true);
  });

  it("does not turn a rafter into a roof plane just because it has a plate-shaped body", () => {
    const text = roofFile([{ box: [0, 150, 0, 4000], up: 1, eaves: 0 }], 200)
      .replace("IFCSLAB(", "IFCMEMBER(").replace(".ROOF.", ".RAFTER.");
    const { roofs, linked } = run(text);
    expect(roofs).toEqual([]);
    expect(linked).toContain("Roofs: a part it is made of isn't a slab");
  });

  it("a roof of flat slabs leaves them to come in as slabs, as before", () => {
    const { roofs, slabs, linked } = run(roofFile([{ box: [0, 6000, 0, 4000], up: 1, eaves: 0, flat: true }], 300));
    expect(roofs).toEqual([]);
    expect(slabs).toHaveLength(1);
    expect(linked).toEqual(["Roofs: its parts are flat, and come in on their own as slabs"]);
  });
});
