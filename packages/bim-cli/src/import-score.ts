import { createHash } from "node:crypto";
import { compareIfcImportScores, isIfcImportScore, scoreIfcImport, type IfcImportScore, type IfcImportScoreComparison, type IfcImportShapes, type IfcShapeMeasure } from "@permitzip/bim-ifc";
import { hostLineOf, type ModelState } from "@permitzip/bim-kernel";
import { modelSolids, type Solid } from "@permitzip/bim-viewer-3d/native-geometry";
import { UsageError } from "./options";
import type { MutinyIo, Parsed } from "./cli";

/**
 * `mutiny score import <file.ifc>`: how an IFC file comes into MutinyBIM, per
 * object and in total (`scoreIfcImport` in @permitzip/bim-ifc), with shapes
 * measured here: the original by web-ifc, the native records by the 3D view's
 * own solids (`modelSolids`). `mutiny score compare <before.json> <after.json>`
 * and `--against` fail when a number gets worse.
 *
 * web-ifc keeps memory between files in one process, so each run opens one
 * file in a fresh IfcAPI and closes it; score many files one process each.
 */

type Mutable3 = [number, number, number];
type Mutable2 = [number, number];

/** Whether a triangle list is closed, with every face turned the same way: each edge used once in each direction. */
export function closedAndOriented(keys: readonly string[], indices: ArrayLike<number>): boolean {
  const edges = new Map<string, number>();
  let tris = 0;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const t = [keys[indices[i]!]!, keys[indices[i + 1]!]!, keys[indices[i + 2]!]!];
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    tris++;
    for (let k = 0; k < 3; k++) {
      const e = `${t[k]}|${t[(k + 1) % 3]}`;
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  if (tris === 0) return false;
  for (const [e, n] of edges) {
    if (n !== 1) return false;
    const [a, b] = e.split("|");
    if (edges.get(`${b}|${a}`) !== 1) return false;
  }
  return true;
}

/** A measure grown triangle by triangle; volume by signed tetrahedra about the first point. */
class Grower {
  readonly min: Mutable3 = [Infinity, Infinity, Infinity];
  readonly max: Mutable3 = [-Infinity, -Infinity, -Infinity];
  volumeM3 = 0;
  triangles = 0;
  closed = true;
  angled = false;
  /** The pieces' shared plan direction, radians in [0, π); null once two pieces disagree. */
  private yaw: number | null | undefined;
  private readonly along: Mutable2 = [Infinity, -Infinity];
  private readonly across: Mutable2 = [Infinity, -Infinity];

  /** Set once, before any point: the one plan direction to measure along (a door's or window's host wall), whatever way its pieces face. */
  private fixed = false;

  get isAlongWall(): boolean {
    return this.fixed;
  }

  /** Measure along this plan direction, radians, and ignore the pieces' own. */
  alongWall(yaw: number): void {
    this.yaw = ((yaw % Math.PI) + Math.PI) % Math.PI;
    this.fixed = true;
    this.angled = !quarterTurn(yaw);
  }

  /** The plan direction of the piece about to be added (its local length). */
  facing(yaw: number | null): void {
    if (this.fixed) return;
    if (yaw === null) {
      this.yaw = null; // A piece without a readable axis must not drop out of a partial projection.
      return;
    }
    const y = ((yaw % Math.PI) + Math.PI) % Math.PI;
    if (this.yaw === undefined) this.yaw = y;
    else if (this.yaw !== null) {
      const d = Math.abs(this.yaw - y);
      if (Math.min(d, Math.PI - d) > SAME_WAY) this.yaw = null;
    }
  }

  point(p: readonly number[]): void {
    for (let d = 0; d < 3; d++) {
      if (p[d]! < this.min[d]!) this.min[d] = p[d]!;
      if (p[d]! > this.max[d]!) this.max[d] = p[d]!;
    }
    if (typeof this.yaw === "number") {
      const ux = Math.cos(this.yaw), uy = Math.sin(this.yaw);
      const on = p[0]! * ux + p[1]! * uy, off = -p[0]! * uy + p[1]! * ux;
      if (on < this.along[0]) this.along[0] = on;
      if (on > this.along[1]) this.along[1] = on;
      if (off < this.across[0]) this.across[0] = off;
      if (off > this.across[1]) this.across[1] = off;
    }
  }

  private plan(): IfcShapeMeasure["plan"] | undefined {
    // Every point is projected on the first piece's direction, so pieces within SAME_WAY of it share one frame.
    if (typeof this.yaw !== "number" || !(this.along[1] >= this.along[0])) return undefined;
    return { along: [Math.cos(this.yaw), Math.sin(this.yaw)], alongMm: [...this.along], acrossMm: [...this.across] };
  }

  /** One piece: points in mm (model frame), its triangles, whether it is closed. Adds |signed volume| when closed. */
  piece(points: readonly (readonly number[])[], indices: ArrayLike<number>, closed: boolean): void {
    let v = 0;
    const o = points[0];
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = points[indices[i]!]!, b = points[indices[i + 1]!]!, c = points[indices[i + 2]!]!;
      this.point(a);
      this.point(b);
      this.point(c);
      this.triangles++;
      if (!o) continue;
      const A = [a[0]! - o[0]!, a[1]! - o[1]!, a[2]! - o[2]!], B = [b[0]! - o[0]!, b[1]! - o[1]!, b[2]! - o[2]!], C = [c[0]! - o[0]!, c[1]! - o[1]!, c[2]! - o[2]!];
      v += (A[0]! * (B[1]! * C[2]! - B[2]! * C[1]!) - A[1]! * (B[0]! * C[2]! - B[2]! * C[0]!) + A[2]! * (B[0]! * C[1]! - B[1]! * C[0]!)) / 6;
    }
    this.volumeM3 += Math.abs(v) / 1e9;
    this.closed &&= closed;
  }

  /** A closed solid of known volume (a box, a cylinder), given its corner points. */
  solid(points: readonly (readonly number[])[], volumeM3: number): void {
    for (const p of points) this.point(p);
    this.volumeM3 += volumeM3;
    this.triangles += 12;
  }

  measure(): IfcShapeMeasure | null {
    if (this.triangles === 0) return null;
    const plan = this.plan();
    return { minMm: [...this.min], maxMm: [...this.max], volumeM3: this.volumeM3, closed: this.closed, triangles: this.triangles, ...(this.angled ? { angled: true } : {}), ...(plan ? { plan } : {}) };
  }
}

const SAME_WAY = (0.5 * Math.PI) / 180;

const weldKey = (x: number, y: number, z: number) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;

/** The model plan direction, radians, of the first horizontal axis of a piece's own frame (web-ifc: column-major, Y up); null when none is level. */
function ownPlanYaw(T: ArrayLike<number>): number | null {
  for (const k of [0, 4, 8]) {
    const x = T[k]!, up = T[k + 1]!, z = T[k + 2]!;
    const flat = Math.hypot(x, z);
    if (flat > 1e-9 && Math.abs(up) <= flat * 1e-6) return Math.atan2(-z, x);
  }
  return null;
}

/**
 * Every product's own mesh as web-ifc draws it, by GlobalId: millimetres, Z up, no recentring. Openings are
 * included, each with its plan frame in its own axes, so the score can compare the hole a door or window fills.
 */
export async function measureIfcWithWebIfc(bytes: Uint8Array): Promise<{ readonly measures: Map<string, IfcShapeMeasure>; readonly engine: string }> {
  const WebIFC = (await import("web-ifc")) as typeof import("web-ifc");
  const api = new WebIFC.IfcAPI();
  await api.Init();
  const version: unknown = api.GetVersion();
  api.SetLogLevel(WebIFC.LogLevel.LOG_LEVEL_OFF);
  const growers = new Map<string, Grower>();
  const guidOf = new Map<number, string>();
  const framed = new Set<number>();
  const fillers = new Set<number>([WebIFC.IFCDOOR, WebIFC.IFCDOORSTANDARDCASE, WebIFC.IFCWINDOW, WebIFC.IFCWINDOWSTANDARDCASE]);
  const id = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false, CIRCLE_SEGMENTS: 48 });
  try {
    const guid = (expressId: number): string => {
      let g = guidOf.get(expressId);
      if (g === undefined) {
        const row = api.GetLine(id, expressId) as { type: number; GlobalId?: { value?: unknown } } | undefined;
        const v = row?.GlobalId?.value;
        // Keep the source body's own axes too. A plan box mixes width and depth on a diagonal.
        if (row && fillers.has(row.type)) framed.add(expressId);
        g = typeof v === "string" ? v : "";
        guidOf.set(expressId, g);
      }
      return g;
    };
    const onMesh = (mesh: import("web-ifc").FlatMesh, ownFrame = false) => {
      const g = guid(mesh.expressID);
      if (!g) return;
      const grower = growers.get(g) ?? new Grower();
      const project = ownFrame || framed.has(mesh.expressID);
      for (let k = 0; k < mesh.geometries.size(); k++) {
        const placed = mesh.geometries.get(k);
        const T = placed.flatTransformation;
        if (project) grower.facing(ownPlanYaw(T));
        const geometry = api.GetGeometry(id, placed.geometryExpressID);
        try {
          const v = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
          const ix = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize());
          const n = Math.floor(v.length / 6);
          const points: number[][] = new Array(n);
          const keys: string[] = new Array(n);
          for (let i = 0; i < n; i++) {
            const x = v[i * 6]!, y = v[i * 6 + 1]!, z = v[i * 6 + 2]!;
            keys[i] = weldKey(x, y, z);
            const X = T[0]! * x + T[4]! * y + T[8]! * z + T[12]!;
            const Y = T[1]! * x + T[5]! * y + T[9]! * z + T[13]!;
            const Z = T[2]! * x + T[6]! * y + T[10]! * z + T[14]!;
            // web-ifc draws metres, Y up; the model frame is millimetres, Z up.
            points[i] = [X * 1000, -Z * 1000, Y * 1000];
          }
          if (ix.length >= 3) grower.piece(points, ix, closedAndOriented(keys, ix));
        } finally {
          (geometry as { delete?: () => void }).delete?.();
        }
      }
      growers.set(g, grower);
    };
    // web-ifc passes more arguments (an index, a total): only the mesh is ours to read.
    api.StreamAllMeshes(id, (m) => onMesh(m));
    // Spaces are not streamed with the rest.
    api.StreamAllMeshesWithTypes(id, [WebIFC.IFCSPACE], (m) => onMesh(m));
    // Openings are not streamed with the rest either: the holes doors and windows fill, measured in their own frame.
    api.StreamAllMeshesWithTypes(id, [WebIFC.IFCOPENINGELEMENT, WebIFC.IFCOPENINGSTANDARDCASE], (m) => onMesh(m, true));
  } finally {
    api.CloseModel(id);
    (api as { Dispose?: () => void }).Dispose?.();
  }
  const measures = new Map<string, IfcShapeMeasure>();
  for (const [g, grower] of growers) {
    const m = grower.measure();
    if (m) measures.set(g, m);
  }
  return { measures, engine: `web-ifc ${typeof version === "string" ? version : "?"}` };
}

const quarterTurn = (yaw: number) => {
  const deg = (((yaw * 180) / Math.PI) % 90 + 90) % 90;
  return Math.min(deg, 90 - deg) <= 0.5;
};

/** The plan direction, radians, of the wall a door or window (an opening record) is in; null for anything else. */
function hostWallYaw(model: ModelState, elementId: string): number | null {
  const el = model.elements?.[elementId];
  if (!el || el.kind !== "opening") return null;
  const host = model.elements[el.hostId];
  const line = host ? hostLineOf(host, model.elements) : null;
  if (!line) return null;
  const dx = line.end.x - line.start.x, dy = line.end.y - line.start.y;
  return dx === 0 && dy === 0 ? null : Math.atan2(dy, dx);
}

/** What the 3D view draws for each record, by element id: millimetres, Z up. */
export function measureNativeSolids(model: ModelState, solids: readonly Solid[] = modelSolids(model)): Map<string, IfcShapeMeasure> {
  const growers = new Map<string, Grower>();
  for (const s of solids) {
    let grower = growers.get(s.elementId);
    if (!grower) {
      grower = new Grower();
      // A door's or window's body is drawn in model coordinates, so its pieces' yaw says nothing about where its wall
      // runs: measure it along its host wall, which may run any way.
      const wallYaw = hostWallYaw(model, s.elementId);
      if (wallYaw !== null) grower.alongWall(wallYaw);
      growers.set(s.elementId, grower);
    }
    const cy = Math.cos(s.yaw ?? 0), sy = Math.sin(s.yaw ?? 0), cp = Math.cos(s.pitch ?? 0), sp = Math.sin(s.pitch ?? 0);
    // Local scene metres (x along, y up, z across) -> pitch about z, yaw about up -> scene -> model mm.
    const place = (x: number, y: number, z: number): number[] => {
      const x1 = x * cp - y * sp, y1 = x * sp + y * cp;
      const X = x1 * cy + z * sy + s.center[0], Z = -x1 * sy + z * cy + s.center[2], Y = y1 + s.center[1];
      return [X * 1000, -Z * 1000, Y * 1000];
    };
    if (!quarterTurn(s.yaw ?? 0) && !grower.isAlongWall) grower.angled = true;
    // Model plan direction of the piece's local X: scene (cos, 0, -sin) -> model (cos, sin).
    grower.facing(s.yaw ?? 0);
    const [a, b, c] = s.size;
    if (s.shape === "box") {
      const corners: number[][] = [];
      for (const i of [-0.5, 0.5]) for (const j of [-0.5, 0.5]) for (const k of [-0.5, 0.5]) corners.push(place(i * a, j * b, k * c));
      grower.solid(corners, a * b * c);
    } else if (s.shape === "cylinder") {
      const r = b / 2;
      const ring: number[][] = [];
      for (let t = 0; t < 360; t += 5) {
        const u = r * Math.cos((t * Math.PI) / 180), w = r * Math.sin((t * Math.PI) / 180);
        for (const e of [-0.5, 0.5]) ring.push(s.vertical ? place(u, e * a, w) : place(e * a, u, w));
      }
      grower.solid(ring, Math.PI * r * r * a);
    } else if (s.mesh) {
      const p = s.mesh.positions;
      const n = Math.floor(p.length / 3);
      const points: number[][] = new Array(n);
      const keys: string[] = new Array(n);
      for (let i = 0; i < n; i++) {
        points[i] = place(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
        keys[i] = weldKey(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
      }
      grower.piece(points, s.mesh.indices, closedAndOriented(keys, s.mesh.indices));
    }
  }
  const out = new Map<string, IfcShapeMeasure>();
  for (const [id, grower] of growers) {
    const m = grower.measure();
    if (m) out.set(id, m);
  }
  return out;
}

/** The shape port for `scoreIfcImport`, with web-ifc reading the original. */
export async function webIfcShapes(bytes: Uint8Array): Promise<IfcImportShapes> {
  const { measures, engine } = await measureIfcWithWebIfc(bytes);
  return { original: measures, engine, native: (model) => measureNativeSolids(model) };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const label = (r: IfcImportScore["objects"][number]) => `${r.entity} ${r.globalId}${r.name ? ` "${r.name.slice(0, 40)}"` : ""}`;

/** The score as a person reads it. */
export function scoreText(s: IfcImportScore, max = 15): string {
  const c = s.counts;
  const { offMm, volumePct } = s.limits;
  const trimMm = (s.limits as { readonly trimMm?: number }).trimMm;
  const lines = [
    `${s.file.name}${s.file.digest ? `  ${s.file.digest.slice(0, 19)}…` : ""}  (${s.file.schema || "no schema"})`,
    `  objects in the file           ${c.objects}: ${c.withShape} with a shape${c.drawable === null ? ", shapes not measured" : `, ${c.drawable} drawn by ${s.engine}`}`,
    `  native after landing          ${c.native}: ${c.within} within ${offMm} mm and ${volumePct}%, ${c.notChecked} not checked (open mesh, box within ${offMm} mm), ${c.off} off, ${c.noBody} with no 3D body, ${c.notMeasured} not measured`,
    `  redrawn as our own type       ${c.redrawn}: ${c.redrawnWithin} within ${offMm} mm (position, width, height; doors and windows along their wall, against the size and opening the file states when it states them), ${c.redrawnOff} off, ${c.redrawnNotChecked ?? 0} not checked (at an angle, pieces facing different ways, or a size not compared), ${c.redrawnNoBody} with no 3D body, ${c.redrawnNotMeasured} not measured`,
    `  size not compared             ${c.redrawnSizeNotCompared ?? 0} doors and windows whose stated size nothing in the file confirms (no opening drawn, and a body that differs from it): not checked, neither within nor off`,
    `  frame trim or gap in the file ${c.redrawnBodyDiffers ?? 0} doors and windows whose body in the file is more than ${offMm} mm from our hole but within ${trimMm ?? "?"} mm on every side (trim, a fitting gap); that alone doesn't make one off`,
    `  linked                        ${c.linked}`,
    `  never mentioned by the import ${c.notMentioned}`,
  ];
  if (s.linkedReasons.length > 0) {
    lines.push("  linked, by reason:");
    for (const r of s.linkedReasons.slice(0, max)) lines.push(`    ${String(r.count).padStart(5)}  ${r.reason.slice(0, 140)}`);
    if (s.linkedReasons.length > max) lines.push(`    … ${plural(s.linkedReasons.length - max, "more reason")} (see --json)`);
  }
  const from = (v: number | null | undefined, what: string) => (v === null || v === undefined ? `no stated ${what}` : v === 0 ? `matches the stated ${what}` : `${v} mm from the stated ${what}`);
  const stated = (r: IfcImportScore["objects"][number]) => `${from(r.statedWidthMm, "width")}, ${from(r.statedHeightMm, "height")}`
    + `${r.openingOffMm === undefined ? "; no opening drawn" : `; our hole against the file's opening: ${r.openingOffMm} mm apart, width ${r.openingWidthMm === null || r.openingWidthMm === undefined ? "not compared" : `${r.openingWidthMm} mm`} and height ${r.openingHeightMm} mm different`}`
    + `${r.ownBodyOffMm ? `; our body ${r.ownBodyOffMm} mm from our hole` : ""}${r.bodyBeyondTrim ? "; the file's body is too far from the hole to be trim" : ""}`;
  const body = (r: IfcImportScore["objects"][number]) => `position ${r.offMm} mm, width ${r.widthMm ?? "not compared"}${r.widthMm === null ? "" : " mm"}, height ${r.heightMm} mm`;
  const off = s.objects.filter((r) => r.fit === "off").sort((a, b) => Math.max(b.offMm ?? 0, b.widthMm ?? 0, b.heightMm ?? 0) - Math.max(a.offMm ?? 0, a.widthMm ?? 0, a.heightMm ?? 0));
  if (off.length > 0) {
    lines.push("  off by more than the limits, worst first:");
    for (const r of off.slice(0, max)) {
      const depth = r.depthMm === undefined ? "" : `, depth in the wall ${r.depthMm ?? "not compared"}${r.depthMm === null ? "" : " mm"}`;
      const how = r.judgedBy === "stated" ? `${stated(r)}; body: ${body(r)}${depth}` : r.outcome === "redrawn" ? `position ${r.offMm} mm${depth}, width ${r.widthMm ?? "not compared"}${r.widthMm === null ? "" : " mm"}, height ${r.heightMm} mm` : `${r.offMm} mm${r.volumePct === null || r.volumePct === undefined ? "" : `, volume ${r.volumePct}%`}`;
      lines.push(`    ${label(r)} -> ${r.elementId}: ${how}`);
    }
    if (off.length > max) lines.push(`    … ${off.length - max} more (see --json)`);
  }
  const differs = s.objects.filter((r) => r.bodyDiffers === true);
  if (differs.length > 0) {
    lines.push("  frame trim or gap in the file (alone not off), largest first:");
    const worst = (r: IfcImportScore["objects"][number]) => Math.max(r.offMm ?? 0, r.widthMm ?? 0, r.heightMm ?? 0);
    for (const r of [...differs].sort((a, b) => worst(b) - worst(a)).slice(0, max)) lines.push(`    ${label(r)} -> ${r.elementId}: body ${body(r)}; ${stated(r)}`);
    if (differs.length > max) lines.push(`    … ${differs.length - max} more (see --json)`);
  }
  const unseen = s.objects.filter((r) => r.sizeNotCompared === true);
  if (unseen.length > 0) {
    lines.push("  size not compared (stated, nothing in the file to check it against):");
    for (const r of unseen.slice(0, max)) lines.push(`    ${label(r)} -> ${r.elementId}: body ${body(r)}; ${stated(r)}`);
    if (unseen.length > max) lines.push(`    … ${unseen.length - max} more (see --json)`);
  }
  const missing = s.objects.filter((r) => r.outcome === "not_mentioned");
  if (missing.length > 0) {
    lines.push("  never mentioned:");
    for (const r of missing.slice(0, max)) lines.push(`    ${label(r)}`);
    if (missing.length > max) lines.push(`    … ${missing.length - max} more (see --json)`);
  }
  for (const note of s.notes) lines.push(`  note: ${note}`);
  return lines.join("\n");
}

/** The newer run is worse: a count, or any one object, even if others got better. */
const isWorse = (c: IfcImportScoreComparison): boolean => c.worse.length > 0 || c.objectsWorse.length > 0;

/** A file the command can't use: said in one line, exit 2, without the whole usage text. */
class BadInput extends Error {}

/** A comparison as a person reads it. */
export function comparisonText(c: IfcImportScoreComparison, max = 15): string {
  const lines: string[] = [];
  for (const m of c.mismatch) lines.push(`can't compare: ${m}`);
  if (!isWorse(c) && c.mismatch.length === 0) lines.push("nothing got worse: no number and no object.");
  for (const w of c.worse) lines.push(`worse: ${w.count} ${w.before} -> ${w.after}`);
  for (const b of c.better) lines.push(`better: ${b.count} ${b.before} -> ${b.after}`);
  if (c.objectsWorse.length > 0) lines.push(`worse: ${plural(c.objectsWorse.length, "object")}`);
  for (const o of c.objectsWorse.slice(0, max)) lines.push(`  ${o.entity} ${o.globalId}: ${o.before} -> ${o.after}`);
  if (c.objectsWorse.length > max) lines.push(`  … ${c.objectsWorse.length - max} more objects (see --json)`);
  return lines.join("\n");
}

async function readScore(io: MutinyIo, path: string): Promise<IfcImportScore> {
  const bytes = await io.readFileIfExists(path);
  if (!bytes) throw new BadInput(`There is no file ${path}.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new BadInput(`${path} is not JSON. Give a score written by \`mutiny score import --out\`.`);
  }
  if (!isIfcImportScore(parsed)) {
    throw new BadInput(`${path} is not an import score. Give a score written by \`mutiny score import --out\`.`);
  }
  return parsed;
}

export const SCORE_USAGE = "mutiny score import <file.ifc> [--out <score.json>] [--against <before.json>] [--no-shapes] [--json]\n       mutiny score compare <before.json> <after.json> [--json]";

/** `mutiny score …`; 0 done, 1 a number or an object got worse (or the runs can't be compared), 2 bad arguments or files. */
export async function runScoreCommand(io: MutinyIo, p: Parsed, out: (body: unknown, text?: string) => void): Promise<number> {
  try {
    return await runScore(io, p, out);
  } catch (err) {
    if (!(err instanceof BadInput)) throw err;
    io.stderr(err.message);
    return 2;
  }
}

async function runScore(io: MutinyIo, p: Parsed, out: (body: unknown, text?: string) => void): Promise<number> {
  const [what, ...files] = p.positional;
  for (const [flag, value] of p.named) {
    if (what !== "import" || !value || (flag !== "out" && flag !== "against")) throw new UsageError(`Use ${SCORE_USAGE}`);
  }
  for (const flag of p.on) {
    if (flag !== "json" && !(what === "import" && flag === "no-shapes")) throw new UsageError(`Use ${SCORE_USAGE}`);
  }
  const compareAgainst = async (before: IfcImportScore, after: IfcImportScore, text: string, body: unknown): Promise<number> => {
    const comparison = compareIfcImportScores(before, after);
    out({ ...(body as object), comparison }, `${text}\n${comparisonText(comparison)}`);
    return isWorse(comparison) || comparison.mismatch.length > 0 ? 1 : 0;
  };
  if (what === "compare") {
    const [a, b] = files;
    if (!a || !b || files.length !== 2) throw new UsageError(`Use ${SCORE_USAGE}`);
    const before = await readScore(io, a);
    const after = await readScore(io, b);
    return compareAgainst(before, after, `${a} -> ${b}`, {});
  }
  if (what !== "import" || files.length !== 1) throw new UsageError(`Use ${SCORE_USAGE}`);
  const file = files[0]!;
  const bytes = await io.readFileIfExists(file);
  if (!bytes) throw new BadInput(`There is no file ${file}.`);
  const against = p.named.get("against");
  const before = against ? await readScore(io, against) : null;
  const text = new TextDecoder().decode(bytes);
  if (!/^\s*ISO-10303-21\s*;/.test(text)) throw new BadInput(`${file} is not an IFC (STEP) file: it doesn't start with ISO-10303-21;`);
  const digest = `sha384:${createHash("sha384").update(bytes).digest("hex")}`;
  const shapes = p.on.has("no-shapes") ? undefined : await webIfcShapes(bytes);
  let score: IfcImportScore;
  try {
    score = scoreIfcImport(text, { fileName: file.split(/[\\/]/).pop() ?? file, digest, ...(shapes ? { shapes } : {}) });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("STEP:")) throw new BadInput(`${file} can't be read: ${err.message}`);
    // The import itself failed on this file: that is the score's answer, not a crash of the command.
    io.stderr(`The import failed on ${file}, so nothing of it would come in: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  const target = p.named.get("out");
  if (target) {
    if (!io.writeNewFile) throw new BadInput("This host cannot write a score without replacing an existing file.");
    const written = await io.writeNewFile(target, new TextEncoder().encode(`${JSON.stringify(score, null, 2)}\n`));
    if (!written) throw new BadInput(`${target} is already there. Choose a new score filename.`);
  }
  const shown = scoreText(score) + (target ? `\n  wrote ${target}` : "");
  if (before) return compareAgainst(before, score, shown, score);
  out(score, shown);
  return 0;
}
