import type { ImportPiece, ImportPoint, ImportProduct } from "@permitzip/bim-kernel";
import type { ReadEntity, StepToken } from "../read";
import { apply, compose, numberList, type Frame, type GeometryReader } from "./geometry";

// Bound the additional evidence retained per source product, including subdivided sides.
const MAX_BOX_FACES = 4096;
// The fewest faces a closed solid of straight sides has (a three-sided prism), and the most corners one face may
// have (a prism's top or bottom face is its whole outline: a part's outline has at most 64).
const MIN_FACES = 5;
const MAX_FACE_CORNERS = 64;

const list = (t: StepToken | undefined): readonly StepToken[] => t?.kind === "list" ? t.items : [];
const single = (items: readonly StepToken[]): StepToken | undefined => items.length === 1 ? items[0] : undefined;

/** A single body in an unambiguous map frame. The normal shape reader applies the target transform. */
function mapItem(geo: GeometryReader, ref: StepToken | undefined): StepToken | undefined {
  return mapped(geo, ref)?.item;
}

/** `mapItem`, with the representation it is in. */
function mapped(geo: GeometryReader, ref: StepToken | undefined): { readonly item: StepToken; readonly rep: ReadEntity } | undefined {
  const map = geo.entity(ref);
  if (map?.type !== "IFCREPRESENTATIONMAP" || !geo.readsAxisPlacement(map.args[0], 3) || !geo.isBody(map.args[1])) return;
  const { o, x, z } = geo.axis2(map.args[0]);
  if (o.x || o.y || o.z || x.x !== 1 || x.y || x.z || z.x || z.y || z.z !== 1) return;
  const rep = geo.entity(map.args[1]);
  const item = rep?.type === "IFCSHAPEREPRESENTATION" ? single(list(rep.args[3])) : undefined;
  return rep && item ? { item, rep } : undefined;
}

/** The faceted shapes whose faces are read one by one. */
const FACED = new Set(["IFCFACETEDBREP", "IFCFACEBASEDSURFACEMODEL", "IFCSHELLBASEDSURFACEMODEL", "IFCTRIANGULATEDFACESET", "IFCPOLYGONALFACESET"]);

/**
 * A map target that only turns and moves (`IfcCartesianTransformationOperator3D` with no scale, or a scale of 1, and
 * axes that are square and right-handed), as a frame; undefined for any other. Each axis left unset must be the
 * plain one, as each set one must be a direction: anything the operator would have to work out stays unread.
 */
function rigidTarget(geo: GeometryReader, ref: StepToken | undefined): Frame | undefined {
  const target = geo.entity(ref);
  if (target?.type !== "IFCCARTESIANTRANSFORMATIONOPERATOR3D" || target.args.length !== 5) return;
  const [ax, ay, at, scale, az] = target.args;
  if (scale?.kind !== "null" && !(scale?.kind === "number" && scale.value === 1)) return;
  const axis = (t: StepToken | undefined, plain: ImportPoint): ImportPoint | undefined => {
    if (t?.kind === "null") return plain;
    const d = geo.entity(t);
    if (d?.type !== "IFCDIRECTION" || !numberList(d.args[0], 3)) return;
    const [x, y, z] = d.args[0].items.map((v) => v.value);
    const length = Math.hypot(x!, y!, z!);
    return length > 0 ? { x: x! / length, y: y! / length, z: z! / length } : undefined;
  };
  const x = axis(ax, { x: 1, y: 0, z: 0 }), y = axis(ay, { x: 0, y: 1, z: 0 }), z = axis(az, { x: 0, y: 0, z: 1 });
  const point = geo.entity(at);
  const o = point?.type === "IFCCARTESIANPOINT" && numberList(point.args[0], 3) ? geo.point(at) : null;
  if (!x || !y || !z || !o) return;
  const dot = (a: ImportPoint, b: ImportPoint) => a.x * b.x + a.y * b.y + a.z * b.z;
  const right = { x: x.y * y.z - x.z * y.y, y: x.z * y.x - x.x * y.z, z: x.x * y.y - x.y * y.x };
  // A mirror (left-handed axes) or shear (axes not square) isn't a turn: its faces would come in turned inside out or skewed.
  if (Math.abs(dot(x, y)) > SQUARE || Math.abs(dot(x, z)) > SQUARE || Math.abs(dot(y, z)) > SQUARE || dot(right, z) < 1 - SQUARE) return;
  return { o, x, y, z };
}

// How far from square a target's axes may be: a file writes directions to about 12 digits.
const SQUARE = 1e-9;

/** Only positive axis-aligned scales and translations. Other transforms need independent frame evidence. */
function simpleTarget(geo: GeometryReader, ref: StepToken | undefined): boolean {
  const target = geo.entity(ref);
  const uneven = target?.type === "IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM";
  if (!target || (!uneven && target.type !== "IFCCARTESIANTRANSFORMATIONOPERATOR3D") || target.args.length !== (uneven ? 7 : 5)) return false;
  const [x, y, at, scale, z, scale2, scale3] = target.args;
  const valid = (v: StepToken | undefined) => v?.kind === "null" || (v?.kind === "number" && Number.isFinite(v.value) && v.value > 0);
  const point = geo.entity(at);
  return x?.kind === "null" && y?.kind === "null" && z?.kind === "null"
    && point?.type === "IFCCARTESIANPOINT" && numberList(point.args[0], 3)
    && valid(scale) && (!uneven || (valid(scale2) && valid(scale3)));
}

/**
 * Trace the complete body independently of the reader's best-effort bounds. A single extrusion
 * reuses the transformed outline already read: "extrusion" for one of straight edges, "circle" for a
 * solid circle. Only small, direct meshes need additional data. The kernel checks the actual faces
 * and orientation against the box, prism or cylinder it would store.
 */
export function boxEvidence(geo: GeometryReader, frame: Frame, scale: number, shape: StepToken | undefined, maps: StepToken | undefined): ImportProduct["geometry"]["boxEvidence"] {
  const fromType = shape?.kind === "null";
  const body = fromType ? null : geo.bodyRepresentation(shape);
  const ref = fromType ? mapItem(geo, single(list(maps))) : single(list(body?.args[3]));
  const item = geo.entity(ref);
  if (!item) return;
  if (item.type === "IFCMAPPEDITEM") {
    if (fromType) return;
    // A faceted shape through a map that only turns and moves it: its faces, placed by the map and then the product.
    const source = mapped(geo, item.args[0]);
    const inner = geo.entity(source?.item);
    if (source && inner && FACED.has(inner.type)) {
      const turn = rigidTarget(geo, item.args[1]);
      return turn ? facedEvidence(geo, compose(frame, turn), scale, inner, source.rep.args[0]) : undefined;
    }
    if (!simpleTarget(geo, item.args[1])) return;
    return geo.exactProfile(source?.item) ?? undefined;
  }
  if (item.type === "IFCEXTRUDEDAREASOLID") return geo.exactProfile(ref) ?? undefined;
  if (fromType) return;
  return facedEvidence(geo, frame, scale, item, body?.args[0]);
}

/** The most separate solids read one by one for a product: a part type keeps at most 64 (`partTypeDefinitionSchema`). */
export const MAX_PIECES = 64;

/** What a piece is in words, when it can't be read one by one. */
const PIECE_WORDS: Readonly<Record<string, string>> = {
  IFCSWEPTDISKSOLID: "a round tube swept along a path",
  IFCSWEPTDISKSOLIDPOLYGONAL: "a round tube swept along a path",
  IFCBOOLEANCLIPPINGRESULT: "a solid cut by another shape",
  IFCBOOLEANRESULT: "a solid cut by another shape",
  IFCREVOLVEDAREASOLID: "a solid turned about an axis",
  IFCSURFACECURVESWEPTAREASOLID: "a section swept along a curve",
  IFCFIXEDREFERENCESWEPTAREASOLID: "a section swept along a curve",
  IFCEXTRUDEDAREASOLIDTAPERED: "a tapered extrusion",
  IFCADVANCEDBREP: "a solid with curved faces",
};

/**
 * A body of several separate items (a railing's posts, rails and balusters), each traced on its own as `boxEvidence`
 * traces one: an extrusion's outline, a faceted shape's faces, through maps that only turn and move them. Undefined
 * for a body of one item (`boxEvidence` reads that), a shape only its type gives, or more than `MAX_PIECES` items.
 * A piece that can't be traced is kept with the reason, so the product stays linked saying which.
 */
export function pieceEvidence(geo: GeometryReader, frame: Frame, scale: number, shape: StepToken | undefined): readonly ImportPiece[] | undefined {
  if (shape?.kind === "null") return;
  const body = geo.bodyRepresentation(shape);
  if (!body) return;
  const pieces: ImportPiece[] = [];
  const unread = (why: string) => pieces.push({ extrusions: [], unread: why });
  const visit = (ref: StepToken, at: Frame, context: StepToken | undefined, depth: number): void => {
    if (pieces.length > MAX_PIECES) return;
    const item = geo.entity(ref);
    if (!item) return void unread("a shape that couldn't be read");
    if (item.type === "IFCMAPPEDITEM") {
      const map = geo.entity(item.args[0]);
      const rep = geo.entity(map?.args[1]);
      const turn = rigidTarget(geo, item.args[1]);
      if (depth > 4 || map?.type !== "IFCREPRESENTATIONMAP" || !geo.readsAxisPlacement(map.args[0], 3) || rep?.type !== "IFCSHAPEREPRESENTATION" || !turn) {
        return void unread("a copy of a shape placed by a map that scales or mirrors it");
      }
      const inner = compose(compose(at, turn), geo.axis2(map.args[0]));
      for (const sub of list(rep.args[3])) visit(sub, inner, rep.args[0], depth + 1);
      return;
    }
    if (item.type === "IFCEXTRUDEDAREASOLID") {
      const exact = geo.exactProfile(ref);
      const read = geo.readItem(ref, at);
      if (!exact || read.unread || read.holed || read.extrusions.length !== 1) return void unread("an extrusion of a section with arcs or holes");
      pieces.push({ extrusions: read.extrusions, boxEvidence: exact, unread: null });
      return;
    }
    if (FACED.has(item.type)) {
      const faces = facedEvidence(geo, at, scale, item, context);
      if (!faces) return void unread(manyCorners(geo, item) ? `a solid with a face of more than ${MAX_FACE_CORNERS} corners, more than a part's outline keeps` : "a mesh with faces that couldn't be read one by one");
      pieces.push({ extrusions: [], boxEvidence: faces, unread: null });
      return;
    }
    unread(PIECE_WORDS[item.type] ?? "a shape that couldn't be read");
  };
  for (const ref of list(body.args[3])) visit(ref, frame, body.args[0], 0);
  if (pieces.length < 2) return;
  if (pieces.length > MAX_PIECES) return [{ extrusions: [], unread: `more than ${MAX_PIECES} separate solids, more than a part keeps` }];
  return pieces;
}

/** Whether a faceted shape has a face of more corners than a part's outline keeps (a tube of many flat sides). */
function manyCorners(geo: GeometryReader, item: ReadEntity): boolean {
  const set = geo.entity(item.type === "IFCFACETEDBREP" ? item.args[0] : single(list(item.args[0])));
  return list(set?.args[0]).some((ref) => {
    const bound = geo.entity(single(list(geo.entity(ref)?.args[0])));
    return list(geo.entity(bound?.args[0])?.args[0]).length > MAX_FACE_CORNERS;
  });
}

/** The faces of a faceted shape placed by `frame`, with its representation's precision. */
function facedEvidence(geo: GeometryReader, frame: Frame, scale: number, item: ReadEntity, context: StepToken | undefined): ImportProduct["geometry"]["boxEvidence"] {
  const faces = item.type === "IFCTRIANGULATEDFACESET" || item.type === "IFCPOLYGONALFACESET"
    ? faceSet(geo, frame, scale, item) : shell(geo, frame, item);
  if (!faces) return;
  const precisionMm = bodyPrecisionMm(geo, context, scale);
  return precisionMm === undefined ? { faces } : { faces, precisionMm };
}

/**
 * Only the Body's own 3D model context can establish its precision. A subcontext inherits
 * Precision from ParentContext. Unrelated representations can have different tolerances.
 */
function bodyPrecisionMm(geo: GeometryReader, ref: StepToken | undefined, scale: number): number | undefined {
  const context = geo.entity(ref);
  const model = context?.type === "IFCGEOMETRICREPRESENTATIONSUBCONTEXT" ? geo.entity(context.args[6]) : context;
  if (model?.type !== "IFCGEOMETRICREPRESENTATIONCONTEXT") return;
  const [, type, dimension, precision] = model.args;
  if (type?.kind !== "string" || type.value.toUpperCase() !== "MODEL" || dimension?.kind !== "number" || dimension.value !== 3) return;
  if (precision?.kind !== "number") return;
  const mm = precision.value * scale;
  return Number.isFinite(mm) && mm > 0 ? mm : undefined;
}

/** Read one simple oriented loop per face, with no inner boundaries or missing coordinates. */
function shell(geo: GeometryReader, frame: Frame, item: ReadEntity): ImportPoint[][] | undefined {
  const brep = item.type === "IFCFACETEDBREP";
  if (!brep && item.type !== "IFCFACEBASEDSURFACEMODEL" && item.type !== "IFCSHELLBASEDSURFACEMODEL") return;
  const set = geo.entity(brep ? item.args[0] : single(list(item.args[0])));
  if (set?.type !== (item.type === "IFCFACEBASEDSURFACEMODEL" ? "IFCCONNECTEDFACESET" : "IFCCLOSEDSHELL")) return;
  const refs = list(set.args[0]);
  if (refs.length < MIN_FACES || refs.length > MAX_BOX_FACES) return;
  const faces: ImportPoint[][] = [];
  for (const ref of refs) {
    const face = geo.entity(ref);
    if (face?.type !== "IFCFACE") return;
    const bound = geo.entity(single(list(face.args[0])));
    if (bound?.type !== "IFCFACEOUTERBOUND" && bound?.type !== "IFCFACEBOUND") return;
    const loop = geo.entity(bound.args[0]);
    const orientation = bound.args[1];
    if (loop?.type !== "IFCPOLYLOOP" || orientation?.kind !== "enum" || !["T", "F"].includes(orientation.value)) return;
    const points = list(loop.args[0]);
    if (points.length < 3 || points.length > MAX_FACE_CORNERS) return;
    const corners: ImportPoint[] = [];
    for (const p of points) {
      const point = geo.point(p);
      if (!point || !numberList(geo.entity(p)?.args[0], 3)) return;
      corners.push(apply(frame, point));
    }
    faces.push(orientation.value === "F" ? corners.reverse() : corners);
  }
  return faces;
}

function faceSet(geo: GeometryReader, frame: Frame, scale: number, item: ReadEntity): ImportPoint[][] | undefined {
  const triangles = item.type === "IFCTRIANGULATEDFACESET";
  const closed = item.args[triangles ? 2 : 1];
  if (closed?.kind !== "null" && !(closed?.kind === "enum" && closed.value === "T")) return;
  const coords = geo.entity(item.args[0]);
  if (coords?.type !== "IFCCARTESIANPOINTLIST3D") return;
  const points = list(coords.args[0]);
  const through = item.args[triangles ? 4 : 3];
  if (through?.kind !== "null" && through?.kind !== "list") return;
  const refs = list(item.args[triangles ? 3 : 2]);
  if (refs.length < MIN_FACES || refs.length > MAX_BOX_FACES) return;
  const faces: ImportPoint[][] = [];
  for (const ref of refs) {
    const face = triangles ? null : geo.entity(ref);
    if (!triangles && face?.type !== "IFCINDEXEDPOLYGONALFACE") return;
    const indices = list(triangles ? ref : face?.args[0]);
    if (indices.length < 3 || indices.length > (triangles ? 3 : MAX_FACE_CORNERS)) return;
    const corners: ImportPoint[] = [];
    for (const index of indices) {
      if (index.kind !== "number") return;
      const at = through.kind === "list" ? through.items[index.value - 1] : index;
      const point = at?.kind === "number" ? points[at.value - 1] : undefined;
      if (!numberList(point, 3)) return;
      const [x, y, z] = point.items.map((v) => v.value * scale);
      if (x === undefined || y === undefined || z === undefined) return;
      corners.push(apply(frame, { x, y, z }));
    }
    faces.push(corners);
  }
  return faces;
}
