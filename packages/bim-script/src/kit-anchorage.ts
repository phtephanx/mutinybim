import { unitSystemOf, type UnitSystem, ELEMENTS_CREATE_LONG_VALUES_FEATURE, PARAM_TEXT_DEFAULT_MAX, type BimElement } from "@permitzip/bim-kernel";
import {
  ANCHOR_ASSEMBLY_CATEGORY,
  ANCHOR_ASSEMBLY_CLASS,
  ANCHOR_KEYS,
  ANCHOR_ROD_SCHEDULE,
  BASE_PLATE_SCHEDULE,
  MAX_RODS,
  anchorAssemblyFindings,
  allAnchorFindings,
  encodePattern,
  encodeRods,
  plateNetVolumeMm3,
  readAnchorAssembly,
  rectangularPattern,
  rodProjectionMm,
  NOMINAL_STEEL_DENSITY_KG_M3,
  type AnchorAssemblyInput,
  type AnchorFinding,
  type RodPattern,
  type RodPoint,
} from "@permitzip/bim-pack-structural";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { levelOf } from "./levels";
import { ScriptReadError } from "./slice";
import { hasSliceFeature, onWorkingIfAny } from "./working";

/**
 * Base plate and anchor rod assemblies (`anchorage`): a modeling capability.
 * Every size, length and embedment is a value the script states; nothing is
 * picked, defaulted or computed from a capacity. The assembly is one element
 * (class `struct.anchor_assembly`) that plans, sections, 3D, two schedules and
 * the geometry checks all read.
 */

export type { AnchorFinding } from "@permitzip/bim-pack-structural";

interface PlanPoint { readonly x: Measure; readonly y: Measure }

/** Rods in a rectangular pattern centred on the plate: counts, and per direction a spacing, an edge distance or both. */
export interface AnchorRectangularPattern {
  readonly nx: number;
  readonly ny: number;
  /** Rod centre to rod centre along the plate's width / depth. */
  readonly spacingX?: Measure;
  readonly spacingY?: Measure;
  /** Plate edge to the nearest rod centre along the plate's width / depth. */
  readonly edgeX?: Measure;
  readonly edgeY?: Measure;
}

export interface AnchorRodSpec {
  readonly diameter: Measure;
  /** Overall rod length. */
  readonly length: Measure;
  /** Embedment below the plate's bearing surface; at most `length`. */
  readonly embedment: Measure;
  /** Either a rectangular pattern or an explicit list; not both. */
  readonly pattern?: AnchorRectangularPattern;
  /** Rod centres in the plate frame: origin at the plate centre, x along its width, y along its depth, before its rotation. */
  readonly coordinates?: readonly PlanPoint[];
  /** The count meant, checked against the pattern or the list. */
  readonly count?: number;
  readonly mark?: string;
  /** A free label; no strength is read from it. */
  readonly material?: string;
}

export interface AnchorPlateSpec {
  readonly width: Measure;
  readonly depth: Measure;
  readonly thickness: Measure;
  /** Diameter of every rod hole. */
  readonly holeDiameter: Measure;
  readonly mark?: string;
  readonly material?: string;
}

export interface AnchorAssemblySpec {
  readonly id?: string;
  readonly level: string;
  /** The plate's centre. */
  readonly at: PlanPoint;
  readonly rotationDeg?: number;
  /** The plate's underside (the bearing surface) above the level; 0 when left out. */
  readonly baseOffset?: Measure;
  readonly plate: AnchorPlateSpec;
  readonly rods: AnchorRodSpec;
  /** Id of the column that stands on the plate: any element, its class is not read. */
  readonly column?: string;
  /** Id of the pedestal or footing under the plate: any element, its class is not read. */
  readonly support?: string;
}

export interface AnchorAssemblyUpdate {
  readonly at?: PlanPoint;
  readonly rotationDeg?: number;
  readonly baseOffset?: Measure;
  readonly plate?: Partial<AnchorPlateSpec>;
  readonly rods?: Partial<AnchorRodSpec>;
  /** An id, or null to clear. */
  readonly column?: string | null;
  readonly support?: string | null;
}

export interface AnchorAssemblyRead {
  readonly id: string;
  readonly mark: string | null;
  readonly center: { readonly x: Measure; readonly y: Measure };
  readonly rotationDeg: number;
  readonly plate: { readonly width: Measure; readonly depth: Measure; readonly thickness: Measure | null; readonly holeDiameter: Measure | null; readonly material: string | null };
  readonly rods: { readonly diameter: Measure | null; readonly length: Measure | null; readonly embedment: Measure | null; readonly projection: Measure | null; readonly count: number; readonly mark: string | null; readonly material: string | null; readonly coordinates: readonly { readonly x: Measure; readonly y: Measure }[]; readonly planCoordinates: readonly { readonly x: Measure; readonly y: Measure }[]; readonly pattern: RodPattern | null };
  readonly column: string | null;
  readonly support: string | null;
  /** Geometry-derived, at nominal steel density; null when the plate is not fully sized. */
  readonly plateVolume: Measure | null;
  readonly plateWeight: Measure | null;
  readonly findings: readonly AnchorFinding[];
}

const mm = (m: Measure, what: string): number => {
  if (!m || typeof m !== "object" || (m as Measure).kind !== "length") throw new ScriptRunError(`anchorage: ${what} is a length; give it with units.in(...), units.mm(...) or another length.`);
  const v = measureIn(m, "mm");
  if (!Number.isFinite(v)) throw new ScriptRunError(`anchorage: ${what} must be a finite number.`);
  return Math.round(v * 1000) / 1000;
};
const len = (v: number): Measure => measure("length", v, "mm");

/** The stored rod list is text; past the short-text limit it needs a server that stores long values. */
function checkStorable(ctx: ScriptContext, call: string, rods: readonly RodPoint[]): void {
  const text = encodeRods(rods);
  if (text.length > PARAM_TEXT_DEFAULT_MAX && onWorkingIfAny(ctx, () => true) && !hasSliceFeature(ctx, ELEMENTS_CREATE_LONG_VALUES_FEATURE)) {
    throw new ScriptRunError(`${call}: ${rods.length} rod coordinates are ${text.length} characters, more than this model server stores for one value (${PARAM_TEXT_DEFAULT_MAX}). Use fewer rods, or split them across two assemblies, until the server is updated.`);
  }
}

function refuse(call: string, findings: readonly AnchorFinding[]): never {
  const errors = findings.filter((f) => f.severity === "error");
  throw new ScriptRunError(`${call} is refused: ${errors.map((f) => f.message).join(" ")}`);
}

/** The rod list a spec asks for, in the plate frame, and the stored description of how it was made. */
function resolveRods(call: string, widthMm: number, depthMm: number, rods: Pick<AnchorRodSpec, "pattern" | "coordinates">, units?: UnitSystem): { readonly rods: readonly RodPoint[]; readonly pattern: RodPattern; readonly findings: readonly AnchorFinding[] } {
  if (rods.pattern && rods.coordinates) throw new ScriptRunError(`${call}: give rods.pattern or rods.coordinates, not both.`);
  if (rods.coordinates) {
    return { rods: rods.coordinates.map((p, i) => ({ x: mm(p.x, `Rod ${i + 1} x`), y: mm(p.y, `Rod ${i + 1} y`) })), pattern: { kind: "custom" }, findings: [] };
  }
  if (!rods.pattern) throw new ScriptRunError(`${call}: give rods.pattern (nx, ny and a spacing or edge distance) or rods.coordinates (a list of [x, y] from the plate centre).`);
  const p = rods.pattern;
  return rectangularPattern(widthMm, depthMm, {
    nx: p.nx,
    ny: p.ny,
    ...(p.spacingX ? { spacingXMm: mm(p.spacingX, "Rod spacing x") } : {}),
    ...(p.spacingY ? { spacingYMm: mm(p.spacingY, "Rod spacing y") } : {}),
    ...(p.edgeX ? { edgeXMm: mm(p.edgeX, "Edge distance x") } : {}),
    ...(p.edgeY ? { edgeYMm: mm(p.edgeY, "Edge distance y") } : {}),
  }, units);
}

function inputOf(widthMm: number, depthMm: number, v: { readonly thickness: number; readonly hole: number; readonly rodDia: number; readonly rodLen: number; readonly emb: number; readonly rods: readonly RodPoint[]; readonly count?: number; readonly pattern: RodPattern }): AnchorAssemblyInput {
  return { plateWidthMm: widthMm, plateDepthMm: depthMm, plateThicknessMm: v.thickness, holeDiameterMm: v.hole, rodDiameterMm: v.rodDia, rodLengthMm: v.rodLen, rodEmbedmentMm: v.emb, rods: v.rods, declaredCount: v.count, pattern: v.pattern };
}

/** A reference's element when the script can read it; a bare placeholder when the read doesn't reach it; undefined when it is not there. */
function lookup(ctx: ScriptContext, id: string): BimElement | undefined {
  if (!onWorkingIfAny(ctx, () => true)) return { id } as BimElement;
  try {
    return ctx.model.find(id);
  } catch (err) {
    if (err instanceof ScriptReadError) return { id } as BimElement;
    throw err;
  }
}

function elementsAround(ctx: ScriptContext, el: BimElement): Record<string, BimElement> {
  const out: Record<string, BimElement> = { [el.id]: el };
  const a = readAnchorAssembly(el);
  for (const id of [a?.columnId, a?.supportId]) {
    if (!id) continue;
    const found = lookup(ctx, id);
    if (found) out[id] = found;
  }
  return out;
}

function findingsOf(ctx: ScriptContext, el: BimElement): AnchorFinding[] {
  return allAnchorFindings(el, elementsAround(ctx, el), onWorkingIfAny(ctx, unitSystemOf));
}

function assemblyElement(ctx: ScriptContext, call: string, id: string): BimElement {
  const el = ctx.model.find(id);
  if (!el) throw new ScriptRunError(`${call}: there is no element ${id}. Include it in the script's reads.`);
  if (!readAnchorAssembly(el)) throw new ScriptRunError(`${call}: ${id} is not a base plate assembly (class ${ANCHOR_ASSEMBLY_CLASS}).`);
  return el;
}

function valuesOf(v: { readonly thickness: number; readonly hole: number; readonly rodDia: number; readonly rodLen: number; readonly emb: number; readonly rods: readonly RodPoint[]; readonly count?: number; readonly pattern: RodPattern }, extra: { readonly mark?: string | null; readonly rodMark?: string | null; readonly plateMaterial?: string | null; readonly rodMaterial?: string | null; readonly column?: string | null; readonly support?: string | null }): Record<string, number | string | null> {
  return {
    [ANCHOR_KEYS.plateThickness]: v.thickness,
    [ANCHOR_KEYS.holeDiameter]: v.hole,
    [ANCHOR_KEYS.rodDiameter]: v.rodDia,
    [ANCHOR_KEYS.rodLength]: v.rodLen,
    [ANCHOR_KEYS.rodEmbedment]: v.emb,
    [ANCHOR_KEYS.rods]: encodeRods(v.rods),
    [ANCHOR_KEYS.pattern]: encodePattern(v.pattern),
    [ANCHOR_KEYS.rodCount]: v.count ?? v.rods.length,
    ...(extra.mark !== undefined ? { mark: extra.mark } : {}),
    ...(extra.rodMark !== undefined ? { [ANCHOR_KEYS.rodMark]: extra.rodMark } : {}),
    ...(extra.plateMaterial !== undefined ? { [ANCHOR_KEYS.plateMaterial]: extra.plateMaterial } : {}),
    ...(extra.rodMaterial !== undefined ? { [ANCHOR_KEYS.rodMaterial]: extra.rodMaterial } : {}),
    ...(extra.column !== undefined ? { [ANCHOR_KEYS.column]: extra.column } : {}),
    ...(extra.support !== undefined ? { [ANCHOR_KEYS.support]: extra.support } : {}),
  };
}

const present = <T extends Record<string, unknown>>(o: T): Record<string, number | string> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as Record<string, number | string>;

export const anchorage = {
  /**
   * A base plate with anchor rods: one element at `at` on `level`, the plate `width` by `depth`
   * by `thickness` with a `holeDiameter` hole at each rod, rods of `diameter`, `length` and
   * `embedment` at a rectangular `pattern` or explicit `coordinates`. Returns its id. Every value is
   * yours; none is chosen or checked against a capacity. Refused in words when the geometry cannot be
   * built (a size at or below zero, a hole smaller than its rod, a rod off the plate, two rods in
   * one place, embedment longer than the rod, a count that does not match the pattern).
   * `column` and `support` name any element by id; a plate wider than its support is a warning
   * (`anchorage.findings`), not a refusal.
   */
  assembly(ctx: ScriptContext, spec: AnchorAssemblySpec): string {
    const call = "anchorage.assembly";
    const widthMm = mm(spec.plate.width, "The plate width");
    const depthMm = mm(spec.plate.depth, "The plate depth");
    const units = onWorkingIfAny(ctx, unitSystemOf);
    const resolved = resolveRods(call, widthMm, depthMm, spec.rods, units);
    const v = { thickness: mm(spec.plate.thickness, "The plate thickness"), hole: mm(spec.plate.holeDiameter, "The plate hole diameter"), rodDia: mm(spec.rods.diameter, "The rod diameter"), rodLen: mm(spec.rods.length, "The rod length"), emb: mm(spec.rods.embedment, "The rod embedment"), rods: resolved.rods, ...(spec.rods.count !== undefined ? { count: spec.rods.count } : {}), pattern: resolved.pattern };
    const findings = [...resolved.findings, ...anchorAssemblyFindings(inputOf(widthMm, depthMm, v), units)];
    if (resolved.rods.length > MAX_RODS) findings.push({ code: "too-many-rods", severity: "error", message: `More than ${MAX_RODS} rods in one assembly.` });
    for (const [id, role] of [[spec.column, "column"], [spec.support, "support"]] as const) {
      if (id !== undefined && !lookup(ctx, id)) findings.push({ code: "reference-missing", severity: "error", message: `The ${role} ${id} is not in the model. Create it first, or leave it out.` });
    }
    if (findings.some((f) => f.severity === "error")) refuse(call, findings);
    checkStorable(ctx, call, resolved.rods);
    const id = spec.id ?? ctx.id("anc");
    ctx.edit({
      type: "create_element",
      elementId: id,
      levelId: levelOf(ctx, spec.level),
      kind: "component",
      category: ANCHOR_ASSEMBLY_CATEGORY,
      classId: ANCHOR_ASSEMBLY_CLASS,
      placement: { kind: "point", position: { x: mm(spec.at.x, "Plate x"), y: mm(spec.at.y, "Plate y") }, ...(spec.rotationDeg !== undefined ? { rotationDeg: spec.rotationDeg } : {}) },
      ...(spec.baseOffset ? { baseOffsetMm: mm(spec.baseOffset, "Plate base offset") } : {}),
      size: { widthMm, depthMm },
      values: present(valuesOf(v, {
        ...(spec.plate.mark !== undefined ? { mark: spec.plate.mark } : {}),
        ...(spec.rods.mark !== undefined ? { rodMark: spec.rods.mark } : {}),
        ...(spec.plate.material !== undefined ? { plateMaterial: spec.plate.material } : {}),
        ...(spec.rods.material !== undefined ? { rodMaterial: spec.rods.material } : {}),
        ...(spec.column !== undefined ? { column: spec.column } : {}),
        ...(spec.support !== undefined ? { support: spec.support } : {}),
      })),
    });
    return id;
  },

  /**
   * Change an assembly in place; its id stays. Give only what changes: placement (`at`, `rotationDeg`,
   * `baseOffset`), plate thickness, hole diameter, marks and labels, rod diameter, length, embedment,
   * a new `pattern` or `coordinates`, and the `column` and `support` references (null clears one).
   * Rods you do not restate keep their stored coordinates, which stay where they are if the plate
   * changes size. A new plate width or depth recreates the element under the same id. Refused in
   * words, with the assembly unchanged, when the result could not be built.
   */
  update(ctx: ScriptContext, id: string, patch: AnchorAssemblyUpdate): void {
    const call = "anchorage.update";
    const el = assemblyElement(ctx, call, id);
    const a = readAnchorAssembly(el)!;
    if (el.kind !== "component" || el.placement?.kind !== "point") throw new ScriptRunError(`${call}: ${id} has no point placement.`);
    const num = (v: unknown, what: string): number => {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new ScriptRunError(`${call}: ${id} stores no valid ${what} to keep. Give it.`);
      return v;
    };
    const widthMm = patch.plate?.width ? mm(patch.plate.width, "The plate width") : num(a.plateWidthMm, "plate width");
    const depthMm = patch.plate?.depth ? mm(patch.plate.depth, "The plate depth") : num(a.plateDepthMm, "plate depth");
    let rods: readonly RodPoint[];
    let pattern: RodPattern;
    const units = onWorkingIfAny(ctx, unitSystemOf);
    const stated: { count?: number } = {};
    const findings: AnchorFinding[] = [];
    if (patch.rods?.pattern || patch.rods?.coordinates) {
      const r = resolveRods(call, widthMm, depthMm, patch.rods, units);
      rods = r.rods;
      pattern = r.pattern;
      findings.push(...r.findings);
      if (patch.rods.count !== undefined) stated.count = patch.rods.count;
    } else {
      rods = a.rods ?? [];
      pattern = a.pattern ?? { kind: "custom" };
      if (patch.rods?.count !== undefined) stated.count = patch.rods.count;
      else if (typeof a.declaredCount === "number") stated.count = a.declaredCount;
    }
    const v = {
      thickness: patch.plate?.thickness ? mm(patch.plate.thickness, "The plate thickness") : num(a.plateThicknessMm, "plate thickness"),
      hole: patch.plate?.holeDiameter ? mm(patch.plate.holeDiameter, "The plate hole diameter") : num(a.holeDiameterMm, "plate hole diameter"),
      rodDia: patch.rods?.diameter ? mm(patch.rods.diameter, "The rod diameter") : num(a.rodDiameterMm, "rod diameter"),
      rodLen: patch.rods?.length ? mm(patch.rods.length, "The rod length") : num(a.rodLengthMm, "rod length"),
      emb: patch.rods?.embedment ? mm(patch.rods.embedment, "The rod embedment") : num(a.rodEmbedmentMm, "rod embedment"),
      rods,
      ...stated,
      pattern,
    };
    findings.push(...anchorAssemblyFindings(inputOf(widthMm, depthMm, v), units));
    for (const [given, role] of [[patch.column, "column"], [patch.support, "support"]] as const) {
      if (typeof given === "string" && !lookup(ctx, given)) findings.push({ code: "reference-missing", severity: "error", message: `The ${role} ${given} is not in the model.` });
    }
    if (findings.some((f) => f.severity === "error")) refuse(call, findings);
    checkStorable(ctx, call, rods);

    const values = valuesOf(v, {
      ...(patch.plate?.mark !== undefined ? { mark: patch.plate.mark } : {}),
      ...(patch.rods?.mark !== undefined ? { rodMark: patch.rods.mark } : {}),
      ...(patch.plate?.material !== undefined ? { plateMaterial: patch.plate.material } : {}),
      ...(patch.rods?.material !== undefined ? { rodMaterial: patch.rods.material } : {}),
      ...(patch.column !== undefined ? { column: patch.column } : {}),
      ...(patch.support !== undefined ? { support: patch.support } : {}),
    });
    const resized = patch.plate?.width !== undefined || patch.plate?.depth !== undefined;
    const p = el.placement;
    const placement = {
      kind: "point" as const,
      levelId: p.levelId,
      position: patch.at ? { x: mm(patch.at.x, "Plate x"), y: mm(patch.at.y, "Plate y") } : p.position,
      offsetMm: patch.baseOffset ? mm(patch.baseOffset, "Plate base offset") : p.offsetMm,
      rotationDeg: patch.rotationDeg ?? p.rotationDeg,
    };
    if (resized) {
      // A component's plan size is set when it is made: recreate it under the same id, with every stored value.
      const kept = { ...((el as { values?: Record<string, number | string | boolean> }).values ?? {}) } as Record<string, number | string | boolean | null>;
      for (const [k, val] of Object.entries(values)) kept[k] = val;
      ctx.edit({ type: "delete_elements", ids: [id], policy: "disconnect" });
      ctx.edit({
        type: "create_element",
        elementId: id,
        levelId: placement.levelId,
        kind: "component",
        category: ANCHOR_ASSEMBLY_CATEGORY,
        classId: ANCHOR_ASSEMBLY_CLASS,
        placement: { kind: "point", position: placement.position, rotationDeg: placement.rotationDeg },
        ...(placement.offsetMm ? { baseOffsetMm: placement.offsetMm } : {}),
        size: { widthMm, depthMm },
        values: present(kept),
      });
      return;
    }
    ctx.edit({ type: "set_element_values", elementIds: [id], values });
    if (patch.at || patch.rotationDeg !== undefined || patch.baseOffset) ctx.edit({ type: "set_element_placement", elementId: id, placement });
  },

  /** Everything an assembly stores, in lengths, with its derived plate volume and weight and its current findings. */
  read(ctx: ScriptContext, id: string): AnchorAssemblyRead {
    const el = assemblyElement(ctx, "anchorage.read", id);
    const a = readAnchorAssembly(el)!;
    const rods = a.rods ?? [];
    const opt = (v: unknown): Measure | null => (typeof v === "number" && Number.isFinite(v) ? len(v) : null);
    const projection = rodProjectionMm(a);
    const volume = plateNetVolumeMm3(a);
    const text = (k: string): string | null => { const t = (el as { values?: Readonly<Record<string, unknown>> }).values?.[k]; return typeof t === "string" && t.trim() ? t.trim() : null; };
    const rad = (a.rotationDeg * Math.PI) / 180;
    return {
      id,
      mark: text("mark"),
      center: { x: len(a.center.x), y: len(a.center.y) },
      rotationDeg: a.rotationDeg,
      plate: { width: len(a.plateWidthMm as number), depth: len(a.plateDepthMm as number), thickness: opt(a.plateThicknessMm), holeDiameter: opt(a.holeDiameterMm), material: text(ANCHOR_KEYS.plateMaterial) },
      rods: {
        diameter: opt(a.rodDiameterMm), length: opt(a.rodLengthMm), embedment: opt(a.rodEmbedmentMm), projection: projection === null ? null : len(projection), count: rods.length, mark: text(ANCHOR_KEYS.rodMark), material: text(ANCHOR_KEYS.rodMaterial),
        coordinates: rods.map((p) => ({ x: len(p.x), y: len(p.y) })),
        planCoordinates: rods.map((p) => ({ x: len(a.center.x + p.x * Math.cos(rad) - p.y * Math.sin(rad)), y: len(a.center.y + p.x * Math.sin(rad) + p.y * Math.cos(rad)) })),
        pattern: a.pattern ?? null,
      },
      column: a.columnId,
      support: a.supportId,
      plateVolume: volume === null ? null : measure("volume", volume / 1e9, "m3"),
      plateWeight: volume === null ? null : measure("mass", (volume / 1e9) * NOMINAL_STEEL_DENSITY_KG_M3, "kg"),
      findings: findingsOf(ctx, el),
    };
  },

  /** The geometry and reference findings for one assembly: errors cannot be built; warnings are worth a look. */
  findings(ctx: ScriptContext, id: string): AnchorFinding[] {
    return findingsOf(ctx, assemblyElement(ctx, "anchorage.findings", id));
  },

  /** Rod centres a rectangular pattern would give on a plate, in the plate frame, before anything is made. Refused in words when the counts and spacings disagree. */
  patternCoordinates(plate: { readonly width: Measure; readonly depth: Measure }, pattern: AnchorRectangularPattern): { readonly x: Measure; readonly y: Measure }[] {
    const r = resolveRods("anchorage.patternCoordinates", mm(plate.width, "The plate width"), mm(plate.depth, "The plate depth"), { pattern });
    if (r.findings.length > 0) refuse("anchorage.patternCoordinates", r.findings);
    return r.rods.map((p) => ({ x: len(p.x), y: len(p.y) }));
  },

  /** Put the Anchor Rod Schedule and the Base Plate Schedule in the model as two schedule views; returns their view ids. */
  schedules(ctx: ScriptContext, ids: { readonly anchorRods: string; readonly basePlates: string }): { readonly anchorRods: string; readonly basePlates: string } {
    for (const [viewId, def] of [[ids.anchorRods, ANCHOR_ROD_SCHEDULE], [ids.basePlates, BASE_PLATE_SCHEDULE]] as const) {
      ctx.edit({ type: "create_view", viewId, name: def.name, viewType: "schedule", props: { discipline: "structure", scheduleV2: { ...def } } });
    }
    return ids;
  },
};
