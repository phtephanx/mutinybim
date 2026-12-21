/**
 * @jest-environment node
 *
 * A grading surface leaves exportIfc with a body (#258 item 3). Its body is
 * one tilted prism per triangle, from the triangle down to a flat base below
 * the surface, as the 3D view draws it; a prism's top and bottom slope
 * differently, which no extrusion is, so a sloped surface was written with
 * no body and a warning that told the person to fix the model. Those blocks
 * are now closed triangulated face sets. The existing grade was also left
 * out whenever a proposed surface was loaded, and a surface past the 3D
 * view's 320-triangle cap had no body: the view leaves those out to stay
 * quick and clear, a file now gets every surface and every triangle.
 */
import { DEFAULT_SETTINGS, asRevision, gatedRecordFeatures, kindRowOf, type ModelState } from "@permitzip/bim-kernel";
import { IMPORT_LANDXML_SURFACES } from "@permitzip/bim-pack-civil";
import { runScript, sliceModel } from "@permitzip/bim-script";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { exportIfc, readStep, type ReadEntity, type StepFile } from "../src";
import { Log, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import civilSite from "../../bim-script/examples/civil-site";
import { ofType, ref, refs, text } from "./a13a-ifc-support";

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const PROJECT = { id: "7a3e9c21-4d6b-4f08-b2c5-1e8d9a0f6b43", name: "Synthetic grading" };
const KIND = "civil.grading_surface";
const FT = 304.8;

/** The civil-site example: a sloped existing grade and a level proposed pad. */
async function civilSiteModel(): Promise<ModelState> {
  const m = new Log({ modelId: "grading-bodies", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const out = await runScript(civilSite, { slice: sliceModel(m.head, civilSite.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:grading-surface-bodies" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  for (const batch of out.batches) m.ok(batch);
  return m.head;
}

/** A LandXML surface over a `cols` × `rows` grid of 10 ft squares, each cut in two, at `z(x, y)` ft. */
function gridSurface(name: string, cols: number, rows: number, z: (x: number, y: number) => number): string {
  const pts: string[] = [];
  const faces: string[] = [];
  const id = (i: number, j: number) => j * (cols + 1) + i + 1;
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) pts.push(`<P id="${id(i, j)}">${j * 10} ${i * 10} ${z(i * 10, j * 10).toFixed(3)}</P>`);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      faces.push(`<F>${id(i, j)} ${id(i + 1, j)} ${id(i + 1, j + 1)}</F>`);
      faces.push(`<F>${id(i, j)} ${id(i + 1, j + 1)} ${id(i, j + 1)}</F>`);
    }
  return `<Surface name="${name}"><Definition surfType="TIN"><Pnts>${pts.join("")}</Pnts><Faces>${faces.join("")}</Faces></Definition></Surface>`;
}

/** Level 1 and 2 with a sloped existing grade of 352 triangles (past the view's cap) and a crowned proposed pad of 8. */
function slopedModel(): ModelState {
  const m = twoLevels("grading-bodies-sloped");
  const existing = gridSurface("Existing Grade", 16, 11, (x, y) => 100 + 0.02 * x - 0.03 * y);
  const proposed = gridSurface("Proposed Pad", 2, 2, (x, y) => 100.5 - 0.0004 * ((x - 10) ** 2 + (y - 10) ** 2));
  m.ok({ type: IMPORT_LANDXML_SURFACES, landXml: `<?xml version="1.0"?><LandXML version="1.2"><Units><Imperial linearUnit="foot"/></Units><Surfaces>${existing}${proposed}</Surfaces></LandXML>`, levelId: "L1" } as never);
  return m.head;
}

const surfaces = (model: ModelState) => Object.values(model.elements).filter((e) => String(e.kind) === KIND);
const triangles = (el: object) => (Reflect.get(el, "faces") as readonly unknown[]).length;

function exported(model: ModelState) {
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  return { ...out, file: readStep(out.text) };
}

function byGuid(file: StepFile, guid: string | undefined): ReadEntity {
  const e = [...file.entities.values()].find((x) => text(x, 0) === guid);
  if (!e) throw new Error(`no entity with GlobalId ${guid}`);
  return e;
}

it("keeps the DEM credit and liability notice on the exported terrain", () => {
  const log = twoLevels("dem-credit");
  const sourceNotice = "© Source's terrain. " + "Use only under the source licence. ".repeat(9) + "No liability.";
  log.ok({
    type: "civil.build_grading_surface", id: "dem", name: "Terrain", role: "existing",
    sourceNotice, featureLineIds: [], spotPoints: [
      { id: "a", xMm: 0, yMm: 0, elevationMm: 0 },
      { id: "b", xMm: 1000, yMm: 0, elevationMm: 100 },
      { id: "c", xMm: 0, yMm: 1000, elevationMm: 150 },
    ],
  });
  const { file, report } = exported(log.head);
  const terrain = byGuid(file, report.globalIds.dem);
  expect(ref(terrain, 6)).toBeGreaterThan(0);
  const sets = ofType(file, "IFCRELDEFINESBYPROPERTIES")
    .filter(rel => refs(rel, 4).includes(terrain.id))
    .map(rel => file.entities.get(ref(rel, 5)));
  const notice = sets.find(set => text(set, 2) === "MutinyBIM_Source");
  expect(notice).toBeDefined();
  const field = file.entities.get(refs(notice!, 4)[0]!);
  expect(text(field, 0)).toBe("Notice");
  expect(field?.args[2]).toEqual({ kind: "typed", type: "IFCTEXT", value: { kind: "string", value: sourceNotice } });
});

/** The face sets of a product's body, or [] when it has none. Throws when its body is not one Tessellation. */
function faceSets(file: StepFile, product: ReadEntity): ReadEntity[] {
  const shapeId = ref(product, 6);
  if (shapeId < 0) return [];
  const shape = file.entities.get(shapeId);
  const reps = shape ? refs(shape, 2).map((id) => file.entities.get(id)) : [];
  expect(reps).toHaveLength(1);
  expect(text(reps[0], 1)).toBe("Body");
  expect(text(reps[0], 2)).toBe("Tessellation");
  return refs(reps[0] as ReadEntity, 3).map((id) => file.entities.get(id) as ReadEntity);
}

type P3 = readonly [number, number, number];

/** A face set's corners and zero-based triangles. */
function meshOf(file: StepFile, set: ReadEntity): { readonly corners: P3[]; readonly tris: [number, number, number][] } {
  const list = file.entities.get(ref(set, 0)) as ReadEntity;
  const coords = list.args[0];
  const corners = coords?.kind === "list" ? coords.items.map((c) => (c.kind === "list" ? (c.items.map((n) => (n.kind === "number" ? n.value : NaN)) as unknown as P3) : ([NaN, NaN, NaN] as const))) : [];
  const idx = set.args[3];
  const tris = idx?.kind === "list" ? idx.items.map((t) => (t.kind === "list" ? (t.items.map((n) => (n.kind === "number" ? n.value - 1 : -1)) as [number, number, number]) : ([-1, -1, -1] as [number, number, number]))) : [];
  return { corners, tris };
}

/** Signed volume by the divergence theorem: positive when every triangle faces outward. */
function volume(m: ReturnType<typeof meshOf>): number {
  let v = 0;
  for (const [a, b, c] of m.tris) {
    const [p, q, r] = [m.corners[a], m.corners[b], m.corners[c]] as [P3, P3, P3];
    v += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
  }
  return v;
}

/** True when every edge is used once each way: a closed shell turned one way throughout. */
function closedShell(m: ReturnType<typeof meshOf>): boolean {
  const edges = new Map<string, number>();
  for (const [a, b, c] of m.tris)
    for (const [u, w] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const)
      edges.set(`${u}>${w}`, (edges.get(`${u}>${w}`) ?? 0) + 1);
  return [...edges].every(([key, n]) => {
    const [u, w] = key.split(">");
    return n === 1 && edges.get(`${w}>${u}`) === 1;
  });
}

describe("exportIfc: grading surface bodies (#258 item 3)", () => {
  it("writes the civil-site example's existing grade beside its proposed pad, and blames nothing on the model", async () => {
    const model = await civilSiteModel();
    const [existing, proposed] = ["gs-existing-grade", "gs-proposed-pad"].map((id) => model.elements[id]);
    if (!existing || !proposed) throw new Error("the civil-site example has no existing and proposed surfaces");
    const out = exported(model);

    expect(out.report.warnings.filter((w) => w.includes("grading surface"))).toEqual([]);
    // The sloped existing grade: one closed face set per triangle.
    const sets = faceSets(out.file, byGuid(out.file, out.report.globalIds[existing.id]));
    expect(sets).toHaveLength(triangles(existing));
    for (const s of sets) expect(s.args[2]).toEqual({ kind: "enum", value: "T" });
    // The level pad keeps its extrusions.
    const pad = byGuid(out.file, out.report.globalIds[proposed.id]);
    const rep = out.file.entities.get(refs(out.file.entities.get(ref(pad, 6)) as ReadEntity, 2)[0] ?? -1);
    expect(text(rep, 2)).toBe("SweptSolid");
    expect(refs(rep as ReadEntity, 3)).toHaveLength(triangles(proposed));
  }, 60_000);

  it("writes every triangle of a sloped surface as the closed prism the 3D view draws, faces outward", () => {
    const model = slopedModel();
    const out = exported(model);
    expect(out.report.warnings.filter((w) => w.includes("grading surface"))).toEqual([]);
    const els = surfaces(model);
    expect(els.map((e) => Reflect.get(e, "role")).sort()).toEqual(["existing", "proposed"]);

    const solid = kindRowOf(KIND)?.solid;
    if (!solid) throw new Error("no grading surface kind row");
    for (const el of els) {
      const sets = faceSets(out.file, byGuid(out.file, out.report.globalIds[el.id]));
      expect(sets).toHaveLength(triangles(el));
      // The blocks the kernel states for a file, each against its face set.
      const shape = solid(el, { elements: model.elements, floorMm: 0, whole: true });
      if (shape?.form !== "prisms") throw new Error(`${el.id}: no prisms`);
      expect(shape.blocks).toHaveLength(sets.length);
      for (const [i, b] of shape.blocks.entries()) {
        const mesh = meshOf(out.file, sets[i] as ReadEntity);
        expect(mesh.corners).toHaveLength(6);
        expect(mesh.tris).toHaveLength(8);
        expect(closedShell(mesh)).toBe(true);
        // A triangle's prism down to a flat base: its plan area times the mean height of its three top corners.
        const [a, c, d] = b.outline as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
        const area = Math.abs((c.x - a.x) * (d.y - a.y) - (d.x - a.x) * (c.y - a.y)) / 2;
        const tops = b.outline.map((q) => b.z1 + (b.tilt1 ? b.tilt1.rise.x * (q.x - b.tilt1.at.x) + b.tilt1.rise.y * (q.y - b.tilt1.at.y) : 0));
        const expected = (area * (tops.reduce((s, z) => s + z, 0) / 3 - b.z0));
        expect(volume(mesh) / expected).toBeCloseTo(1, 4);
      }
    }
  });

  it("leaves the 3D view as it was: the existing grade stays hidden behind the proposed one there", () => {
    const model = slopedModel();
    const existing = surfaces(model).find((e) => Reflect.get(e, "role") === "existing");
    const solid = kindRowOf(KIND)?.solid;
    if (!existing || !solid) throw new Error("no existing surface");
    expect(solid(existing, { elements: model.elements, floorMm: 0 })).toBeNull();
    expect(solid(existing, { elements: model.elements, floorMm: 0, whole: true })?.form).toBe("prisms");
  });

  it("writes a sloped triangle's top corners at the surface's heights over a flat base", () => {
    // One triangle, its corners at 10, 11 and 12 ft.
    const m = twoLevels("grading-bodies-one");
    const tri = `<Surface name="Proposed Pad"><Definition surfType="TIN"><Pnts><P id="1">0 0 10</P><P id="2">0 10 11</P><P id="3">10 0 12</P></Pnts><Faces><F>1 2 3</F></Faces></Definition></Surface>`;
    m.ok({ type: IMPORT_LANDXML_SURFACES, landXml: `<?xml version="1.0"?><LandXML version="1.2"><Units><Imperial linearUnit="foot"/></Units><Surfaces>${tri}</Surfaces></LandXML>`, levelId: "L1" } as never);
    const out = exported(m.head);
    const el = surfaces(m.head)[0];
    if (!el) throw new Error("no surface");
    const [set] = faceSets(out.file, byGuid(out.file, out.report.globalIds[el.id]));
    const mesh = meshOf(out.file, set as ReadEntity);
    const tops = mesh.corners.slice(3).map((p) => Math.round(p[2] / FT * 100) / 100).sort();
    expect(tops).toEqual([10, 11, 12]);
    // The base is flat, 300 mm below the lowest point.
    expect(new Set(mesh.corners.slice(0, 3).map((p) => p[2]))).toEqual(new Set([Math.round((10 * FT - 300) * 100) / 100]));
    expect(ofType(out.file, "IFCTRIANGULATEDFACESET").length).toBeGreaterThan(0);
  });
});
