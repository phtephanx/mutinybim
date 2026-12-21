import { elementClass } from "../categories/element";
import { statedBeamDimensions } from "../elements/read";
import { elementTypeValue } from "../elements/types";
import { elementsOfKind } from "../store";
import { activePackSet } from "../packs/scope";
import type { PackSet } from "../packs/set";
import { lineLengthsMm, polygonAreaAndCentroid, profileAreaMm2 } from "../placement/geometric-math";
import { measuredPlanRings } from "../placement/plan-rings";
import { slabSlopeGradient } from "../placement/slab-top";
import { readSlabEdgeThickenings } from "../placement/slab-edge-thickening";
import { columnVerticalSpan } from "../placement/top-tie";
import { memberSectionAreaMm2 } from "../elements/member-section";
import { activeClassRegistry } from "../registry";
import { spaceAreaM2 } from "../spaces/space-geometry";
import type { BimElement, Wall } from "../types";
import { hostVoidsOf, netWallFaceM2 } from "../hosting/voids";
import { BOUNDARY_MEASURES, boundaryQuantities, boundaryQuantityReads } from "./boundary";
import { hostedIds } from "./hosted";
import { MEASURE_RULE_POINT, type MeasureDef, type MeasureRuleDef } from "./types";

/**
 * How every element measures itself (KERNEL-FOUNDATION §3.13): the
 * `MEASURE_RULE_POINT` rows of the set in force, then the kernel's own rules
 * for its building classes. One rule measures an element: a rule naming the
 * element's class (nearest class first, a pack's before the kernel's) wins
 * over one naming its kind; `appliesTo` narrows either.
 *
 * Values are SI (m, m², m³, ea, kg) and read only the element, its type and
 * the elements its rule names in `reads`, so a measure is cached per record
 * and re-runs only when one of those records changed.
 */

type Elements = Readonly<Record<string, BimElement>>;

const MM_PER_M = 1000;
const MM2_PER_M2 = 1e6;

/** Type parameters the kernel's rules read for weight. */
export const QTO_UNIT_MASS_KEY = "qto.unit_mass";
export const QTO_MASS_PER_LENGTH_KEY = "qto.mass_per_length";

const COUNT: MeasureDef = { key: "qto.count", kind: "count", unit: "ea", from: "one per element", label: "Count" };
const LENGTH: MeasureDef = { key: "qto.length", kind: "length", unit: "m", from: "centreline length", label: "Length" };
const MASS_UNIT: MeasureDef = { key: "qto.mass", kind: "mass", unit: "kg", from: `count × the type's unit weight (${QTO_UNIT_MASS_KEY})`, label: "Weight" };
const MASS_LINEAR: MeasureDef = { key: "qto.mass", kind: "mass", unit: "kg", from: `length × the type's weight per length (${QTO_MASS_PER_LENGTH_KEY})`, label: "Weight" };

const primary = (m: MeasureDef): MeasureDef => ({ ...m, primary: true });

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function typeNumber(elements: Elements, el: BimElement, key: string): number | null {
  return num(elementTypeValue(elements, el, key));
}

function planLength(a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y) / MM_PER_M;
}

function withUnitMass(out: Record<string, number>, elements: Elements, el: BimElement, count: number): void {
  const m = typeNumber(elements, el, QTO_UNIT_MASS_KEY);
  if (m !== null) out["qto.mass"] = m * count;
}

function withLinearMass(out: Record<string, number>, elements: Elements, el: BimElement, lengthM: number): void {
  const m = typeNumber(elements, el, QTO_MASS_PER_LENGTH_KEY);
  if (m !== null) out["qto.mass"] = m * lengthM;
}

/** Wall.height is only the maximum on a profiled wall. Each station pair
 * encloses a trapezoid in elevation. Equal stations form a zero-area step. */
function wallFaceAreaM2(wall: Wall, lengthM: number): number | null {
  const profile = wall.bodyProfile;
  if (!profile || profile.length < 2) {
    const height = num(wall.height);
    return height !== null && height > 0 ? (lengthM * height) / MM_PER_M : null;
  }
  // Imported plan endpoints and station distances round independently to
  // mm. A larger discrepancy means the profile no longer fits the line.
  if (profile[0]!.atMm !== 0 || Math.abs(profile[profile.length - 1]!.atMm - lengthM * MM_PER_M) > 2) return null;
  const areaMm2 = profileAreaMm2(profile, (s) => s.topMm - s.baseMm);
  return areaMm2 === null ? null : areaMm2 / MM2_PER_M2;
}

const WALL_RULE: MeasureRuleDef = {
  id: "kernel.wall",
  label: "Walls",
  kinds: ["wall"],
  measures: [
    primary(LENGTH),
    { key: "qto.area_gross", kind: "area", unit: "m2", from: "one wall face between the base and top profiles", label: "Face area" },
    { key: "qto.area_net", kind: "area", unit: "m2", from: "one wall face between the base and top profiles, less hosted doors and windows", label: "Net face area" },
    { key: "qto.volume", kind: "volume", unit: "m3", from: "net face area × thickness", label: "Volume" },
    COUNT,
    MASS_UNIT,
  ],
  reads: (el, elements) => [...hostedIds(elements, el.id)],
  measure(el, elements) {
    if (el.kind !== "wall") return {};
    const length = planLength(el.start, el.end);
    const out: Record<string, number> = { "qto.length": length, "qto.count": 1 };
    const gross = wallFaceAreaM2(el, length);
    if (gross !== null) {
      const net = netWallFaceM2(el, hostVoidsOf(elements, el.id), gross);
      out["qto.area_gross"] = gross;
      out["qto.area_net"] = net;
      const t = num(el.thickness);
      if (t !== null && t > 0) out["qto.volume"] = (net * t) / MM_PER_M;
    }
    withUnitMass(out, elements, el, 1);
    return out;
  },
};

const OPENING_RULE: MeasureRuleDef = {
  id: "kernel.opening",
  label: "Doors and windows",
  kinds: ["opening"],
  measures: [primary(COUNT), { key: "qto.area", kind: "area", unit: "m2", from: "width × height", label: "Area" }, MASS_UNIT],
  measure(el, elements) {
    if (el.kind !== "opening") return {};
    const out: Record<string, number> = { "qto.count": 1, "qto.area": (Math.max(0, el.width) * Math.max(0, el.height)) / MM2_PER_M2 };
    withUnitMass(out, elements, el, 1);
    return out;
  },
};

const SLAB_RULE: MeasureRuleDef = {
  id: "kernel.slab",
  label: "Floors and slabs",
  kinds: ["slab"],
  measures: [
    primary({ key: "qto.area", kind: "area", unit: "m2", from: "plan area less its holes", label: "Area" }),
    { key: "qto.area_surface", kind: "area", unit: "m2", from: "top surface area along its slope, less its holes", label: "Surface area" },
    { key: "qto.volume", kind: "volume", unit: "m3", from: "plan area × plumb thickness, plus its turned-down edges (below its underside, so never counted twice)", label: "Volume" },
    { key: "qto.volume_edge_thickening", kind: "volume", unit: "m3", from: "the concrete of its turned-down or thickened edges alone, already in Volume", label: "Edge thickening volume" },
    { key: "qto.edge_thickening_unbound", kind: "count", unit: "ea", from: "turned-down edges kept on it that no longer fit (their edge is gone from the outline, or they overlap): measured as nothing", label: "Unbound edge thickenings" },
    COUNT,
    MASS_UNIT,
  ],
  measure(el, elements) {
    if (el.kind !== "slab") return {};
    const plan = measuredPlanRings(el);
    if (!plan) return { "qto.count": 1 };
    const area = plan.netAreaMm2 / MM2_PER_M2;
    // A sloped floor (a ramp) is one plane: its top is longer than its plan by the slope; its plumb thickness keeps the volume plan area × thickness.
    const g = slabSlopeGradient(el);
    const out: Record<string, number> = { "qto.area": area, "qto.area_surface": g ? area * Math.sqrt(1 + g.x * g.x + g.y * g.y) : area, "qto.count": 1 };
    const t = num(el.thickness);
    if (t !== null && t > 0) out["qto.volume"] = (area * t) / MM_PER_M;
    // Turned-down edges hang below the underside: their concrete adds to the slab's, with its own figure beside it. A slab without any measures as it always did.
    const edges = readSlabEdgeThickenings(el);
    if (edges.resolved.length > 0 && t !== null && t > 0) {
      out["qto.volume_edge_thickening"] = edges.volumeM3;
      out["qto.volume"] = (out["qto.volume"] ?? 0) + edges.volumeM3;
    }
    if (edges.dormant.length > 0) out["qto.edge_thickening_unbound"] = edges.dormant.length;
    withUnitMass(out, elements, el, 1);
    return out;
  },
};

/**
 * Reuse the slab's net plan, sloping surface and plumb volume for a class
 * that uses the same prism geometry. Its class sets the quantity a preview
 * leads with and whether this is a building floor, independent of finishes.
 */
export function slabClassMeasureRule(spec: {
  readonly classId: string;
  readonly label: string;
  readonly primary: "area" | "volume";
  readonly countsAsFloorArea: boolean;
}): MeasureRuleDef {
  return {
    ...SLAB_RULE,
    id: spec.classId,
    label: spec.label,
    classes: [spec.classId],
    appliesTo: (el) => el.kind === "slab",
    countsAsFloorArea: spec.countsAsFloorArea,
    measures: SLAB_RULE.measures.map((def) => ({ ...def, primary: def.key === `qto.${spec.primary}` })),
  };
}

/** Existing slab classes remain floors unless their measure rule explicitly opts out. */
export function isFloorAreaSlab(elements: Elements, el: BimElement): boolean {
  return el.kind === "slab" && measureRuleFor(elements, el)?.countsAsFloorArea !== false;
}

const CEILING_RULE: MeasureRuleDef = {
  id: "kernel.ceiling",
  label: "Ceilings",
  kinds: ["ceiling"],
  measures: [
    primary({ key: "qto.area", kind: "area", unit: "m2", from: "plan area less its holes", label: "Area" }),
    { key: "qto.area_surface", kind: "area", unit: "m2", from: "surface area along its slope, less its holes", label: "Surface area" },
    COUNT,
  ],
  measure(el): Readonly<Record<string, number>> {
    if (el.kind !== "ceiling") return {};
    const rings = measuredPlanRings(el);
    if (!rings) return { "qto.count": 1 };
    const plan = rings.netAreaMm2 / MM2_PER_M2;
    const pitch = num(el.slope?.pitch) ?? 0;
    return { "qto.area": plan, "qto.area_surface": plan * Math.sqrt(1 + pitch * pitch), "qto.count": 1 };
  },
};

const ROOM_RULE: MeasureRuleDef = {
  id: "kernel.room",
  label: "Rooms",
  kinds: ["room"],
  measures: [primary({ key: "qto.area", kind: "area", unit: "m2", from: "the room's floor area", label: "Area" }), COUNT],
  measure(el): Readonly<Record<string, number>> {
    if (el.kind !== "room") return {};
    const stated = num(el.areaSqM);
    const area = stated !== null && stated > 0 ? stated : Math.abs(polygonAreaAndCentroid(el.outline).areaMm2) / MM2_PER_M2;
    return { "qto.area": area, "qto.count": 1 };
  },
};

const SPACE_RULE: MeasureRuleDef = {
  id: "kernel.space",
  label: "Spaces",
  kinds: ["space"],
  measures: [primary({ key: "qto.area", kind: "area", unit: "m2", from: "floor area from its outline or rooms", label: "Area" }), { key: "qto.volume", kind: "volume", unit: "m3", from: "floor area × stated ceiling height", label: "Volume" }, COUNT, ...BOUNDARY_MEASURES],
  reads: (el, elements) => (el.kind === "space" && el.bounds.kind === "rooms" ? el.bounds.roomIds : el.kind === "space" ? boundaryQuantityReads(elements, el) : []),
  measure(el, elements) {
    if (el.kind !== "space") return {};
    const out: Record<string, number> = { "qto.count": 1, ...boundaryQuantities(elements, el) };
    const area = spaceAreaM2(elements, el);
    if (area !== null) {
      out["qto.area"] = area;
      const h = num(el.ceilingHeightMm);
      if (h !== null && h > 0) out["qto.volume"] = (area * h) / MM_PER_M;
    }
    return out;
  },
};

const COLUMN_RULE: MeasureRuleDef = {
  id: "kernel.column",
  label: "Columns",
  kinds: ["column"],
  measures: [primary(COUNT), { ...LENGTH, from: "column height (base offset to top constraint or height)" }, { key: "qto.volume", kind: "volume", unit: "m3", from: "width × depth × height (its own section outline's area × height when it has one)", label: "Volume" }, MASS_UNIT],
  reads(_el, elements) {
    const ids: string[] = [];
    for (const other of elementsOfKind(elements, "level")) ids.push(other.id);
    return ids;
  },
  measure(el, elements) {
    if (el.kind !== "column") return {};
    const lvlId = el.placement?.levelId;
    const baseLevel = lvlId ? elements[lvlId] : undefined;
    const floorMm = baseLevel?.kind === "level" ? baseLevel.elevationMm : 0;
    const span = columnVerticalSpan(elements, el, floorMm);
    const length = span.heightMm / MM_PER_M;
    const out: Record<string, number> = { "qto.count": 1, "qto.length": length };
    // A column with its own section (an imported I or H) is that outline's area, not its box.
    const areaMm2 = memberSectionAreaMm2(el) ?? (el.size.x > 0 && el.size.y > 0 ? el.size.x * el.size.y : null);
    if (areaMm2 !== null && span.heightMm > 0) out["qto.volume"] = (areaMm2 * span.heightMm) / (MM2_PER_M2 * MM_PER_M);
    withUnitMass(out, elements, el, 1);
    if (out["qto.mass"] === undefined) withLinearMass(out, elements, el, length);
    return out;
  },
};

const BEAM_RULE: MeasureRuleDef = {
  id: "kernel.beam",
  label: "Beams",
  kinds: ["beam"],
  measures: [
    primary({ ...LENGTH, from: "centreline length, slope included" }),
    COUNT,
    { key: "qto.volume", kind: "volume", unit: "m3", from: "width × vertical depth × plan length (its own size, else its type's; its own section outline's area when it has one)", label: "Volume" },
    MASS_LINEAR,
  ],
  measure(el, elements) {
    if (el.kind !== "beam") return {};
    const { lengthMm, planMm } = lineLengthsMm(el);
    const length = lengthMm / MM_PER_M;
    const out: Record<string, number> = { "qto.length": length, "qto.count": 1 };
    // The kernel's beam is a rectangle; a pack rule for a sectioned class (or a named catalogue section) measures its own section.
    // Its depth is plumb, so a sloped beam's prism is the plan length × that depth. An unstated size has no volume:
    // the drawing's 200 × 400 mm placeholder is no quantity to price.
    // A beam with its own section (an imported I, L or angle) is that outline's area, swept with plumb ends like its box.
    const size = statedBeamDimensions(elements, el);
    const areaMm2 = memberSectionAreaMm2(el) ?? (size ? size.widthMm * size.depthMm : null);
    if (areaMm2 !== null) out["qto.volume"] = (areaMm2 * planMm) / (MM2_PER_M2 * MM_PER_M);
    withLinearMass(out, elements, el, length);
    return out;
  },
};

const COMPONENT_RULE: MeasureRuleDef = {
  id: "kernel.component",
  label: "Components",
  kinds: ["component"],
  measures: [primary(COUNT), { key: "qto.area", kind: "area", unit: "m2", from: "plan footprint", label: "Footprint" }, MASS_UNIT],
  measure(el, elements) {
    if (el.kind !== "component") return {};
    const out: Record<string, number> = { "qto.count": 1, "qto.area": (Math.abs(el.size.x) * Math.abs(el.size.y)) / MM2_PER_M2 };
    withUnitMass(out, elements, el, 1);
    return out;
  },
};

const PART_RULE: MeasureRuleDef = {
  id: "kernel.part",
  label: "Placed and planned parts",
  kinds: ["part"],
  measures: [primary(COUNT), MASS_UNIT],
  measure(el, elements) {
    if (el.kind !== "part") return {};
    const out: Record<string, number> = { "qto.count": 1 };
    withUnitMass(out, elements, el, 1);
    return out;
  },
};

const RUN_RULE: MeasureRuleDef = {
  id: "kernel.run_segment",
  label: "Runs",
  kinds: ["run_segment"],
  measures: [primary({ ...LENGTH, from: "centreline length, slope included" }), COUNT, MASS_LINEAR],
  measure(el, elements) {
    if (el.kind !== "run_segment") return {};
    const length = Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y, el.end.z - el.start.z) / MM_PER_M;
    const out: Record<string, number> = { "qto.length": length, "qto.count": 1 };
    withLinearMass(out, elements, el, length);
    return out;
  },
};

/** The kernel's own rules, one per building kind it measures. */
export const BUILTIN_MEASURE_RULES: readonly MeasureRuleDef[] = Object.freeze([WALL_RULE, OPENING_RULE, SLAB_RULE, CEILING_RULE, ROOM_RULE, SPACE_RULE, COLUMN_RULE, BEAM_RULE, COMPONENT_RULE, PART_RULE, RUN_RULE]);

interface RuleTable {
  readonly byClass: ReadonlyMap<string, readonly MeasureRuleDef[]>;
  readonly byKind: ReadonlyMap<string, readonly MeasureRuleDef[]>;
  readonly all: readonly MeasureRuleDef[];
  readonly measures: ReadonlyMap<string, MeasureDef>;
}

function push(map: Map<string, MeasureRuleDef[]>, key: string, rule: MeasureRuleDef): void {
  const list = map.get(key);
  if (list) list.push(rule);
  else map.set(key, [rule]);
}

function ruleTable(set: PackSet): RuleTable {
  return set.memo("kernel.measure_rule#table", () => {
    const all = [...set.packItems(MEASURE_RULE_POINT), ...BUILTIN_MEASURE_RULES];
    const byClass = new Map<string, MeasureRuleDef[]>();
    const byKind = new Map<string, MeasureRuleDef[]>();
    const measures = new Map<string, MeasureDef>();
    for (const rule of all) {
      for (const c of rule.classes ?? []) push(byClass, c, rule);
      if ((rule.classes?.length ?? 0) === 0) for (const k of rule.kinds ?? []) push(byKind, k, rule);
      for (const m of rule.measures) if (!measures.has(m.key)) measures.set(m.key, m);
    }
    return { byClass, byKind, all, measures };
  });
}

/** Every rule in force: packs' first, then the kernel's. */
export function measureRules(set: PackSet = activePackSet()): readonly MeasureRuleDef[] {
  return ruleTable(set).all;
}

/** Every measure the rules in force can take, by key (the first rule's definition of a key). */
export function measureDefs(set: PackSet = activePackSet()): ReadonlyMap<string, MeasureDef> {
  return ruleTable(set).measures;
}

/** The class an element is: a class set on it explicitly, else what recognition makes of it (a class the upgrade filled in by recognition follows recognition, packs' classes included). */
export function measureClassOf(elements: Elements, el: BimElement): string | null {
  const recognised = "classSource" in el && el.classSource === "recognised";
  if (!recognised && "classId" in el && typeof el.classId === "string" && el.classId !== "") return el.classId;
  try {
    return elementClass(elements, el);
  } catch (err) {
    console.error("[qto] recognising an element's class failed; measured by its kind", { elementId: el.id, err });
    return null;
  }
}

function lineage(classId: string | null): readonly string[] {
  if (classId === null) return [];
  const reg = activeClassRegistry();
  return reg.getClass(classId) ? reg.ancestors(classId) : [classId];
}

function applies(rule: MeasureRuleDef, el: BimElement, elements: Elements): boolean {
  if (!rule.appliesTo) return true;
  try {
    return rule.appliesTo(el, elements);
  } catch (err) {
    console.error("[qto] a measure rule's appliesTo threw; the rule is skipped for this element", { ruleId: rule.id, elementId: el.id, err });
    return false;
  }
}

/** The one rule that measures an element in the set in force, or null. */
export function measureRuleFor(elements: Elements, el: BimElement, set: PackSet = activePackSet()): MeasureRuleDef | null {
  const t = ruleTable(set);
  for (const cls of lineage(measureClassOf(elements, el))) for (const rule of t.byClass.get(cls) ?? []) if (applies(rule, el, elements)) return rule;
  for (const rule of t.byKind.get(el.kind) ?? []) if (applies(rule, el, elements)) return rule;
  return null;
}

export interface ElementMeasure {
  readonly elementId: string;
  readonly rule: MeasureRuleDef;
  /** Values by `qto.*` key, SI; a measure the rule couldn't take is absent. */
  readonly values: Readonly<Record<string, number>>;
  readonly sizeGroup: string | null;
  /** Records the measure read beyond the element (its type, hosted openings). */
  readonly reads: readonly string[];
}

interface Cached {
  readonly set: PackSet;
  readonly measure: ElementMeasure | null;
  /** The records read, identity-checked on a hit. */
  readonly readRecords: readonly (readonly [string, BimElement | undefined])[];
}

const cache = new WeakMap<BimElement, Cached>();

function typeIdOf(el: BimElement): string | null {
  if (!("typeId" in el)) return null;
  const t: unknown = el.typeId;
  return typeof t === "string" ? t : null;
}

function readIdsOf(rule: MeasureRuleDef | null, el: BimElement, elements: Elements): string[] {
  const ids: string[] = [];
  const typeId = typeIdOf(el);
  if (typeId !== null) ids.push(typeId);
  if (rule?.reads) {
    try {
      ids.push(...rule.reads(el, elements));
    } catch (err) {
      console.error("[qto] a measure rule's reads threw; measured without them", { ruleId: rule.id, elementId: el.id, err });
    }
  }
  return ids;
}

function stillValid(hit: Cached, set: PackSet, el: BimElement, elements: Elements): boolean {
  if (hit.set !== set) return false;
  const ids = readIdsOf(hit.measure?.rule ?? null, el, elements);
  if (ids.length !== hit.readRecords.length) return false;
  for (let i = 0; i < ids.length; i++) {
    const prior = hit.readRecords[i];
    if (!prior || prior[0] !== ids[i] || elements[prior[0]] !== prior[1]) return false;
  }
  return true;
}

function finiteValues(raw: Readonly<Record<string, number>>, rule: MeasureRuleDef, el: BimElement): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else console.error("[qto] a measure rule returned a value that isn't a number; left out", { ruleId: rule.id, elementId: el.id, key: k });
  }
  return out;
}

/** An element's measured quantities in the set in force, or null when no rule measures it. Cached per record. */
export function measureElement(elements: Elements, el: BimElement, set: PackSet = activePackSet()): ElementMeasure | null {
  const hit = cache.get(el);
  if (hit && stillValid(hit, set, el, elements)) return hit.measure;
  const rule = measureRuleFor(elements, el, set);
  let measure: ElementMeasure | null = null;
  const reads = readIdsOf(rule, el, elements);
  if (rule) {
    let values: Record<string, number> = {};
    let sizeGroup: string | null = null;
    try {
      values = finiteValues(rule.measure(el, elements), rule, el);
      sizeGroup = rule.sizeGroup?.(el, elements) ?? null;
    } catch (err) {
      console.error("[qto] a measure rule threw; the element reads as unmeasured", { ruleId: rule.id, elementId: el.id, err });
    }
    measure = { elementId: el.id, rule, values: Object.freeze(values), sizeGroup, reads: Object.freeze(reads) };
  }
  cache.set(el, { set, measure, readRecords: reads.map((id) => [id, elements[id]] as const) });
  return measure;
}

/** One `qto.*` value of an element by id; null when it has none. */
export function measuredValue(elements: Elements, elementId: string, key: string): number | null {
  const el = elements[elementId];
  if (!el) return null;
  return measureElement(elements, el)?.values[key] ?? null;
}
