import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { z } from "zod";
import {
  clipPolygonToConvex, hostVoidsOf, localBounds, onMountingPlane, partDefinition, partGroupName, partToWorld, placedGeometry,
  polygonBounds, sampleWallProfileMm, signedPolygonArea, wallBodyProfile, wallFaceFrame, type BimElement, type PartInstance, type PartTypeDefinition,
} from "@permitzip/bim-kernel";

export const TREATMENT_GROUP = "Acoustic treatment";
const label = z.string().trim().min(1).max(120);
const size = z.number().min(0.01);
const mount = z.enum(["wall", "cloud"]);
const role = z.enum(["absorber", "reflector"]);
const configuration = z.strictObject({ product: label, role, mount, thicknessMm: size });
// Keep the report's apparent coefficients, including values above one.
// A missing band is distinct from a measured zero. NRC alone supplies no bands.
const coefficient = z.number().nonnegative().nullable();
const report = configuration.extend({
  source: label, revision: label, basis: z.enum(["catalog", "lab", "assumed"]),
  backing: label, gapMm: z.number().nonnegative(),
  bands: z.tuple([coefficient, coefficient, coefficient, coefficient, coefficient, coefficient]),
});
const reports = z.array(report).max(16);
const panel = configuration.extend({ widthMm: size, lengthMm: size, reports: reports.optional() });
export type AcousticPanelSpec = Omit<z.input<typeof panel>, "widthMm" | "lengthMm" | "thicknessMm"> & {
  width: Measure;
  length: Measure;
  thickness: Measure;
};
export type AcousticReport = z.infer<typeof report>;

/** Local +Y points into the room on a wall. A cloud hangs below its backing plane. */
export function acousticPanel(input: AcousticPanelSpec): PartTypeDefinition {
  const { width: w, length: l, thickness: t, ...options } = input;
  const spec = panel.parse({ ...options, widthMm: measureIn(w, "mm"), lengthMm: measureIn(l, "mm"), thicknessMm: measureIn(t, "mm") });
  const wall = spec.mount === "wall";
  const width = { param: "ac_width" };
  const length = { param: "ac_length" };
  const depth = { param: "ac_thickness" };
  const offset = { formula: "ac_gap + ac_thickness / 2" };
  const material = spec.role === "reflector" ? "architecture.wood_oak" : "architecture.fabric_boucle";
  return partDefinition(TREATMENT_GROUP, {
    typeName: spec.product, category: "generic", source: { kind: "script" },
    hosting: wall ? "wall_face" : "ceiling", connectors: [], tagFields: ["mark"],
    typeParams: [
      { name: "ac_width", label: "Cut width", kind: "length", required: true, min: 0.01 },
      { name: "ac_length", label: "Cut length", kind: "length", required: true, min: 0.01 },
      { name: "ac_thickness", label: "Panel thickness", kind: "length", required: true, min: 0.01 },
      { name: "ac_role", label: "Treatment", kind: "choice", choices: role.options, required: true },
      { name: "ac_reports", label: "Absorption reports (JSON)", kind: "text", maxLength: 65536 },
    ],
    typeValues: {
      ac_width: spec.widthMm, ac_length: spec.lengthMm, ac_thickness: spec.thicknessMm,
      ac_role: spec.role, ac_reports: JSON.stringify(spec.reports ?? []),
    },
    instanceParams: [
      // The type thumbnail needs a drawing position. Only an explicit instance gap can match a report.
      { name: "ac_gap", label: "Clear air gap behind panel", kind: "length", min: 0, default: 0, showDefaultAsBlank: true },
      { name: "ac_backing", label: "Backing", kind: "text" },
    ],
    geometry: [wall
      ? { kind: "box", size: [width, depth, length], center: [0, offset, { formula: "ac_length / 2" }], material }
      : { kind: "box", size: [width, length, depth], center: [0, 0, { formula: "-ac_gap - ac_thickness / 2" }], material }],
    symbol: [{ kind: "rect", center: [0, wall ? offset : 0], size: [width, wall ? depth : length], units: "model" }],
  });
}

type Elements = Readonly<Record<string, BimElement>>;

function readReports(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    return reports.safeParse(JSON.parse(value)).data ?? null;
  } catch {
    return null;
  }
}

function compare(sources: AcousticReport[], mountValid: boolean, complete: boolean) {
  if (!mountValid) return "Not proven / mount";
  if (!complete) return "Not proven / inputs";
  if (!sources.length) return "Not proven / no match";
  const first = sources[0]!;
  if (sources.some((s) => s.bands.includes(null))) return "Not proven / bands";
  if (sources.some((s) => s.bands.some((v, i) => v !== first.bands[i]))) return "Not proven / conflict";
  if (sources.some((s) => s.basis === "assumed")) return "Assumed";
  return "Source match";
}

const tolerance = 0.001; // mm, the rounding of kernel wall frames
const near = (a: number, b: number) => Math.abs(a - b) <= tolerance;

/** Evidence and paths must refer to the same installed cut, including its backing gap. */
function mountedBox(el: PartInstance, elements: Elements) {
  const type = elements[el.typeId];
  if (type?.kind !== "part_type" || type.definition.model || el.mount || el.planned) return null;
  const def = type.definition;
  const { ac_width: width, ac_length: length, ac_thickness: depth } = def.typeValues;
  if (typeof width !== "number" || typeof length !== "number" || typeof depth !== "number") return null;
  const geometry = placedGeometry(type, el);
  if (geometry.length !== 1 || geometry[0]?.kind !== "box") return null;
  const bounds = localBounds(geometry);
  const { min, max } = bounds;
  // A missing gap draws flush but remains ineligible for evidence or simulation.
  const gap = el.values.ac_gap ?? 0;
  if (typeof gap !== "number" || gap < 0 || !near(min[0], -width / 2) || !near(max[0], width / 2)) return null;
  if (def.hosting === "wall_face") {
    const face = el.host;
    if (face?.kind !== "wall_face" || el.planeId || (face.faceOffsetMm ?? 0) !== 0 ||
        !near(min[1], gap) || !near(max[1], gap + depth) || !near(min[2], 0) || !near(max[2], length)) return null;
    const wall = elements[face.elementId];
    if (wall?.kind !== "wall" || wall.placement?.kind !== "line" || wall.placement.levelId !== el.levelId) return null;
    const frame = wallFaceFrame(wall, face.stationMm, face.side);
    const angle = (frame.rotationDeg - el.rotationDeg) * Math.PI / 180;
    const left = face.stationMm - width / 2, right = face.stationMm + width / 2;
    if (!(Math.cos(angle) > 1 - 1e-12) || Math.hypot(frame.position.x - el.position.x, frame.position.y - el.position.y) > tolerance ||
        left < 0 || right > frame.wallLengthMm) return null;
    // Linear stretches attain their limiting heights at a cut edge or an interior vertex.
    const supported = ({ baseMm, topMm }: { baseMm: number; topMm: number }) =>
      el.offsetMm >= baseMm - tolerance && el.offsetMm + length <= topMm + tolerance;
    if (!supported(sampleWallProfileMm(wall, left, wall.height)) || !supported(sampleWallProfileMm(wall, right, wall.height)) ||
        wallBodyProfile(wall)?.some((p) => p.atMm >= left && p.atMm <= right && !supported(p))) return null;
    // A fitted wall outline is not evidence of continuous backing if the host has a cut behind the panel.
    const bottom = el.offsetMm, top = bottom + length;
    const panelFace = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: length }, { x: 0, y: length }];
    if (hostVoidsOf(elements, wall.id).some(({ profile }) => {
      const extent = polygonBounds(profile);
      if (!extent || extent.max.x <= left || extent.min.x >= right) return false;
      // Like the kernel wall body, a cut is measured above the host base sampled at the cut midpoint.
      const base = sampleWallProfileMm(wall, (extent.min.x + extent.max.x) / 2, wall.height).baseMm;
      if (extent.max.y + base <= bottom || extent.min.y + base >= top) return false;
      const cut = profile.map(({ x, y }) => ({ x: x - left, y: y + base - bottom }));
      return Math.abs(signedPolygonArea(clipPolygonToConvex(cut, panelFace))) > tolerance ** 2;
    })) return null;
  } else {
    const plane = el.planeId ? elements[el.planeId] : undefined;
    if (def.hosting !== "ceiling" || el.host || plane?.kind !== "mounting_plane" || plane.levelId !== el.levelId ||
        plane.heightMm !== el.offsetMm || !onMountingPlane(plane, el.position) || !near(min[1], -length / 2) ||
        !near(max[1], length / 2) || !near(min[2], -gap - depth) || !near(max[2], -gap)) return null;
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) {
      if (!onMountingPlane(plane, partToWorld(el, { x, y }), tolerance)) return null;
    }
  }
  return bounds;
}

/** Read the actual placement every time. Matching a source says nothing about room performance. */
export function installedTreatment(el: BimElement, elements: Elements) {
  if (el.kind !== "part") return null;
  const type = elements[el.typeId];
  if (type?.kind !== "part_type" || partGroupName(type.definition) !== TREATMENT_GROUP) return null;
  const def = type.definition;
  const { ac_width: widthMm, ac_length: lengthMm, ac_thickness: thicknessMm, ac_role: treatment } = def.typeValues;
  const { ac_gap: gap, ac_backing: backing } = el.values;
  const face = el.host?.kind === "wall_face" ? el.host : undefined;
  const wall = def.hosting === "wall_face";
  const bounds = mountedBox(el, elements);
  const sources = readReports(def.typeValues.ac_reports);
  const matching = (sources ?? []).filter((s) =>
    s.product === def.typeName && s.role === treatment && s.mount === (wall ? "wall" : "cloud")
    && s.thicknessMm === thicknessMm && s.backing === backing && s.gapMm === gap);
  const valid = typeof widthMm === "number" && widthMm > 0 && typeof lengthMm === "number" && lengthMm > 0
    && typeof thicknessMm === "number" && thicknessMm > 0 && role.safeParse(treatment).success;
  const basis = compare(matching, !!bounds, valid && !!sources && typeof gap === "number" && typeof backing === "string" && !!backing.trim());
  const row = {
    id: String(el.id), mark: el.mark, typeId: String(el.typeId), product: def.typeName,
    role: String(treatment), mountId: face?.elementId ?? el.planeId ?? null,
    gapMm: typeof gap === "number" ? gap : null, backing: typeof backing === "string" ? backing : null,
    cut: valid ? { widthMm, lengthMm, thicknessMm } : null, basis,
    bands: basis === "Source match" || basis === "Assumed" ? matching[0]!.bands : null,
    reports: sources ?? [],
  };
  return { row, bounds, wall };
}

export function treatmentRow(el: BimElement, elements: Elements) {
  return installedTreatment(el, elements)?.row ?? null;
}

/** Nominal one-face stock area, independent of room surface area, overlap or acoustic effectiveness. */
export function treatmentTakeoff(elements: Elements, ids: readonly string[]) {
  const rows = Array.from(new Set(ids), (id) => {
    const el = elements[id];
    const row = el && treatmentRow(el, elements);
    if (!row?.cut) throw new Error("Missing treatment panel or cut dimensions: " + id);
    return { ...row, cut: row.cut };
  });
  const stock = new Map<string, { typeId: string; product: string; widthMm: number; lengthMm: number; thicknessMm: number; count: number }>();
  let areaMm2 = 0;
  for (const { typeId, product, cut } of rows) {
    areaMm2 += cut.widthMm * cut.lengthMm;
    const line = stock.get(typeId);
    if (line) line.count++;
    else stock.set(typeId, { typeId, product, ...cut, count: 1 });
  }
  return { rows, cuts: [...stock.values()], faceArea: measure("area", areaMm2 / 1e6, "m2") };
}
