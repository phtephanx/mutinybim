// SPDX-License-Identifier: Apache-2.0

/**
 * Structural validator for EnergyPlus 26.x `epJSON` documents
 * (`Energy+.schema.epJSON` invariants, permitzip/mutinybim#306).
 *
 * Pure TypeScript, zero Node-only imports. Fails loudly before invoking any
 * WASM, HTTP, or local solver on malformed geometry, missing required objects,
 * broken cross-object references, or invalid design-day ranges.
 */

export interface EpJsonValidationIssue {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface EpJsonValidationResult {
  readonly ok: boolean;
  readonly errors: readonly EpJsonValidationIssue[];
  readonly warnings: readonly EpJsonValidationIssue[];
}

const REQUIRED_CLASSES = [
  "Version",
  "Building",
  "GlobalGeometryRules",
  "Site:Location",
  "SizingPeriod:DesignDay",
  "Zone",
  "BuildingSurface:Detailed",
] as const;

const MATERIAL_CLASSES = [
  "Material",
  "Material:NoMass",
  "Material:AirGap",
  "Material:InfraredTransparent",
  "WindowMaterial:SimpleGlazingSystem",
  "WindowMaterial:Glazing",
  "WindowMaterial:Gas",
] as const;

const ALLOWED_SOLAR_DISTRIBUTIONS = new Set([
  "MinimalShadowing",
  "FullExterior",
  "FullInteriorAndExterior",
  "FullExteriorWithReflections",
  "FullInteriorAndExteriorWithReflections",
]);

const DAYS_IN_MONTH = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const MIN_POLYGON_AREA_M2 = 1e-4;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function at<T>(values: ArrayLike<T>, i: number): T {
  const value = values[i];
  if (value === undefined) throw new RangeError("Missing entry in a validated polygon.");
  return value;
}

/** 3D polygon area via Newell's method (m²). */
function polygonArea3D(pts: readonly Point3[]): number {
  if (pts.length < 3) return 0;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    nx += (a.y - b.y) * (a.z + b.z);
    ny += (a.z - b.z) * (a.x + b.x);
    nz += (a.x - b.x) * (a.y + b.y);
  }
  return 0.5 * Math.hypot(nx, ny, nz);
}

const COINCIDENT_M = 0.01;

// Match SurfaceGeometry.cc::distance even on the 1 cm boundary.
function separationM(a: Point3, b: Point3): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
}

/** EnergyPlus 26.1 checkPopCoincidentVertex removes the eligible vertex
 * with the shortest combined adjacent edges, first in input order on ties.
 * Only called on a short edge. Keep cyclic neighbours and the minimum weight
 * in a binary tree so each removal costs O(log n) even on dense outlines. */
function degeneratesAfterRemoval(pts: readonly Point3[]): boolean {
  const n = pts.length;
  if (n === 3) return true;
  const prev = pts.map((_, i) => (i + n - 1) % n);
  const next = pts.map((_, i) => (i + 1) % n);
  const edge = pts.map((p, i) => separationM(p, at(pts, at(next, i))));
  const size = 2 ** Math.ceil(Math.log2(n));
  const weights = new Float64Array(2 * size).fill(Infinity);
  function weight(i: number) {
    const a = at(edge, at(prev, i)), b = at(edge, i);
    return Math.min(a, b) < COINCIDENT_M ? a + b : Infinity;
  }
  function combine(parent: number) {
    weights[parent] = Math.min(at(weights, 2 * parent), at(weights, 2 * parent + 1));
  }
  function update(i: number, value: number) {
    weights[size + i] = value;
    for (let p = (size + i) >> 1; p > 0; p >>= 1) combine(p);
  }
  for (let i = 0; i < n; i++) weights[size + i] = weight(i);
  for (let p = size - 1; p > 0; p--) combine(p);
  for (let count = n; at(weights, 1) < Infinity; count--) {
    if (count === 3) return true;
    let p = 1;
    while (p < size) p = weights[2 * p] === weights[p] ? 2 * p : 2 * p + 1;
    const i = p - size, left = at(prev, i), right = at(next, i);
    next[left] = right;
    prev[right] = left;
    edge[left] = separationM(at(pts, left), at(pts, right));
    update(i, Infinity);
    update(left, weight(left));
    update(right, weight(right));
  }
  return false;
}

function checkCoincidentVertices(
  pts: readonly Point3[],
  path: string,
  errors: EpJsonValidationIssue[],
  warnings: EpJsonValidationIssue[],
): void {
  for (let i = 0; i < pts.length; i++) {
    const length = separationM(at(pts, i), at(pts, (i + 1) % pts.length));
    if (length >= COINCIDENT_M) continue;
    const collapses = degeneratesAfterRemoval(pts);
    const effect = collapses ? "EnergyPlus cannot retain three distinct vertices." : "EnergyPlus may remove a vertex.";
    const target = collapses ? errors : warnings;
    target.push({
      code: "polygon_short_edge",
      path,
      message: `Vertices ${i + 1} and ${(i + 1) % pts.length + 1} are ${length} m apart in epJSON, below the EnergyPlus 10 mm threshold. ${effect} Check the boundary before simulation.`,
    });
    return;
  }
}

function validateVerticesArray(
  rawVertices: unknown,
  path: string,
  errors: EpJsonValidationIssue[],
  warnings: EpJsonValidationIssue[],
): void {
  if (!Array.isArray(rawVertices) || rawVertices.length < 3) {
    errors.push({
      code: "polygon_too_few_vertices",
      path,
      message: `${path} must have at least 3 vertices (found ${Array.isArray(rawVertices) ? rawVertices.length : 0}).`,
    });
    return;
  }
  const pts: Point3[] = [];
  for (let i = 0; i < rawVertices.length; i++) {
    const v = rawVertices[i];
    if (!isPlainRecord(v)) {
      errors.push({
        code: "vertex_not_object",
        path: `${path}[${i}]`,
        message: `${path}[${i}] must be a vertex coordinate object.`,
      });
      return;
    }
    const x = v.vertex_x_coordinate;
    const y = v.vertex_y_coordinate;
    const z = v.vertex_z_coordinate;
    if (
      typeof x !== "number" || !Number.isFinite(x) ||
      typeof y !== "number" || !Number.isFinite(y) ||
      typeof z !== "number" || !Number.isFinite(z)
    ) {
      errors.push({
        code: "vertex_non_finite",
        path: `${path}[${i}]`,
        message: `${path}[${i}] contains a non-finite coordinate (${String(x)}, ${String(y)}, ${String(z)}).`,
      });
      return;
    }
    pts.push({ x, y, z });
  }
  checkCoincidentVertices(pts, path, errors, warnings);
  const area = polygonArea3D(pts);
  if (!Number.isFinite(area) || area < MIN_POLYGON_AREA_M2) {
    errors.push({
      code: "polygon_degenerate_area",
      path,
      message: `${path} has degenerate polygon area (${area.toExponential(2)} m² < ${MIN_POLYGON_AREA_M2} m²).`,
    });
  }
}

function validateFenestrationVertices(
  obj: Record<string, unknown>,
  path: string,
  errors: EpJsonValidationIssue[],
  warnings: EpJsonValidationIssue[],
): void {
  // Support either numbered vertex_1..4 fields (standard epJSON FenestrationSurface:Detailed) or vertices array
  if (Array.isArray(obj.vertices)) {
    validateVerticesArray(obj.vertices, `${path}.vertices`, errors, warnings);
    return;
  }
  const pts: Point3[] = [];
  for (let i = 1; i <= 4; i++) {
    const x = obj[`vertex_${i}_x_coordinate`];
    const y = obj[`vertex_${i}_y_coordinate`];
    const z = obj[`vertex_${i}_z_coordinate`];
    if (x === undefined && y === undefined && z === undefined) {
      if (i <= 3) {
        errors.push({
          code: "polygon_too_few_vertices",
          path,
          message: `${path} is missing vertex_${i} coordinates (at least 3 vertices required).`,
        });
        return;
      }
      continue;
    }
    if (
      typeof x !== "number" || !Number.isFinite(x) ||
      typeof y !== "number" || !Number.isFinite(y) ||
      typeof z !== "number" || !Number.isFinite(z)
    ) {
      errors.push({
        code: "vertex_non_finite",
        path: `${path}.vertex_${i}`,
        message: `${path} vertex_${i} contains a non-finite coordinate (${String(x)}, ${String(y)}, ${String(z)}).`,
      });
      return;
    }
    pts.push({ x, y, z });
  }
  if (pts.length < 3) {
    errors.push({
      code: "polygon_too_few_vertices",
      path,
      message: `${path} must have at least 3 vertices (found ${pts.length}).`,
    });
    return;
  }
  checkCoincidentVertices(pts, path, errors, warnings);
  const area = polygonArea3D(pts);
  if (!Number.isFinite(area) || area < MIN_POLYGON_AREA_M2) {
    errors.push({
      code: "polygon_degenerate_area",
      path,
      message: `${path} has degenerate fenestration polygon area (${area.toExponential(2)} m²).`,
    });
  }
}

function classMap(doc: Record<string, unknown>, className: string): Record<string, Record<string, unknown>> | null {
  const raw = doc[className];
  if (!isPlainRecord(raw)) return null;
  const out: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (isPlainRecord(v)) out[k] = v;
  }
  return out;
}

/**
 * Validate an epJSON document against core EnergyPlus 26.x schema, geometry,
 * design-day, and referential integrity rules.
 */
export function validateEpJsonDocument(doc: Record<string, unknown>): EpJsonValidationResult {
  const errors: EpJsonValidationIssue[] = [];
  const warnings: EpJsonValidationIssue[] = [];

  if (!isPlainRecord(doc)) {
    return {
      ok: false,
      errors: [{ code: "root_not_object", path: "$", message: "epJSON root must be a plain JSON object." }],
      warnings: [],
    };
  }

  // 1. Required top-level classes
  for (const cls of REQUIRED_CLASSES) {
    const entries = classMap(doc, cls);
    if (!entries || Object.keys(entries).length === 0) {
      errors.push({
        code: "missing_required_class",
        path: cls,
        message: `Required epJSON class "${cls}" is missing or empty.`,
      });
    }
  }

  // 2. Version
  const versions = classMap(doc, "Version");
  if (versions) {
    for (const [name, v] of Object.entries(versions)) {
      const id = v.version_identifier;
      if (typeof id !== "string" || id.trim().length === 0) {
        errors.push({
          code: "invalid_version",
          path: `Version.${name}`,
          message: `Version.${name}.version_identifier must be a non-empty string.`,
        });
      } else if (!id.startsWith("26.")) {
        warnings.push({
          code: "non_26x_version",
          path: `Version.${name}`,
          message: `Version.${name}.version_identifier is "${id}" (expected 26.x for "EnergyPlus version 26.x" software).`,
        });
      }
    }
  }

  // 3. Building
  const buildings = classMap(doc, "Building");
  if (buildings) {
    for (const [name, b] of Object.entries(buildings)) {
      if (b.north_axis !== undefined && (typeof b.north_axis !== "number" || !Number.isFinite(b.north_axis))) {
        errors.push({
          code: "invalid_building_field",
          path: `Building.${name}.north_axis`,
          message: `Building.${name}.north_axis must be a finite number.`,
        });
      }
      if (typeof b.solar_distribution === "string" && !ALLOWED_SOLAR_DISTRIBUTIONS.has(b.solar_distribution)) {
        errors.push({
          code: "invalid_solar_distribution",
          path: `Building.${name}.solar_distribution`,
          message: `Building.${name}.solar_distribution "${b.solar_distribution}" is not a recognized EnergyPlus enum.`,
        });
      }
    }
  }

  // 4. Site:Location
  const locations = classMap(doc, "Site:Location");
  if (locations) {
    for (const [name, loc] of Object.entries(locations)) {
      const lat = loc.latitude;
      const lon = loc.longitude;
      const tz = loc.time_zone;
      const elev = loc.elevation;
      if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
        errors.push({ code: "invalid_location", path: `Site:Location.${name}.latitude`, message: `Latitude must be in [-90, 90] (got ${String(lat)}).` });
      }
      if (typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180) {
        errors.push({ code: "invalid_location", path: `Site:Location.${name}.longitude`, message: `Longitude must be in [-180, 180] (got ${String(lon)}).` });
      }
      if (typeof tz !== "number" || !Number.isFinite(tz) || tz < -12 || tz > 14) {
        errors.push({ code: "invalid_location", path: `Site:Location.${name}.time_zone`, message: `Time zone offset must be in [-12, 14] (got ${String(tz)}).` });
      }
      if (elev !== undefined && (typeof elev !== "number" || !Number.isFinite(elev) || elev < -500 || elev > 9000)) {
        errors.push({ code: "invalid_location", path: `Site:Location.${name}.elevation`, message: `Elevation must be in [-500, 9000] m (got ${String(elev)}).` });
      }
    }
  }

  // 5. SizingPeriod:DesignDay ranges
  const designDays = classMap(doc, "SizingPeriod:DesignDay");
  if (designDays) {
    for (const [name, dd] of Object.entries(designDays)) {
      const p = `SizingPeriod:DesignDay.${name}`;
      const month = dd.month;
      const day = dd.day_of_month;
      const bp = dd.barometric_pressure;
      const db = dd.maximum_dry_bulb_temperature;
      const wbOrDp = dd.wetbulb_or_dewpoint_at_maximum_dry_bulb;
      if (typeof month !== "number" || !Number.isInteger(month) || month < 1 || month > 12) {
        errors.push({ code: "invalid_design_day_month", path: `${p}.month`, message: `${p}.month must be an integer 1–12 (got ${String(month)}).` });
      } else {
        const maxDay = DAYS_IN_MONTH[month] ?? 31;
        if (typeof day !== "number" || !Number.isInteger(day) || day < 1 || day > maxDay) {
          errors.push({ code: "invalid_design_day_day", path: `${p}.day_of_month`, message: `${p}.day_of_month must be 1–${maxDay} for month ${month} (got ${String(day)}).` });
        }
      }
      if (typeof bp !== "number" || !Number.isFinite(bp) || bp < 31_000 || bp > 120_000) {
        errors.push({ code: "invalid_design_day_pressure", path: `${p}.barometric_pressure`, message: `${p}.barometric_pressure must be in [31000, 120000] Pa (got ${String(bp)}).` });
      }
      if (typeof db !== "number" || !Number.isFinite(db) || db < -90 || db > 70) {
        errors.push({ code: "invalid_design_day_db", path: `${p}.maximum_dry_bulb_temperature`, message: `${p}.maximum_dry_bulb_temperature must be in [-90, 70] °C (got ${String(db)}).` });
      }
      if (typeof db === "number" && typeof wbOrDp === "number" && Number.isFinite(wbOrDp) && wbOrDp > db + 0.01) {
        errors.push({ code: "invalid_design_day_humidity", path: `${p}.wetbulb_or_dewpoint_at_maximum_dry_bulb`, message: `${p} wet-bulb/dew-point (${wbOrDp} °C) cannot exceed maximum dry-bulb (${db} °C).` });
      }
    }
  }

  // Collect reference sets
  const materialNames = new Set<string>();
  for (const mCls of MATERIAL_CLASSES) {
    const map = classMap(doc, mCls);
    if (map) {
      for (const name of Object.keys(map)) materialNames.add(name);
    }
  }

  const constructions = classMap(doc, "Construction") ?? {};
  const airBoundaryConstructions = classMap(doc, "Construction:AirBoundary") ?? {};
  const constructionNames = new Set<string>([...Object.keys(constructions), ...Object.keys(airBoundaryConstructions)]);

  // 6. Construction -> Material referential integrity
  for (const [name, c] of Object.entries(constructions)) {
    const outside = c.outside_layer;
    if (typeof outside !== "string" || !materialNames.has(outside)) {
      errors.push({
        code: "broken_material_ref",
        path: `Construction.${name}.outside_layer`,
        message: `Construction "${name}" outside_layer "${String(outside)}" does not match any Material or WindowMaterial object.`,
      });
    }
    for (let i = 2; i <= 10; i++) {
      const layer = c[`layer_${i}`];
      if (layer === undefined) continue;
      if (typeof layer !== "string" || !materialNames.has(layer)) {
        errors.push({
          code: "broken_material_ref",
          path: `Construction.${name}.layer_${i}`,
          message: `Construction "${name}" layer_${i} "${String(layer)}" does not match any Material or WindowMaterial object.`,
        });
      }
    }
  }

  const zones = classMap(doc, "Zone") ?? {};
  const zoneNames = new Set<string>(Object.keys(zones));

  // 7. BuildingSurface:Detailed -> Zone, Construction, Partner Surface & Polygon geometry
  const surfaces = classMap(doc, "BuildingSurface:Detailed") ?? {};
  const surfaceNames = new Set<string>(Object.keys(surfaces));
  for (const [name, s] of Object.entries(surfaces)) {
    const p = `BuildingSurface:Detailed.${name}`;
    const zName = s.zone_name;
    if (typeof zName !== "string" || !zoneNames.has(zName)) {
      errors.push({
        code: "broken_zone_ref",
        path: `${p}.zone_name`,
        message: `Surface "${name}" references unknown Zone "${String(zName)}".`,
      });
    }
    const cName = s.construction_name;
    if (typeof cName !== "string" || !constructionNames.has(cName)) {
      errors.push({
        code: "broken_construction_ref",
        path: `${p}.construction_name`,
        message: `Surface "${name}" references unknown Construction "${String(cName)}".`,
      });
    }
    if (s.outside_boundary_condition === "Surface") {
      const partner = s.outside_boundary_condition_object;
      if (typeof partner !== "string" || !surfaceNames.has(partner) || partner === name) {
        errors.push({
          code: "broken_surface_adjacency_ref",
          path: `${p}.outside_boundary_condition_object`,
          message: `Surface "${name}" with boundary "Surface" must reference a distinct existing BuildingSurface:Detailed (got "${String(partner)}").`,
        });
      }
    }
    validateVerticesArray(s.vertices, `${p}.vertices`, errors, warnings);
  }

  // 8. FenestrationSurface:Detailed -> BuildingSurface:Detailed, Construction & Polygon geometry
  const fenestrations = classMap(doc, "FenestrationSurface:Detailed");
  if (fenestrations) {
    for (const [name, f] of Object.entries(fenestrations)) {
      const p = `FenestrationSurface:Detailed.${name}`;
      const host = f.building_surface_name;
      if (typeof host !== "string" || !surfaceNames.has(host)) {
        errors.push({
          code: "broken_host_surface_ref",
          path: `${p}.building_surface_name`,
          message: `Fenestration "${name}" references unknown BuildingSurface:Detailed "${String(host)}".`,
        });
      }
      const cName = f.construction_name;
      if (typeof cName !== "string" || !constructionNames.has(cName)) {
        errors.push({
          code: "broken_construction_ref",
          path: `${p}.construction_name`,
          message: `Fenestration "${name}" references unknown Construction "${String(cName)}".`,
        });
      }
      validateFenestrationVertices(f, p, errors, warnings);
    }
  }

  // 9. Shading:Building:Detailed geometry
  const shadings = classMap(doc, "Shading:Building:Detailed");
  if (shadings) {
    for (const [name, sh] of Object.entries(shadings)) {
      validateVerticesArray(sh.vertices, `Shading:Building:Detailed.${name}.vertices`, errors, warnings);
    }
  }

  // 10. ZoneHVAC:EquipmentConnections -> Zone & ZoneHVAC:EquipmentList
  const equipLists = classMap(doc, "ZoneHVAC:EquipmentList") ?? {};
  const equipListNames = new Set<string>(Object.keys(equipLists));
  const equipConns = classMap(doc, "ZoneHVAC:EquipmentConnections");
  if (equipConns) {
    for (const [name, ec] of Object.entries(equipConns)) {
      const zName = ec.zone_name;
      if (typeof zName !== "string" || !zoneNames.has(zName)) {
        errors.push({
          code: "broken_zone_ref",
          path: `ZoneHVAC:EquipmentConnections.${name}.zone_name`,
          message: `ZoneHVAC:EquipmentConnections "${name}" references unknown Zone "${String(zName)}".`,
        });
      }
      const elName = ec.zone_conditioning_equipment_list_name;
      if (typeof elName !== "string" || !equipListNames.has(elName)) {
        errors.push({
          code: "broken_equipment_list_ref",
          path: `ZoneHVAC:EquipmentConnections.${name}.zone_conditioning_equipment_list_name`,
          message: `ZoneHVAC:EquipmentConnections "${name}" references unknown ZoneHVAC:EquipmentList "${String(elName)}".`,
        });
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}
