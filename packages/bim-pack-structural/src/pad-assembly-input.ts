import { parseHssDesignation } from "./hss-designation";
import { metricStockSizeText } from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import { z } from "zod";
import { REBAR, type BarSize } from "./aci-concrete";
import { METRIC_BAR_ALIASES, PLATE_GRADES, ROD_GRADES, ROD_TABLE, SI_TO, rodRow, type PlateGrade, type RodGrade, type RodRow } from "./pad-assembly-basis";
import { sectionById } from "./sections";

/**
 * The input of `struct.pad_footing_assembly` and its normal form.
 *
 * `units` picks the system every number is in:
 *
 * | quantity | imperial | SI |
 * |---|---|---|
 * | footing plan size, embedment depth, groundwater depth | ft | m |
 * | thicknesses, cover, column, plate, rods, spacing, edges | in | mm |
 * | forces | kip | kN |
 * | moments | kip·ft | kN·m |
 * | soil pressure, surcharge | psf | kPa |
 * | f'c, rebar fy | psi | MPa |
 * | steel Fy, FEXX | ksi | MPa |
 * | unit weights | pcf | kN/m³ |
 *
 * Anything a check needs and the input leaves out is listed as a missing
 * input (the status is INCOMPLETE INPUTS), never filled with a guess. The
 * defaults below are design criteria the report states, which the engineer
 * may change: cover, bar preferences, increments and limits, factors of
 * safety, the plate friction coefficient, rod clearances.
 */

const pos = z.number().finite().positive();
const nonneg = z.number().finite().min(0);

const barName = z
  .string()
  .trim()
  .transform((s, ctx): BarSize => {
    const metric = /^(?:No\.?\s*)?(\d{2})M?$/i.exec(s);
    const name = metric ? METRIC_BAR_ALIASES[metric[1] ?? ""] : s;
    if (!name || !(name in REBAR)) {
      ctx.addIssue({ code: "custom", message: `"${s}" is not a bar size: use #3 to #18, or the ACI 318M designations 10 to 57.` });
      return z.NEVER;
    }
    return name as BarSize;
  });
const barsSchema = z.object({ size: barName, count: z.number().int().min(2).max(200) }).strict();

export const padReactionSchema = z
  .object({
    /** A short id for the set ("D+L service", "1.2D+1.6L"). */
    id: z.string().trim().min(1).max(60),
    label: z.string().trim().max(160).optional(),
    /** Service sets size the footing and check stability; strength sets check concrete, plate, welds and anchors. */
    level: z.enum(["service", "strength"]),
    /** Simultaneous components at the top of the base plate. Compression and uplift are both magnitudes; give one of them. */
    compression: nonneg.default(0),
    uplift: nonneg.default(0),
    vx: z.number().finite().default(0),
    vy: z.number().finite().default(0),
    mx: z.number().finite().default(0),
    my: z.number().finite().default(0),
    torsion: z.number().finite().default(0),
  })
  .strict()
  .refine((r) => !(r.compression > 0 && r.uplift > 0), { message: "A reaction set has either compression or uplift, not both: give the net axial force." });

const groundwaterSchema = z.union([z.literal("none"), z.object({ depth: nonneg }).strict()]);

export const padFootingAssemblyInputSchema = z
  .object({
    units: z.enum(["imperial", "si"]),
    /** auto: size what is not given (anything given is a lock); check: check the geometry as given. */
    mode: z.enum(["auto", "check"]).default("auto"),
    design_id: z.string().trim().min(1).max(80).default("PAD-1"),
    revision: z.string().trim().min(1).max(40).default("A"),
    project: z.string().trim().max(160).optional(),
    /** Where the inputs came from: typed in, or read from model elements (their ids and the model revision). */
    source: z
      .object({
        kind: z.enum(["manual", "model"]),
        column_id: z.string().optional(),
        footing_id: z.string().optional(),
        anchor_assembly_id: z.string().optional(),
        model_revision: z.string().optional(),
        note: z.string().max(400).optional(),
      })
      .strict()
      .default({ kind: "manual" }),
    reactions: z.array(padReactionSchema).max(60).default([]),
    soil: z
      .object({
        allowable_bearing: pos.optional(),
        bearing_basis: z.enum(["gross", "net"]).optional(),
        friction_coefficient: z.number().finite().min(0).max(1.5).optional(),
        unit_weight: pos.optional(),
        /** Finished grade to the underside of the footing. */
        embedment_depth: nonneg.optional(),
        /** Depth of the groundwater table below grade, or "none" within the footing's reach. */
        groundwater: groundwaterSchema.optional(),
        dead_surcharge: nonneg.default(0),
        live_surcharge: nonneg.default(0),
        /** Passive resistance to sliding (an allowable force), used only when elected. */
        passive: z.object({ elect: z.boolean(), resistance: nonneg }).strict().optional(),
        sliding_fs: z.number().finite().min(1).max(5).default(1.5),
        uplift_fs: z.number().finite().min(1).max(5).default(1.5),
        overturning_fs: z.number().finite().min(1).max(5).default(1.5),
      })
      .strict()
      .default({ dead_surcharge: 0, live_surcharge: 0, sliding_fs: 1.5, uplift_fs: 1.5, overturning_fs: 1.5 }),
    materials: z
      .object({
        fc: pos.optional(),
        fy: pos.optional(),
        concrete_unit_weight: pos.optional(),
        lambda: z.number().finite().min(0.75).max(1).default(1),
        aggregate: pos.optional(),
        plate_grade: z.enum(Object.keys(PLATE_GRADES) as [PlateGrade, ...PlateGrade[]]).optional(),
        plate_fy: pos.optional(),
        rod_grade: z.enum(Object.keys(ROD_GRADES) as [RodGrade, ...RodGrade[]]).optional(),
        weld_fexx: pos.optional(),
        /** Anchor concrete taken as cracked unless the engineer shows it stays uncracked at service. */
        concrete_cracked: z.boolean().default(true),
      })
      .strict()
      .default({ lambda: 1, concrete_cracked: true }),
    column: z
      .object({
        /**
         * A wide-flange designation in the Structural catalogue ("W10X33"), a
         * rectangular or square HSS designation ("HSS8X8X1/2", "HSS10X6X.375"),
         * or the dimensions below. Round HSS and pipe are outside this calc.
         */
        section: z.string().trim().max(40).optional(),
        /** W: depth. HSS: overall depth Ht. */
        d: pos.optional(),
        /** W: flange width. HSS: overall width B. */
        bf: pos.optional(),
        tf: pos.optional(),
        tw: pos.optional(),
        /** HSS design wall thickness. Left out, it is 0.93 × the nominal wall of the designation (AISC 360-22 B4.2, ERW). */
        t: pos.optional(),
        /** 0: the column depth d runs along the footing's x; 90: along y. */
        orientation_deg: z.number().finite().default(0),
        /** The column centre from the footing centre, along the footing's x and y; anything but zero is outside this calc. */
        offset_x: z.number().finite().default(0),
        offset_y: z.number().finite().default(0),
        /** "W" (wide flange) or "HSS" (rectangular or square tube). An HSS designation sets it. */
        shape: z.string().trim().default("W"),
      })
      .strict()
      .default({ orientation_deg: 0, offset_x: 0, offset_y: 0, shape: "W" }),
    footing: z
      .object({
        width_x: pos.optional(),
        width_y: pos.optional(),
        thickness: pos.optional(),
        cover: pos.optional(),
        bars_x: barsSchema.optional(),
        bars_y: barsSchema.optional(),
        bar_sizes: z.array(barName).min(1).max(11).optional(),
        keep_square: z.boolean().default(true),
        plan_increment: pos.optional(),
        thickness_increment: pos.optional(),
        min_thickness: pos.optional(),
        max_width: pos.optional(),
        max_thickness: pos.optional(),
        lower_layer: z.enum(["x", "y"]).default("x"),
      })
      .strict()
      .default({ keep_square: true, lower_layer: "x" }),
    plate: z
      .object({
        /** N runs along the column depth d, B along the flange width bf. */
        n: pos.optional(),
        b: pos.optional(),
        thickness: pos.optional(),
        grout_thickness: nonneg.optional(),
        min_thickness: pos.optional(),
        thickness_increment: pos.optional(),
        plan_increment: pos.optional(),
        weld_size: pos.optional(),
        edge_distance: pos.optional(),
      })
      .strict()
      .default({}),
    anchors: z
      .object({
        diameter: pos.optional(),
        /** Effective embedment hef: an engineer's input, never chosen by this calc. */
        embedment: pos.optional(),
        count: z.number().int().min(1).max(32).default(4),
        pattern: z.string().trim().default("rectangular_2x2"),
        /** Centre-to-centre along N (the column depth) and along B. */
        spacing_n: pos.optional(),
        spacing_b: pos.optional(),
        hole_diameter: pos.optional(),
        washers_welded: z.boolean().default(false),
        torqued: z.boolean().default(false),
        /** How column shear reaches the footing: friction under the plate, or the rods. Never both. Shear lugs are unsupported. */
        shear_transfer: z.enum(["friction", "anchor_rods", "shear_lug"]).optional(),
        plate_friction_coefficient: z.number().finite().min(0).max(1).default(0.4),
        rod_to_column_clearance: pos.optional(),
      })
      .strict()
      .default({ count: 4, pattern: "rectangular_2x2", washers_welded: false, torqued: false, plate_friction_coefficient: 0.4 }),
    /**
     * Code configuration. ACI 318-19 for the concrete and the anchors, AISC
     * 360-22 and Design Guide 1 for the steel. The defaults follow Tekla
     * Structural Designer 2026's documented US pad base checks: moment and
     * shear sections at the column face, and the size effect factor λs
     * applied. "base_plate_midway" uses ACI 318-19 13.2.7.1–13.2.7.2 for a
     * column on a steel base plate; size_effect false uses the 13.2.6.2
     * permission to neglect λs for isolated footings.
     */
    code: z
      .object({
        critical_section: z.enum(["column_face", "base_plate_midway"]).default("column_face"),
        size_effect: z.boolean().default(true),
      })
      .strict()
      .prefault({}),
    /** Iteration cap for auto-design. */
    max_iterations: z.number().int().min(10).max(2000).default(400),
  })
  .strict();

export type PadFootingAssemblyInput = z.input<typeof padFootingAssemblyInputSchema>;
export type PadParsed = z.output<typeof padFootingAssemblyInputSchema>;

/** One reaction set in the engine's units: lb and lb·in. */
export interface PadSet {
  readonly id: string;
  readonly label: string;
  readonly level: "service" | "strength";
  readonly p: number;
  readonly t: number;
  readonly vx: number;
  readonly vy: number;
  readonly mx: number;
  readonly my: number;
  readonly torsion: number;
}

export interface Lock<T> {
  readonly value: T | null;
  readonly locked: boolean;
}

/** The whole input in the engine's units: in, lb, psi (psf for soil), pcf. */
export interface PadNorm {
  readonly units: "imperial" | "si";
  readonly mode: "auto" | "check";
  readonly designId: string;
  readonly revision: string;
  readonly project: string | null;
  readonly source: PadParsed["source"];
  readonly sets: readonly PadSet[];
  readonly soil: {
    readonly qa: number | null;
    readonly basis: "gross" | "net" | null;
    readonly mu: number | null;
    readonly gamma: number | null;
    readonly df: number | null;
    readonly groundwater: { readonly depth: number } | "none" | null;
    readonly qDead: number;
    readonly qLive: number;
    readonly passive: number | null;
    readonly fsSliding: number;
    readonly fsUplift: number;
    readonly fsOverturning: number;
  };
  readonly mat: {
    readonly fc: number | null;
    readonly fy: number | null;
    readonly wc: number;
    readonly lambda: number;
    readonly aggregate: number;
    readonly plateGrade: string;
    readonly plateFy: number;
    readonly rodGrade: RodGrade;
    readonly rodFy: number;
    readonly rodFu: number;
    readonly fexx: number;
    readonly cracked: boolean;
  };
  readonly column: {
    /** W: flanges and web. HSS_RECT: a rectangular or square tube of wall t (tf and tw then both hold t). */
    readonly shape: ColumnShape;
    readonly d: number | null;
    readonly bf: number | null;
    readonly tf: number | null;
    readonly tw: number | null;
    /** HSS design wall thickness; null for a W. */
    readonly t: number | null;
    readonly orientation: 0 | 90;
    readonly designation: string | null;
    readonly dimsFrom: "input" | "catalogue" | null;
  };
  readonly footing: {
    readonly bx: Lock<number>;
    readonly by: Lock<number>;
    readonly h: Lock<number>;
    readonly barsX: Lock<{ readonly size: BarSize; readonly count: number }>;
    readonly barsY: Lock<{ readonly size: BarSize; readonly count: number }>;
    readonly cover: number;
    readonly barSizes: readonly BarSize[];
    readonly keepSquare: boolean;
    readonly planInc: number;
    readonly hInc: number;
    readonly hMin: number;
    readonly widthMax: number;
    readonly hMax: number;
    readonly lowerLayer: "x" | "y";
  };
  readonly plate: {
    readonly n: Lock<number>;
    readonly b: Lock<number>;
    readonly t: Lock<number>;
    readonly grout: number;
    readonly tMin: number;
    readonly tInc: number;
    readonly planInc: number;
    readonly weld: Lock<number>;
    readonly edge: number | null;
  };
  readonly code: {
    readonly criticalSection: "column_face" | "base_plate_midway";
    readonly sizeEffect: boolean;
  };
  readonly anchors: {
    readonly rod: Lock<RodRow>;
    readonly hef: number | null;
    readonly count: number;
    readonly pattern: string;
    readonly sN: Lock<number>;
    readonly sB: Lock<number>;
    readonly hole: number | null;
    readonly washersWelded: boolean;
    readonly torqued: boolean;
    readonly shearTransfer: "friction" | "anchor_rods" | "shear_lug" | null;
    readonly plateMu: number;
    readonly clearance: number | null;
  };
  readonly maxIterations: number;
  /** Named inputs a check needs and the input left out. */
  readonly missing: readonly string[];
  /** Conditions outside what this calc designs, said in words. */
  readonly unsupported: readonly string[];
  /** Input data that is not confirmed (a catalogue row marked unverified). */
  readonly unverifiedInputs: readonly string[];
  /** Notes on how inputs were read (snapped rod diameters, defaults applied). */
  readonly notes: readonly string[];
}

const lock = <T>(v: T | undefined | null): Lock<T> => ({ value: v ?? null, locked: v !== undefined && v !== null });

/** Normalise a parsed input to the engine's units and list what is missing or unsupported. */
export function normalisePadInput(p: PadParsed): PadNorm {
  const si = p.units === "si";
  const L = (v: number | undefined) => (v === undefined ? undefined : si ? v * SI_TO.largeLength * 12 : v * 12);
  const l = (v: number | undefined) => (v === undefined ? undefined : si ? v * SI_TO.smallLength : v);
  const F = (v: number) => (si ? v * SI_TO.force : v) * 1000;
  const M = (v: number) => (si ? v * SI_TO.moment : v) * 12_000;
  const q = (v: number | undefined) => (v === undefined ? undefined : si ? v * SI_TO.soilPressure : v);
  // MPa → psi rounded to 0.1 psi, so 413.685 MPa reads as Grade 60 (60,000 psi), not 59,999.98 psi on the other side of a code limit.
  const fcs = (v: number | undefined) => (v === undefined ? undefined : si ? Math.round(v * SI_TO.concreteStress * 10) / 10 : v);
  const ks = (v: number | undefined) => (v === undefined ? undefined : si ? Math.round(v * SI_TO.steelStress * 10_000) / 10 : v * 1000);
  const gw = (v: number | undefined) => (v === undefined ? undefined : si ? v * SI_TO.unitWeight : v);
  const small = (imperial: number, metric: number) => (si ? metric * SI_TO.smallLength : imperial);

  const missing: string[] = [];
  const unsupported: string[] = [];
  const unverifiedInputs: string[] = [];
  const notes: string[] = [];
  const need = <T>(v: T | undefined, name: string): T | null => {
    if (v === undefined) {
      missing.push(name);
      return null;
    }
    return v;
  };

  const sets: PadSet[] = p.reactions.map((r) => ({ id: r.id, label: r.label ?? r.id, level: r.level, p: F(r.compression), t: F(r.uplift), vx: F(r.vx), vy: F(r.vy), mx: M(r.mx), my: M(r.my), torsion: M(r.torsion) }));
  if (!sets.some((s) => s.level === "service")) missing.push("reactions: at least one service-level set (sizes the footing and checks stability)");
  if (!sets.some((s) => s.level === "strength")) missing.push("reactions: at least one strength-level set (concrete, plate, weld and anchor checks)");
  for (const s of sets) {
    if (s.mx !== 0 || s.my !== 0) unsupported.push(`Set "${s.id}" carries a column base moment (Mx ${s.mx === 0 ? 0 : "≠ 0"}, My ${s.my === 0 ? 0 : "≠ 0"}): a moment-resisting base plate and an eccentrically loaded footing are outside this calc.`);
    if (s.torsion !== 0) unsupported.push(`Set "${s.id}" carries torsion at the base: torsion on the base plate and the anchor group is outside this calc.`);
  }

  // Soil.
  const soil = p.soil;
  const qa = need(q(soil.allowable_bearing), "soil.allowable_bearing");
  const basis = need(soil.bearing_basis, "soil.bearing_basis (gross or net: never assumed)");
  const shearAny = sets.some((s) => s.vx !== 0 || s.vy !== 0);
  const mu = soil.friction_coefficient ?? null;
  if (mu === null && shearAny) missing.push("soil.friction_coefficient (sliding)");
  const gamma = need(gw(soil.unit_weight), "soil.unit_weight");
  const df = need(L(soil.embedment_depth), "soil.embedment_depth");
  const groundwater = soil.groundwater === undefined ? (missing.push('soil.groundwater (a depth, or "none")'), null) : soil.groundwater === "none" ? "none" : { depth: L(soil.groundwater.depth) ?? 0 };
  const passive = soil.passive?.elect ? F(soil.passive.resistance) : null;

  // Materials.
  const mat = p.materials;
  const fc = need(fcs(mat.fc), "materials.fc");
  const fy = need(fcs(mat.fy), "materials.fy (reinforcement)");
  const plateGrade = mat.plate_grade ?? (mat.plate_fy !== undefined ? "as given" : null);
  if (plateGrade === null) missing.push("materials.plate_grade or materials.plate_fy");
  const plateFy = ks(mat.plate_fy) ?? (mat.plate_grade ? PLATE_GRADES[mat.plate_grade].fy * 1000 : 0);
  const rodGrade = need(mat.rod_grade, "materials.rod_grade") ?? "F1554-36";
  const fexx = ks(mat.weld_fexx) ?? 70_000;
  if (mat.weld_fexx === undefined) notes.push("Weld electrode FEXX 70 ksi (E70XX) by default.");

  // Column.
  const col = p.column;
  let d = l(col.d) ?? null;
  let bf = l(col.bf) ?? null;
  let tf = l(col.tf) ?? null;
  let tw = l(col.tw) ?? null;
  let dimsFrom: "input" | "catalogue" | null = d !== null && bf !== null && tf !== null && tw !== null ? "input" : null;
  let designation: string | null = col.section ?? null;
  const hss = col.section !== undefined ? parseHssDesignation(col.section) : null;
  const shapeWord = col.shape.trim().toUpperCase().replace(/[\s-]+/g, "_");
  const roundHss = hss?.shape === "HSS_ROUND" || shapeWord === "HSS_ROUND" || shapeWord === "ROUND_HSS" || shapeWord === "PIPE";
  const shape: ColumnShape | null = roundHss ? null : hss ? "HSS_RECT" : shapeWord === "W" ? "W" : shapeWord === "HSS" || shapeWord === "HSS_RECT" || shapeWord === "HSS_SQUARE" ? "HSS_RECT" : null;
  let t: number | null = l(col.t) ?? null;
  if (roundHss) unsupported.push(`Column ${hss?.designation ?? `shape "${col.shape}"`}: round HSS and pipe columns are outside this calc (Design Guide 1, 3rd ed., leaves round sections out of its scope). Only W and rectangular or square HSS columns are designed.`);
  else if (shape === null) unsupported.push(`Column shape "${col.shape}": only wide-flange (W) and rectangular or square HSS columns are designed; round HSS, pipe, channels, angles and built-up shapes are outside this calc.`);
  else if (shape !== "W") {
    // A tube: the outside dimensions from the designation unless given; one wall thickness serves as tf and tw.
    if (hss) {
      d = d ?? hss.d;
      bf = bf ?? hss.bf;
      designation = hss.designation;
      if (t === null) {
        t = 0.93 * hss.tNominal;
        notes.push(`HSS design wall ${(0.93 * hss.tNominal).toFixed(3)} in. = 0.93 × the ${hss.tNominal.toFixed(3)} in. nominal wall (AISC 360-22 B4.2, ERW tube). Give column.t for an A1085 or SAW tube, whose design wall is the nominal wall.`);
      }
    }
    tf = t;
    tw = t;
    dimsFrom = d !== null && bf !== null && t !== null ? (hss ? "catalogue" : "input") : null;
    if (dimsFrom === null) missing.push("column Ht (d), B (bf) and wall t (or an HSS designation such as HSS8X8X1/2)");
  } else if (/^HSS|^PIPE/i.test(col.section ?? "")) {
    unsupported.push(`Column section "${col.section}" is not a designation this calc reads: give a rectangular or square HSS as HSS8X8X1/2 or HSS10X6X.375.`);
  } else if (dimsFrom === null && col.section !== undefined) {
    const row = sectionById(col.section);
    if (!row) {
      if (/^W/i.test(col.section)) missing.push(`column dimensions d, bf, tf, tw ("${col.section}" is not in the Structural catalogue)`);
      else unsupported.push(`Column section "${col.section}" is neither a wide flange nor an HSS: only W and rectangular or square HSS columns are designed.`);
    } else {
      d = d ?? to(row.depth, "in");
      bf = bf ?? to(row.flangeWidth, "in");
      tf = tf ?? to(row.flangeThickness, "in");
      tw = tw ?? to(row.webThickness, "in");
      dimsFrom = "catalogue";
      designation = row.id;
      if (!row.verified) unverifiedInputs.push(`Column ${row.id} dimensions come from the Structural catalogue row marked unverified (${row.source}); give d, bf, tf and tw from the checked table to clear this.`);
    }
  } else if (dimsFrom === null) {
    missing.push("column.section or column d, bf, tf and tw");
  }
  const orientation = col.orientation_deg === 0 || col.orientation_deg === 180 ? 0 : col.orientation_deg === 90 || col.orientation_deg === 270 ? 90 : null;
  if (Math.abs(l(col.offset_x) ?? 0) > 1 / 16 || Math.abs(l(col.offset_y) ?? 0) > 1 / 16) unsupported.push(`The column stands ${col.offset_x}, ${col.offset_y} ${si ? "mm" : "in."} off the footing centre: eccentric footings are outside this calc.`);
  if (orientation === null) unsupported.push(`Column orientation ${col.orientation_deg}°: only columns square to the footing (0° or 90°) are designed.`);

  // Footing.
  const f = p.footing;
  const cover = l(f.cover) ?? small(3, 75);
  if (f.cover === undefined) notes.push(`Bottom cover ${si ? "75 mm" : "3 in."} (cast against earth, ACI 318-19 Table 20.5.1.3.1) by default.`);
  const barSizes = (f.bar_sizes ?? (["#5", "#6", "#7", "#8", "#9"] as BarSize[])) as BarSize[];
  // Plate and anchors.
  const pl = p.plate;
  const grout = l(pl.grout_thickness);
  if (grout === undefined) missing.push("plate.grout_thickness (0 for none)");
  const an = p.anchors;
  let rod: RodRow | null = null;
  if (an.diameter !== undefined) {
    const da = l(an.diameter) ?? 0;
    rod = ROD_TABLE.find((r) => Math.abs(r.da - da) <= (si ? 0.6 / 25.4 : 1e-6)) ?? null;
    if (!rod) unsupported.push(`Anchor rod diameter ${an.diameter} ${si ? "mm" : "in."}: the rod table holds ${ROD_TABLE.map((r) => r.label).join(", ")} in. (F1554 inch rods).`);
    else if (si && Math.abs(rod.da * 25.4 - an.diameter) > 1e-6) notes.push(`Rod diameter ${metricStockSizeText(an.diameter)} read as the ${rod.label} in. F1554 rod (${metricStockSizeText(rod.da * 25.4)}).`);
  }
  const hef = need(l(an.embedment), "anchors.embedment (hef: an engineer's input, never chosen here)");
  if (an.count !== 4 || an.pattern !== "rectangular_2x2") unsupported.push(`Anchor layout ${an.count} rods "${an.pattern}": only four rods in a rectangular 2 × 2 pattern are designed.`);
  const shearTransfer = an.shear_transfer ?? null;
  if (shearAny && shearTransfer === null) missing.push("anchors.shear_transfer (friction or anchor_rods: how the column shear reaches the footing)");
  if (shearTransfer === "shear_lug") unsupported.push("Shear lug: shear transfer by a lug under the plate is outside this calc.");

  if (p.mode === "check") {
    const need2 = (v: unknown, name: string) => v === undefined && missing.push(`${name} (check mode checks geometry as given)`);
    need2(f.width_x, "footing.width_x");
    need2(f.width_y, "footing.width_y");
    need2(f.thickness, "footing.thickness");
    need2(f.bars_x, "footing.bars_x");
    need2(pl.n, "plate.n");
    need2(pl.b, "plate.b");
    need2(pl.thickness, "plate.thickness");
    need2(an.diameter, "anchors.diameter");
    need2(an.spacing_n, "anchors.spacing_n");
    need2(an.spacing_b, "anchors.spacing_b");
    need2(pl.weld_size, "plate.weld_size");
  }
  const barsX = f.bars_x ? { size: f.bars_x.size, count: f.bars_x.count } : undefined;
  const barsY = f.bars_y ? { size: f.bars_y.size, count: f.bars_y.count } : p.mode === "check" ? barsX : undefined;

  return {
    units: p.units,
    mode: p.mode,
    designId: p.design_id,
    revision: p.revision,
    project: p.project ?? null,
    source: p.source,
    sets,
    code: { criticalSection: p.code.critical_section, sizeEffect: p.code.size_effect },
    soil: { qa, basis, mu, gamma, df, groundwater, qDead: q(soil.dead_surcharge) ?? 0, qLive: q(soil.live_surcharge) ?? 0, passive, fsSliding: soil.sliding_fs, fsUplift: soil.uplift_fs, fsOverturning: soil.overturning_fs },
    mat: {
      fc,
      fy,
      wc: gw(mat.concrete_unit_weight) ?? 150,
      lambda: mat.lambda,
      aggregate: l(mat.aggregate) ?? small(0.75, 19),
      plateGrade: plateGrade ?? "—",
      plateFy,
      rodGrade,
      rodFy: ROD_GRADES[rodGrade].fy * 1000,
      rodFu: ROD_GRADES[rodGrade].fu * 1000,
      fexx,
      cracked: mat.concrete_cracked,
    },
    column: { shape: shape ?? "W", d, bf, tf, tw, t: shape === "W" ? null : t, orientation: orientation ?? 0, designation, dimsFrom },
    footing: {
      bx: lock(L(f.width_x)),
      by: lock(L(f.width_y)),
      h: lock(l(f.thickness)),
      barsX: lock(barsX),
      barsY: lock(barsY),
      cover,
      barSizes,
      keepSquare: f.keep_square,
      planInc: l(f.plan_increment) ?? small(3, 75),
      hInc: l(f.thickness_increment) ?? small(1, 25),
      hMin: l(f.min_thickness) ?? small(12, 300),
      widthMax: L(f.max_width) ?? (si ? 6 * SI_TO.largeLength * 12 : 240),
      hMax: l(f.max_thickness) ?? small(60, 1500),
      lowerLayer: f.lower_layer,
    },
    plate: {
      n: lock(l(pl.n)),
      b: lock(l(pl.b)),
      t: lock(l(pl.thickness)),
      grout: grout ?? 0,
      tMin: l(pl.min_thickness) ?? small(0.5, 12),
      tInc: l(pl.thickness_increment) ?? small(0.125, 3),
      planInc: l(pl.plan_increment) ?? small(1, 25),
      weld: lock(l(pl.weld_size)),
      edge: l(pl.edge_distance) ?? null,
    },
    anchors: {
      rod: lock(rod),
      hef,
      count: an.count,
      pattern: an.pattern,
      sN: lock(l(an.spacing_n)),
      sB: lock(l(an.spacing_b)),
      hole: l(an.hole_diameter) ?? null,
      washersWelded: an.washers_welded,
      torqued: an.torqued,
      shearTransfer,
      plateMu: an.plate_friction_coefficient,
      clearance: l(an.rod_to_column_clearance) ?? null,
    },
    maxIterations: p.max_iterations,
    missing,
    unsupported,
    unverifiedInputs,
    notes,
  };
}

export { rodRow };

/** The column cross-section families this calc designs. */
export type ColumnShape = "W" | "HSS_RECT";

export { parseHssDesignation };
