import {
  ACadVersion,
  CadDocument,
  Circle,
  Color,
  DwgWriter,
  DxfWriter,
  Face3D,
  Layer,
  Line,
  LwPolyline,
  LwPolylineVertex,
  TextEntity,
  UnitsType,
  XY,
  XYZ,
  type Entity,
} from "@node-projects/acad-ts";
import {
  buildSheetSceneFor,
  buildViewScene,
  elementsOfKind,
  type ModelState,
  type Primitive,
  type SheetScene,
} from "@permitzip/bim-kernel";
import {
  extractExportScene,
  registerBuiltinExportTarget,
  type ExportDetail,
  type ExportScope,
  type ExportTargetDef,
  type ExportTargetInput,
  type ExportTargetOutput,
  type ExportUnit,
} from "@permitzip/bim-kernel/formats";

export type CadDwgVersion = "AC1015" | "AC1018" | "AC1024" | "AC1032";

export interface ExportCadOptions {
  /** Linear drawing unit (`"in"` | `"ft"` | `"mm"` | `"m"`). Default: `"in"` (imperial CAD standard). */
  readonly unit?: ExportUnit;
  /** AutoCAD release version for DWG/DXF output (default `"AC1018"` R2004). */
  readonly version?: CadDwgVersion;
  /** Geometry detail for 3D model/level/elements exports (default `"medium"`). */
  readonly detail?: ExportDetail;
  /** Center horizontal bounds at `(0, 0)` with base at `z = 0` for 3D exports. */
  readonly centerAtOrigin?: boolean;
  /** Export mode for model/level/elements scopes: `"3d"` (3D faces + edges, default) or `"2d"` (flat XY projection). */
  readonly mode?: "3d" | "2d";
}

export interface CadTargetOutput extends ExportTargetOutput {
  readonly cadVersion: CadDwgVersion;
  readonly unit: ExportUnit;
  readonly layerNames: readonly string[];
}

const UNIT_SCALE_FROM_MM: Readonly<Record<ExportUnit, number>> = {
  mm: 1,
  m: 0.001,
  in: 1 / 25.4,
  ft: 1 / 304.8,
};

const UNIT_TO_INSUNITS: Readonly<Record<ExportUnit, UnitsType>> = {
  in: UnitsType.Inches,
  ft: UnitsType.Feet,
  mm: UnitsType.Millimeters,
  m: UnitsType.Meters,
};

const VERSION_MAP: Readonly<Record<CadDwgVersion, ACadVersion>> = {
  AC1015: ACadVersion.AC1015,
  AC1018: ACadVersion.AC1018,
  AC1024: ACadVersion.AC1024,
  AC1032: ACadVersion.AC1032,
};

const VALID_UNITS = new Set<ExportUnit>(["mm", "m", "in", "ft"]);
const VALID_VERSIONS = new Set<CadDwgVersion>(["AC1015", "AC1018", "AC1024", "AC1032"]);
const VALID_DETAILS = new Set<ExportDetail>(["fine", "medium", "coarse"]);

function parseCadOptions(raw: Readonly<Record<string, unknown>> | undefined): Required<Pick<ExportCadOptions, "unit" | "version" | "detail" | "mode">> & { readonly centerAtOrigin?: boolean } {
  const unit: ExportUnit = typeof raw?.unit === "string" && VALID_UNITS.has(raw.unit as ExportUnit) ? (raw.unit as ExportUnit) : "in";
  const version: CadDwgVersion = typeof raw?.version === "string" && VALID_VERSIONS.has(raw.version as CadDwgVersion) ? (raw.version as CadDwgVersion) : "AC1018";
  const detail: ExportDetail = typeof raw?.detail === "string" && VALID_DETAILS.has(raw.detail as ExportDetail) ? (raw.detail as ExportDetail) : "medium";
  const mode: "3d" | "2d" = raw?.mode === "2d" ? "2d" : "3d";
  const centerAtOrigin = typeof raw?.centerAtOrigin === "boolean" ? raw.centerAtOrigin : undefined;
  return { unit, version, detail, mode, ...(centerAtOrigin !== undefined ? { centerAtOrigin } : {}) };
}

/** Deterministic pseudo-GUID from a seed string so identical inputs emit byte-identical DWG/DXF files. */
function deterministicGuid(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x01000193) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31), 0x01000193) >>> 0;
    h4 = Math.imul(h4 ^ (ch + 17 * i), 0x01000193) >>> 0;
  }
  const hex = (n: number) => n.toString(16).padStart(8, "0").toUpperCase();
  const s = `${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}`;
  return `{${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}}`;
}

function safeTimestamp(iso: string): Date {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? new Date("2026-01-01T00:00:00.000Z") : parsed;
}

function createDeterministicDoc(version: CadDwgVersion, unit: ExportUnit, timeStamp: string, seed: string): CadDocument {
  const doc = new CadDocument(VERSION_MAP[version]);
  const dt = safeTimestamp(timeStamp);
  if (doc.header) {
    doc.header.insUnits = UNIT_TO_INSUNITS[unit];
    doc.header.createDateTime = dt;
    doc.header.updateDateTime = dt;
    doc.header.universalCreateDateTime = dt;
    doc.header.universalUpdateDateTime = dt;
    doc.header.fingerPrintGuid = deterministicGuid(`${seed}:fp`);
    doc.header.versionGuid = deterministicGuid(`${seed}:ver`);
  }
  if (doc.summaryInfo) {
    doc.summaryInfo.createdDate = dt;
    doc.summaryInfo.modifiedDate = dt;
  }
  return doc;
}

interface LayerSpec {
  readonly name: string;
  readonly aci: number;
}

const KIND_LAYER_MAP: Readonly<Record<string, LayerSpec>> = {
  wall: { name: "A-WALL", aci: 7 },
  opening: { name: "A-DOOR", aci: 3 },
  slab: { name: "A-FLOR", aci: 8 },
  ceiling: { name: "A-CLNG", aci: 9 },
  "architecture.roof": { name: "A-ROOF", aci: 6 },
  "architecture.stair": { name: "A-STRS", aci: 2 },
  "architecture.curtain_wall": { name: "A-GLAZ", aci: 4 },
  column: { name: "S-COLS", aci: 1 },
  beam: { name: "S-BEAM", aci: 1 },
  "structural.footing": { name: "S-FNDN", aci: 8 },
  run_segment: { name: "M-RUNS", aci: 5 },
  run_fitting: { name: "M-FITT", aci: 5 },
  duct_segment: { name: "M-DUCT", aci: 4 },
  part: { name: "G-EQPM", aci: 3 },
  grid: { name: "A-GRID", aci: 8 },
};

function layerSpecForKind(kind: string): LayerSpec {
  const direct = KIND_LAYER_MAP[kind];
  if (direct) return direct;
  if (kind.startsWith("civil.")) return { name: "C-SITE", aci: 3 };
  if (kind.startsWith("structural.")) return { name: "S-FRAM", aci: 1 };
  if (kind.startsWith("architecture.")) return { name: "A-ARCH", aci: 7 };
  if (kind.startsWith("electrical.")) return { name: "E-POWR", aci: 1 };
  if (kind.startsWith("plumbing.")) return { name: "P-PIPE", aci: 5 };
  if (kind.startsWith("mechanical.")) return { name: "M-HVAC", aci: 4 };
  return { name: "G-MODL", aci: 7 };
}

function makeLayerCache(doc: CadDocument): { readonly get: (name: string, aci?: number) => Layer; readonly names: () => string[] } {
  const byName = new Map<string, Layer>();
  for (const existing of doc.layers ?? []) {
    byName.set(existing.name.toUpperCase(), existing);
  }
  const get = (name: string, aci = 7): Layer => {
    const key = name.toUpperCase();
    const hit = byName.get(key);
    if (hit) return hit;
    const layer = new Layer(name);
    layer.color = new Color(aci);
    doc.layers?.add(layer);
    byName.set(key, layer);
    return layer;
  };
  return { get, names: () => [...byName.values()].map((l) => l.name) };
}

function addEntity(doc: CadDocument, ent: Entity, layer: Layer): void {
  ent.layer = layer;
  doc.entities?.add(ent);
}

function populateFrom3dScope(
  doc: CadDocument,
  model: ModelState,
  scope: Extract<ExportScope, { kind: "model" | "level" | "elements" }>,
  opts: { readonly unit: ExportUnit; readonly detail: ExportDetail; readonly centerAtOrigin?: boolean; readonly mode: "3d" | "2d" },
): { readonly entities: number; readonly faces: number; readonly edges: number; readonly objects: number; readonly warnings: readonly string[] } {
  const scene = extractExportScene(model, scope, {
    doublePrecision: true,
    detail: opts.detail,
    ...(opts.centerAtOrigin !== undefined ? { centerAtOrigin: opts.centerAtOrigin } : {}),
  });
  const scale = UNIT_SCALE_FROM_MM[opts.unit];
  const layers = makeLayerCache(doc);
  let faces = 0;
  let edges = 0;

  for (const node of scene.nodes) {
    const spec = layerSpecForKind(node.kind);
    const layer = layers.get(spec.name, spec.aci);
    const pos = node.positions;
    const idx = node.indices;
    if (opts.mode === "2d") {
      // Emit unique XY boundary edges for lightweight 2D plan CAD export
      const seenEdges = new Set<string>();
      for (let i = 0; i + 2 < idx.length; i += 3) {
        const tri = [idx[i]!, idx[i + 1]!, idx[i + 2]!] as const;
        for (let e = 0; e < 3; e++) {
          const i0 = tri[e]!;
          const i1 = tri[(e + 1) % 3]!;
          const x0 = Math.round((pos[i0 * 3] ?? 0) * scale * 1000) / 1000;
          const y0 = Math.round((pos[i0 * 3 + 1] ?? 0) * scale * 1000) / 1000;
          const x1 = Math.round((pos[i1 * 3] ?? 0) * scale * 1000) / 1000;
          const y1 = Math.round((pos[i1 * 3 + 1] ?? 0) * scale * 1000) / 1000;
          if (Math.hypot(x1 - x0, y1 - y0) < 1e-4) continue;
          const k = x0 < x1 || (x0 === x1 && y0 < y1) ? `${x0},${y0}|${x1},${y1}` : `${x1},${y1}|${x0},${y0}`;
          if (seenEdges.has(k)) continue;
          seenEdges.add(k);
          const line = new Line();
          line.startPoint = new XYZ(x0, y0, 0);
          line.endPoint = new XYZ(x1, y1, 0);
          addEntity(doc, line, layer);
          edges += 1;
        }
      }
      continue;
    }

    // 3D mode: emit Face3D triangles for solid fidelity in AutoCAD / Revit / BricsCAD
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const i0 = idx[i]!;
      const i1 = idx[i + 1]!;
      const i2 = idx[i + 2]!;
      const p0 = new XYZ((pos[i0 * 3] ?? 0) * scale, (pos[i0 * 3 + 1] ?? 0) * scale, (pos[i0 * 3 + 2] ?? 0) * scale);
      const p1 = new XYZ((pos[i1 * 3] ?? 0) * scale, (pos[i1 * 3 + 1] ?? 0) * scale, (pos[i1 * 3 + 2] ?? 0) * scale);
      const p2 = new XYZ((pos[i2 * 3] ?? 0) * scale, (pos[i2 * 3 + 1] ?? 0) * scale, (pos[i2 * 3 + 2] ?? 0) * scale);
      const face = new Face3D();
      face.firstCorner = p0;
      face.secondCorner = p1;
      face.thirdCorner = p2;
      face.fourthCorner = p2;
      addEntity(doc, face, layer);
      faces += 1;
    }
  }

  // Include structural/datum grids on A-GRID for model and level scopes
  if (scope.kind === "model" || scope.kind === "level") {
    const gridLayer = layers.get("A-GRID", 8);
    const originMm = scene.facts.originMm ?? [0, 0, 0];
    const ox = scene.centered ? originMm[0] : 0;
    const oy = scene.centered ? originMm[1] : 0;
    const oz = scene.centered ? originMm[2] : 0;
    for (const grid of elementsOfKind(model.elements, "grid")) {
      const line = new Line();
      line.startPoint = new XYZ((grid.start.x - ox) * scale, (grid.start.y - oy) * scale, opts.mode === "2d" ? 0 : -oz * scale);
      line.endPoint = new XYZ((grid.end.x - ox) * scale, (grid.end.y - oy) * scale, opts.mode === "2d" ? 0 : -oz * scale);
      addEntity(doc, line, gridLayer);
      edges += 1;
    }
  }

  return { entities: faces + edges, faces, edges, objects: scene.nodes.length, warnings: scene.warnings };
}

function populateFromPrimitives(
  doc: CadDocument,
  prims: readonly Primitive[],
  mapPt: (p: { readonly x: number; readonly y: number }) => { readonly x: number; readonly y: number },
  sizeScale: number,
): { readonly entities: number; readonly lines: number; readonly circles: number; readonly texts: number } {
  const layers = makeLayerCache(doc);
  const layerCut = layers.get("G-CUT", 7);
  const layerLine = layers.get("G-LINE", 7);
  const layerHalftone = layers.get("G-HALFTONE", 8);
  const layerAnno = layers.get("G-ANNO", 2);
  const layerBorder = layers.get("G-BORDER", 7);

  let lines = 0;
  let circles = 0;
  let texts = 0;

  const layerFor = (pen: string | undefined, tone: string | undefined): Layer => {
    if (tone === "halftone" || tone === "screened") return layerHalftone;
    if (pen === "heavy" || pen === "wide") return layerCut;
    return layerLine;
  };

  for (const prim of prims) {
    if (prim.kind === "line") {
      const a = mapPt(prim.a);
      const b = mapPt(prim.b);
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) continue;
      const line = new Line();
      line.startPoint = new XYZ(a.x, a.y, 0);
      line.endPoint = new XYZ(b.x, b.y, 0);
      addEntity(doc, line, layerFor(prim.pen, prim.tone));
      lines += 1;
    } else if (prim.kind === "rect") {
      const p0 = mapPt(prim.at);
      const p1 = mapPt({ x: prim.at.x + prim.size.x, y: prim.at.y });
      const p2 = mapPt({ x: prim.at.x + prim.size.x, y: prim.at.y + prim.size.y });
      const p3 = mapPt({ x: prim.at.x, y: prim.at.y + prim.size.y });
      const poly = new LwPolyline();
      poly.isClosed = true;
      poly.vertices.push(
        new LwPolylineVertex(new XY(p0.x, p0.y)),
        new LwPolylineVertex(new XY(p1.x, p1.y)),
        new LwPolylineVertex(new XY(p2.x, p2.y)),
        new LwPolylineVertex(new XY(p3.x, p3.y)),
      );
      addEntity(doc, poly, prim.pen === "heavy" ? layerBorder : layerFor(prim.pen, undefined));
      lines += 1;
    } else if (prim.kind === "circle") {
      const c = mapPt(prim.at);
      const r = prim.r * sizeScale;
      if (!(r > 1e-6)) continue;
      const circle = new Circle();
      circle.center = new XYZ(c.x, c.y, 0);
      circle.radius = r;
      addEntity(doc, circle, layerFor(prim.pen, prim.tone));
      circles += 1;
    } else if (prim.kind === "fill" && prim.points.length >= 3) {
      const poly = new LwPolyline();
      poly.isClosed = true;
      for (const q of prim.points) {
        const mapped = mapPt(q);
        poly.vertices.push(new LwPolylineVertex(new XY(mapped.x, mapped.y)));
      }
      addEntity(doc, poly, prim.tone === "halftone" || prim.tone === "screened" ? layerHalftone : layerCut);
      lines += 1;
    } else if (prim.kind === "stroke" && prim.points.length >= 2) {
      const poly = new LwPolyline();
      poly.isClosed = Boolean(prim.closed);
      for (const q of prim.points) {
        const mapped = mapPt(q);
        poly.vertices.push(new LwPolylineVertex(new XY(mapped.x, mapped.y)));
      }
      addEntity(doc, poly, layerAnno);
      lines += 1;
    } else if (prim.kind === "text" && prim.text.trim().length > 0) {
      const at = mapPt(prim.at);
      const txt = new TextEntity();
      txt.value = prim.text;
      txt.insertPoint = new XYZ(at.x, at.y, 0);
      txt.height = Math.max(1e-3, prim.size * sizeScale);
      if (prim.rotate) txt.rotation = (-prim.rotate * Math.PI) / 180;
      addEntity(doc, txt, prim.tone === "halftone" || prim.tone === "screened" ? layerHalftone : layerAnno);
      texts += 1;
    }
  }
  return { entities: lines + circles + texts, lines, circles, texts };
}

function writeDxfBytes(doc: CadDocument): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const stream = {
    write(data: string | Uint8Array): void {
      if (typeof data === "string") chunks.push(encoder.encode(data));
      else chunks.push(data.slice());
    },
  };
  DxfWriter.writeToStream(stream as unknown as Uint8Array, doc, false);
  const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function defaultCadFileName(input: ExportTargetInput, ext: ".dwg" | ".dxf"): string {
  if (input.fileName?.trim()) {
    const trimmed = input.fileName.trim();
    return trimmed.toLowerCase().endsWith(ext) ? trimmed : `${trimmed}${ext}`;
  }
  const clean = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "export";
  const base = clean(input.project.number ?? input.project.name);
  if (input.scope.kind === "level") {
    const lv = input.model.elements[input.scope.levelId];
    return `${base}-${clean(lv?.kind === "level" ? lv.name : input.scope.levelId)}${ext}`;
  }
  if (input.scope.kind === "view") {
    const v = input.model.elements[input.scope.viewId];
    return `${base}-${clean(v?.kind === "view" ? v.name : input.scope.viewId)}${ext}`;
  }
  if (input.scope.kind === "sheet") {
    const s = input.model.elements[input.scope.sheetId];
    return `${base}-${clean(s?.kind === "sheet" ? s.number : input.scope.sheetId)}${ext}`;
  }
  if (input.scope.kind === "elements") {
    return `${base}-${input.scope.ids.length}-elements${ext}`;
  }
  return `${base}${ext}`;
}

function writeCadTarget(format: "dwg" | "dxf", input: ExportTargetInput): CadTargetOutput {
  const opts = parseCadOptions(input.options);
  const ext = format === "dwg" ? ".dwg" : ".dxf";
  const label = format === "dwg" ? `AutoCAD DWG (${opts.version})` : `AutoCAD DXF (${opts.version})`;
  const seed = `${input.model.modelId}:${input.model.revision}:${format}:${JSON.stringify(input.scope)}:${input.timeStamp}`;
  const doc = createDeterministicDoc(opts.version, opts.unit, input.timeStamp, seed);

  let summary = "";
  let warnings: readonly string[] = [];
  let counts: Record<string, number> = {};

  if (input.scope.kind === "view") {
    const { scene, frame } = buildViewScene(input.model, input.scope.viewId);
    const scale = UNIT_SCALE_FROM_MM[opts.unit];
    const stats = populateFromPrimitives(
      doc,
      scene.primitives,
      (p) => ({
        x: (frame.modelCenter.x + (p.x - frame.center.x) * frame.scale) * scale,
        y: (frame.modelCenter.y - (p.y - frame.center.y) * frame.scale) * scale,
      }),
      frame.scale * scale,
    );
    counts = { entities: stats.entities, lines: stats.lines, circles: stats.circles, texts: stats.texts };
    summary = `${label} view export (${opts.unit}): ${stats.entities.toLocaleString("en-US")} entities (${stats.lines} lines, ${stats.circles} circles, ${stats.texts} texts)`;
  } else if (input.scope.kind === "sheet") {
    const sheetScene: SheetScene = buildSheetSceneFor(input.model, input.scope.sheetId, { projectName: input.project.name });
    const scale = UNIT_SCALE_FROM_MM[opts.unit];
    const h = sheetScene.paper.y;
    const stats = populateFromPrimitives(
      doc,
      sheetScene.primitives,
      (p) => ({ x: p.x * scale, y: (h - p.y) * scale }),
      scale,
    );
    counts = { entities: stats.entities, lines: stats.lines, circles: stats.circles, texts: stats.texts };
    summary = `${label} sheet export (${opts.unit}): ${stats.entities.toLocaleString("en-US")} entities (${stats.lines} lines, ${stats.circles} circles, ${stats.texts} texts)`;
  } else {
    const stats = populateFrom3dScope(doc, input.model, input.scope, opts);
    warnings = stats.warnings;
    counts = { entities: stats.entities, objects: stats.objects, faces: stats.faces, edges: stats.edges };
    summary = `${label} ${opts.mode.toUpperCase()} export (${opts.unit}): ${stats.objects} object${stats.objects === 1 ? "" : "s"}, ${stats.entities.toLocaleString("en-US")} entities`;
  }

  const bytes = format === "dwg" ? DwgWriter.writeToBuffer(doc) : writeDxfBytes(doc);
  const layerNames: string[] = [];
  for (const l of doc.layers ?? []) layerNames.push(l.name);

  return {
    bytes,
    fileName: defaultCadFileName(input, ext),
    summary,
    warnings,
    counts: { ...counts, layers: layerNames.length },
    cadVersion: opts.version,
    unit: opts.unit,
    layerNames,
  };
}

export const DWG_EXPORT_TARGET: ExportTargetDef<CadTargetOutput> = {
  id: "dwg",
  label: "AutoCAD DWG",
  extension: ".dwg",
  mediaType: "image/vnd.dwg",
  scopes: ["model", "level", "elements", "view", "sheet"],
  write: (input) => writeCadTarget("dwg", input),
};

export const DXF_EXPORT_TARGET: ExportTargetDef<CadTargetOutput> = {
  id: "dxf",
  label: "AutoCAD DXF",
  extension: ".dxf",
  mediaType: "image/vnd.dxf",
  scopes: ["model", "level", "elements", "view", "sheet"],
  write: (input) => writeCadTarget("dxf", input),
};

/** Direct helper: export any scope (model, level, elements, view, or sheet) as a binary `.dwg` buffer. */
export function exportDwg(model: ModelState, scope: ExportScope = { kind: "model" }, options: ExportCadOptions = {}, timeStamp = "2026-01-01T00:00:00.000Z"): CadTargetOutput {
  return writeCadTarget("dwg", {
    model,
    project: { id: model.modelId || "model", name: model.modelId || "Building Model" },
    timeStamp,
    scope,
    options: options as Readonly<Record<string, unknown>>,
  });
}

/** Direct helper: export any scope (model, level, elements, view, or sheet) as an ASCII `.dxf` buffer. */
export function exportDxf(model: ModelState, scope: ExportScope = { kind: "model" }, options: ExportCadOptions = {}, timeStamp = "2026-01-01T00:00:00.000Z"): CadTargetOutput {
  return writeCadTarget("dxf", {
    model,
    project: { id: model.modelId || "model", name: model.modelId || "Building Model" },
    timeStamp,
    scope,
    options: options as Readonly<Record<string, unknown>>,
  });
}

registerBuiltinExportTarget(DWG_EXPORT_TARGET);
registerBuiltinExportTarget(DXF_EXPORT_TARGET);
