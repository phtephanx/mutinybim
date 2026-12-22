import type { Citation } from "./aci-concrete";

/**
 * What `struct.pad_footing_assembly` rests on: the methods it uses, how far
 * each one has been confirmed, the anchor rod and hole tables, and the unit
 * conversions between the imperial and SI inputs.
 *
 * Verification policy. Every check names the methods it uses. A method's
 * `evidence` says how far its equation, factors and limits were confirmed
 * when this calc was written:
 *
 * - "primary": read in the governing text itself (a regulation, a standard);
 * - "secondary": stated by a published secondary source (AISC Engineering
 *   Journal, a manufacturer's design manual, a published worked example),
 *   with a worked example in this package's tests computed by hand;
 * - "repository": the method of an existing MutinyBIM calc
 *   (`struct.spread_footing` 1.0.0), reused unchanged with its own tests;
 * - "derivation": statics written out in the steps (weights, eccentricity,
 *   factors of safety the engineer sets);
 * - "unconfirmed": the source or the implementation of the required check
 *   is incomplete. Citing a clause does not establish that the whole assembly was checked.
 *
 * A design whose applicable checks use any "unconfirmed" method is
 * UNVERIFIED, never PASS. To lift a method out of "unconfirmed", confirm the
 * statement against the licensed text and change its evidence here, in a
 * reviewed change: never per run, and never from an input.
 */

export type MethodEvidence = "primary" | "secondary" | "repository" | "derivation" | "unconfirmed";

export interface PadMethod {
  readonly id: string;
  /** Standard and edition ("ACI 318-19"), clause, and what the method takes from it, in our own words. */
  readonly standard: string;
  readonly clause: string;
  readonly statement: string;
  readonly evidence: MethodEvidence;
  /** What still has to be confirmed, for an "unconfirmed" or partly confirmed method. */
  readonly toConfirm?: string;
  readonly sources: readonly string[];
}

const m = (id: string, standard: string, clause: string, statement: string, evidence: MethodEvidence, sources: readonly string[], toConfirm?: string): PadMethod =>
  Object.freeze({ id, standard, clause, statement, evidence, sources, ...(toConfirm ? { toConfirm } : {}) });

export const PAD_METHODS = Object.freeze({
  soil_bearing: m(
    "soil_bearing",
    "Geotechnical practice (ACI 318-19 13.3.1.1 for sizing)",
    "13.3.1.1; gross and net allowable pressure",
    "Base area sized from service loads: gross pressure (column load, footing and soil cover weight, dead and live surcharge) ÷ area against a gross allowable; net pressure is the gross pressure less the overburden γs·Df, against a net allowable.",
    "secondary",
    ["ACI 318-19 13.3.1.1", "Bentley RAM Foundation and Trimble Tekla Structural Designer pad footing documentation (search summaries)"],
  ),
  bearing_eccentricity: m(
    "bearing_eccentricity",
    "Statics",
    "trapezoidal pressure inside the kern",
    "A column shear at the plate level makes a moment V·(h + grout) at the base of the footing; with the resultant inside the kern (6eₓ/Bₓ + 6e_y/B_y ≤ 1) the largest pressure is P/A·(1 + 6eₓ/Bₓ + 6e_y/B_y). Outside the kern (partial contact) is unsupported.",
    "derivation",
    ["Statics of a rigid footing on a linear soil reaction"],
  ),
  footing_structural: m(
    "footing_structural",
    "ACI 318-19",
    "13.2.6, 13.2.7.1, 13.2.7.2, 13.3.1.2, 13.3.3, 22.5, 22.6, 22.8, 8.6.1.1, 8.7.2.2, 25.2.1, 25.4.2",
    "Factored net pressure, two-way and one-way shear, flexure at the critical section halfway between the column face and the base plate edge, minimum steel, spacing, development and bearing, as `struct.spread_footing` 1.0.0 computes them.",
    "repository",
    ["packages/bim-pack-structural/src/spread-footing.ts and its tests", "13.2.7 critical sections for a base-plated column: secondary sources (GlobalSpec handbook chapter, Purdue course notes)"],
    "The exact wording of 13.2.7.2 was not read; the critical sections follow secondary sources.",
  ),
  uniform_pressure_bound: m(
    "uniform_pressure_bound",
    "Statics (conservative bound)",
    "uniform pressure at the largest edge pressure",
    "With a shear-induced eccentricity, the strength checks take the factored pressure as uniform at its largest value, Pu·(1 + 6eₓ/Bₓ + 6e_y/B_y)/A: an upper bound on every shear and moment.",
    "derivation",
    ["Statics"],
  ),
  stability: m(
    "stability",
    "Statics, with factors of safety set by the engineer",
    "sliding, uplift and overturning",
    "Sliding: μ·N/FS + passive (only when elected) ≥ V. Uplift: dead resisting weight (footing, soil directly above, dead surcharge, less buoyancy) ≥ FS·T. Overturning: resisting moment about the toe ≥ FS·V·(h + grout). Live surcharge is never counted as resisting. Defaults FS = 1.5 follow the Tekla Structural Designer published defaults.",
    "derivation",
    ["Statics", "Tekla Structural Designer pad base documentation: sliding and uplift factor of safety 1.5 by default (search summary)"],
  ),
  aisc_j8_bearing: m(
    "aisc_j8_bearing",
    "AISC 360-22",
    "J8 (Eq. J8-2)",
    "Concrete bearing under the plate: Pp = 0.85·f'c·A1·√(A2/A1) ≤ 1.7·f'c·A1, φc = 0.65 (LRFD), A2 the largest area of the footing top similar to and concentric with the plate.",
    "secondary",
    ["Published AISC-style base plate example (φc 0.65, Ωc 2.31)", "Hilti base plate design guide"],
    "The 360-22 wording of J8 was not read.",
  ),
  dg1_thickness: m("dg1_thickness", "AISC Design Guide 1, 3rd ed.", "Eqs. 4-10 to 4-15a (concentric axial compression, LRFD)", "m = (N − 0.95d)/2, n = (B − 0.8bf)/2, X = [4·d·bf/(d + bf)²]·Pu/(φcPp), λ = 2√X/(1 + √(1 − X)) ≤ 1, λn' = λ·√(d·bf)/4, ℓ = max(m, n, λn'), tmin = ℓ·√(2Pu/(0.9·Fy·B·N)).", "primary", ["AISC Design Guide 1, 3rd ed. (2024) text (ssi-steel.com reproduction)", "Tekla Structural Designer 2026, Column base plate design to AISC 360 (help.trimble.com ref_baseplatesaisc360)"]),
  dg1_thickness_hss: m(
    "dg1_thickness_hss",
    "AISC Design Guide 1, 2nd ed. §3.1.3 and 3rd ed. §4.3.1 (Base Plate Yielding Limit, HSS and Pipe)",
    "concentric axial compression, LRFD",
    "Rectangular or square HSS: m = (N − 0.95d)/2 and n = (B − 0.95b)/2, yield lines at 0.95 times the tube's depth and width. The λn' cantilever is not used for HSS and pipe. ℓ = max(m, n); tmin = ℓ·√(2Pu/(0.9·Fy·B·N)).",
    "primary",
    ["AISC Design Guide 1, 3rd ed. (2024) §4.3.1 text (ssi-steel.com reproduction)", "AISC Design Guide 1, 2nd ed. (2006) §3.1.3", "Steel Tube Institute, Axially Loaded HSS Column to Base Plate Connections (2017)"],
  ),
  hss_wall: m(
    "hss_wall",
    "AISC 360-22",
    "B4.2 (design wall thickness of HSS)",
    "An ERW HSS is designed with a wall of 0.93 times its nominal wall; an A1085 or SAW tube uses the nominal wall (give column.t). The wall serves as the thinner part for the minimum fillet and in the weld outline.",
    "secondary",
    ["Steel Tube Institute, HSS Base Plate Design (2024): HSS12×0.375, t_design 0.349 in. = 0.93 × 0.375"],
  ),
  hss_weld_outline: m(
    "hss_weld_outline",
    "Geometry",
    "fillet on the tube's faces",
    "Rectangular or square HSS: only the flat faces are counted, L = 2(d + b) − 24t, taking the corners at the 3t outside radius ASTM A500 allows at most, and ignoring the weld round the corners.",
    "derivation",
    ["ASTM A500 outside corner radius limit (3t)"],
  ),
  plate_tension_bending: m("plate_tension_bending", "AISC Design Guide 1, 3rd ed.; Tekla Structural Designer 2026", "plate bending from anchor rod tension", "Rod tension bends the plate about a yield line at the flange face: M = T·a with a the rod-to-flange-face distance; b_eff the lesser of DG1's 45° spread from each rod (2a per rod) and Tekla's limit min(B, bf + N − d); tmin = √(4M/(0.9·Fy·b_eff)). The DG1 width is the more conservative and governs where it is smaller.", "primary", ["AISC Design Guide 1, 3rd ed. (2024) text (ssi-steel.com reproduction) (45° distribution from the rod centreline to the flange face, b_eff = 2a)", "Tekla Structural Designer 2026, Column base plate design to AISC 360 (help.trimble.com ref_baseplatesaisc360) (width limit)"]),
  aisc_weld_min: m("aisc_weld_min", "AISC 360-22", "Table J2.4", "Minimum fillet weld size by the thinner part joined: to 1/4 in. → 1/8; over 1/4 to 1/2 → 3/16; over 1/2 to 3/4 → 1/4; over 3/4 → 5/16 in.", "secondary", ["steelcalculator fillet weld chart", "AISC Steel Solutions Center FAQ 8.3"]),
  aisc_weld_strength: m("aisc_weld_strength", "AISC 360-22", "J2.4(a), Table J2.5, J2.2b", "Fillet weld φRn = 0.75·Fnw·Awe·kds with Fnw = 0.60·FEXX, Awe = 0.707·w·L, kds = 1.0 (no directional increase taken). Effective length equals the actual length up to 100w per segment.", "primary", ["AISC 360-22 Specification text (ssi-steel.com reproduction)", "Tekla Structural Designer 2026, Column base plate design to AISC 360 (help.trimble.com ref_baseplatesaisc360)"]),
  column_bearing_transfer: m("column_bearing_transfer", "AISC 360-22", "J1.4", "A column finished to bear transfers compression by bearing on the plate; the welds carry shear, uplift and erection loads.", "secondary", ["AISC 360 J1.4 (secondary summaries)"]),
  hole_table: m("hole_table", "AISC Design Guide 1, 3rd ed. Table 4-3 (Steel Construction Manual 16th ed.)", "maximum hole and minimum plate washer, F1554 Grade 36", "Largest hole in the base plate and smallest plate washer (width × thickness) for each rod diameter. Grades 55 and 105 need thicker washers; the washer is reported, not designed.", "secondary", ["AISC Design Guide 1, 3rd ed. (2024) text (ssi-steel.com reproduction) (fractions decoded from the PDF; confirm against a printed copy)", "structuralworld.com AISC anchor rod table (15th/16th ed. 1 in. row)"]),
  rod_material: m("rod_material", "ASTM F1554", "Grades 36, 55, 105", "Fy 36/55/105 ksi; minimum Fu 58/75/125 ksi (the specified ranges' lower ends); all three grades ductile per ACI 2.3 elongation and area-reduction limits.", "secondary", ["Portland Bolt F1554 specification page", "Simpson Strong-Tie engineering blog"]),
  thread_area: m("thread_area", "ASME B1.1 / B18.2.2", "tensile stress area; heavy hex nut", "Ase = 0.7854·(da − 0.9743/nt)²; heavy hex nut width across flats 1.5·da + 1/8 in., bearing area Abrg = (√3/2)·F² − π·da²/4.", "secondary", ["engineersedge thread stress area table", "ASME B18.2.2 heavy hex nut tables (wermac, amesweb)"]),
  aisc_j3_rod: m("aisc_j3_rod", "AISC 360-22", "J9, J3.7, Table J3.2", "Anchor rods as threaded parts on the nominal area Ab = π·da²/4: φRn = 0.75·Fn·Ab with Fnt = 0.75Fu and Fnv = 0.450Fu (threads not excluded); Fnv × 0.80 over a grout pad as Tekla applies it (DG1 3rd ed. calls the reduction optional with AISC checks; kept, conservative).", "primary", ["AISC 360-22 Specification text (ssi-steel.com reproduction)", "AISC Design Guide 1, 3rd ed. (2024) text (ssi-steel.com reproduction)", "Tekla Structural Designer 2026, Column base plate design to AISC 360 (help.trimble.com ref_baseplatesaisc360)"]),
  aisc_j3_combined: m("aisc_j3_combined", "AISC 360-22", "J3.8", "Tension with shear: Rn = F'nt·Ab, F'nt = 1.3Fnt − Fnt·frv/(φFnv) ≤ Fnt, φ = 0.75.", "primary", ["AISC 360-22 Specification text (ssi-steel.com reproduction)", "Tekla Structural Designer 2026, Column base plate design to AISC 360 (help.trimble.com ref_baseplatesaisc360)"]),
  aci17_steel_tension: m("aci17_steel_tension", "ACI 318-19", "17.6.1.2, Table 17.5.3(a)", "Nsa = Ase,N·futa, futa ≤ min(1.9·fya, 125 ksi); φ = 0.75 for a ductile steel element.", "primary", ["ACI 318-19 code text (reproduced copy, ocf.berkeley.edu/~chiep CE-123-ACI-318-19.pdf)"]),
  aci17_steel_shear: m("aci17_steel_shear", "ACI 318-19", "17.7.1.2(b), 17.7.1.2.1, Table 17.5.3(a)", "Vsa = 0.6·Ase,V·futa for a cast-in headed bolt, × 0.80 with a built-up grout pad; φ = 0.65 for a ductile steel element.", "primary", ["ACI 318-19 code text (reproduced copy, ocf.berkeley.edu/~chiep CE-123-ACI-318-19.pdf)"]),
  aci17_breakout_tension: m("aci17_breakout_tension", "ACI 318-19", "17.6.2, Table 17.5.3(b)", "Ncbg = (ANc/ANco)·ψec,N·ψed,N·ψc,N·ψcp,N·Nb; Nb = 24λa√f'c·hef^1.5, taken as not more than 16λa√f'c·hef^(5/3) for 11 ≤ hef ≤ 25 in. (17.6.2.2.3 is written for single headed bolts; applying the lower value to the group is a conservative reading); ANco = 9hef², ANc ≤ nANco; ψed,N = 0.7 + 0.3·ca,min/(1.5hef) ≤ 1; ψc,N = 1.25 uncracked cast-in, 1.0 cracked; ψcp,N = 1.0 cast-in; ψec,N = 1.0 (concentric); φ = 0.70 without supplementary reinforcement.", "primary", ["ACI 318-19 code text (reproduced copy, ocf.berkeley.edu/~chiep CE-123-ACI-318-19.pdf)", "Tekla Structural Designer 2026, Column base plate design to AISC 360 (help.trimble.com ref_baseplatesaisc360) (ψc,N and ψec,N taken as 1.0)"]),
  aci17_pullout: m("aci17_pullout", "ACI 318-19", "17.6.3, Table 17.5.3(c)", "Npn = ψc,P·Np, Np = 8·Abrg·f'c for a headed bolt; ψc,P = 1.4 uncracked, 1.0 cracked; φ = 0.70 cast-in.", "primary", ["ACI 318-19 code text (reproduced copy, ocf.berkeley.edu/~chiep CE-123-ACI-318-19.pdf)"]),
  aci17_side_face: m("aci17_side_face", "ACI 318-19", "17.6.4, Table 17.5.3(b)", "When hef > 2.5ca1: Nsb = 160·ca1·√Abrg·λa√f'c, × (1 + ca2/ca1)/4 with 1 ≤ ca2/ca1 ≤ 3 when ca2 < 3ca1 (single anchor); two anchors along the edge closer than 6ca1: Nsbg = (1 + s/(6ca1))·Nsb without the corner factor; φ = 0.70.", "primary", ["ACI 318-19 code text (reproduced copy, ocf.berkeley.edu/~chiep CE-123-ACI-318-19.pdf)"]),
  aci17_breakout_shear: m("aci17_breakout_shear", "ACI 318-19", "17.7.2, Table 17.5.3(b)", "Vcbg = (AVc/AVco)·ψec,V·ψed,V·ψc,V·ψh,V·Vb; Vb the lesser of 7(ℓe/da)^0.2·√da·λa√f'c·ca1^1.5 and 9λa√f'c·ca1^1.5, ℓe = hef ≤ 8da; AVco = 4.5ca1²; ψed,V = 0.7 + 0.3·ca2/(1.5ca1) ≤ 1; ψh,V = √(1.5ca1/ha) ≥ 1; ψc,V = 1.4 uncracked, 1.0 cracked without edge reinforcement (edge-bar values 1.2 and 1.4 not modelled); ca1 limited per 17.7.2.1.2; φ = 0.70.", "primary", ["ACI 318-19 code text (reproduced copy, ocf.berkeley.edu/~chiep CE-123-ACI-318-19.pdf)", "Tekla Structural Designer 2026, Column base plate design to AISC 360 (help.trimble.com ref_baseplatesaisc360)"]),
  aci17_pryout: m("aci17_pryout", "ACI 318-19", "17.7.3, Table 17.5.3(c)", "Vcpg = kcp·Ncpg with Ncpg = Ncbg for cast-in anchors; kcp = 1.0 for hef < 2.5 in., 2.0 for hef ≥ 2.5 in.; φ = 0.70.", "primary", ["ACI 318-19 code text (reproduced copy, ocf.berkeley.edu/~chiep CE-123-ACI-318-19.pdf)"]),
  aci17_interaction: m("aci17_interaction", "ACI 318-19", "17.8", "Interaction may be neglected if Nua/φNn ≤ 0.2 or Vua/φVn ≤ 0.2; otherwise Nua/φNn + Vua/φVn ≤ 1.2.", "primary", ["ACI 318-19 code text (reproduced copy, ocf.berkeley.edu/~chiep CE-123-ACI-318-19.pdf)"]),
  aci17_detailing: m("aci17_detailing", "ACI 318-19", "17.9.2, Table 17.9.2(a)", "Cast-in anchors not torqued: spacing ≥ 4da; edge distance ≥ the specified cover and ≥ 2 × maximum aggregate size. Torqued: spacing and edge distance ≥ 6da.", "secondary", ["Copy of ACI 318M-19 Table 17.9.2(a)", "ASDIP anchor rod article"]),
  aci17_three_edges: m("aci17_three_edges", "ACI 318-19", "17.6.2.1.2", "Near three or more edges closer than 1.5hef, use h'ef = max(ca,max/1.5, s/3) for breakout and pryout.", "secondary", ["Hilti engineering answer on effective embedment"]),
  shear_friction_plate: m("shear_friction_plate", "AISC Design Guide 1, 3rd ed.", "Eq. 4-30 (ACI 349-13 Appendix D μ, ACI 318-19 22.9.4.4 limit)", "Shear by friction under the plate: φVn = 0.65·μ·Pu ≤ min(0.75·0.2·f'c·A1, 0.75·800 psi·A1), with the compression of the same set; μ = 0.40 by default (ACI 349 as DG1 and Tekla cite it). Anchor rods are not counted when friction is chosen.", "primary", ["AISC Design Guide 1, 3rd ed. (2024) text (ssi-steel.com reproduction)", "Tekla Structural Designer 2026, Column base plate design to AISC 360 (help.trimble.com ref_baseplatesaisc360) (μ 0.4 default; φ not stated by Tekla)"]),
  shear_rods_two: m(
    "shear_rods_two",
    "Tekla Structural Designer base plate method; AISC DG1 Example 4.7-6",
    "shear sharing among anchor rods",
    "In oversized holes only two of the four rods are taken to resist shear unless plate washers are welded to the plate, which makes all four share it.",
    "secondary",
    ["Tekla Structural Designer base plate documentation (search summary)", "Dlubal summary of DG1"],
  ),
  osha_erection: m(
    "osha_erection",
    "29 CFR 1926.755",
    "(a)(1), (a)(2)",
    "At least four anchor rods; the rods, the column-to-plate weld and the foundation resist 300 lb applied 18 in. from the extreme outer face of the column in each direction at the top of the column shaft. Here: rod tension from that moment over the rod spacing, against the rod design strengths.",
    "unconfirmed",
    ["https://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.755"],
    "Erection load screened on plate and rods only. Check the column-to-plate weld and foundation under this load in each direction.",
  ),
  embedment_fit: m("embedment_fit", "MutinyBIM detailing rule (design criteria)", "rod heads above the bottom mat", "Footing thickness − hef ≥ bottom cover + the two bottom bar diameters, so the rod heads clear the bottom mat.", "derivation", ["Geometry"]),
  plate_fit: m("plate_fit", "MutinyBIM detailing rule (design criteria)", "rod clearance and plate edge distance", "Rod centre to column face and rod centre to plate edge at least the design-criteria distances, which the engineer may change.", "derivation", ["Geometry"]),
} as const satisfies Record<string, PadMethod>);

export type PadMethodId = keyof typeof PAD_METHODS;
export type PadMethodRegistry = Readonly<Record<PadMethodId, PadMethod>>;

/** A method as a citation row on a value or a step. */
export function methodCite(id: PadMethodId, registry: PadMethodRegistry = PAD_METHODS): Citation {
  const meth = registry[id];
  const isCode = /^(ACI|AISC|29 CFR|ASTM|ASME)/.test(meth.standard);
  const ed = /(\d{4})/.exec(meth.standard)?.[1] ?? null;
  return {
    source: isCode ? "code" : meth.standard.startsWith("MutinyBIM") ? "design_criteria" : "method",
    code: meth.standard,
    edition: ed,
    clause: meth.clause,
    detail: meth.evidence === "unconfirmed" ? `${meth.statement} (not yet confirmed against the licensed text)` : meth.statement,
    text: `${meth.standard} ${meth.clause}`,
  };
}

/** ASTM F1554 rod grades: yield and the lower end of the tensile range, ksi. */
export const ROD_GRADES = Object.freeze({
  "F1554-36": { fy: 36, fu: 58 },
  "F1554-55": { fy: 55, fu: 75 },
  "F1554-105": { fy: 105, fu: 125 },
} as const);
export type RodGrade = keyof typeof ROD_GRADES;

export const PLATE_GRADES = Object.freeze({ A36: { fy: 36 }, "A572-50": { fy: 50 } } as const);
export type PlateGrade = keyof typeof PLATE_GRADES;

export interface RodRow {
  readonly da: number;
  readonly label: string;
  readonly threadsPerIn: number;
  /** Largest hole in the plate and smallest plate washer (size, thickness), in. */
  readonly hole: number;
  readonly washer: number;
  readonly washerThickness: number;
  /** Whether a reachable source confirmed this hole and washer row. */
  readonly holeRowConfirmed: boolean;
}

/** Anchor rod diameters this calc designs with, with the UNC thread count and the hole and plate washer row. */
export const ROD_TABLE: readonly RodRow[] = Object.freeze([
  // DG1 3rd ed. Table 4-3 (Manual 16th ed.), F1554 Grade 36 washers.
  { da: 0.75, label: "3/4", threadsPerIn: 10, hole: 1.3125, washer: 2, washerThickness: 0.25, holeRowConfirmed: true },
  { da: 0.875, label: "7/8", threadsPerIn: 9, hole: 1.5625, washer: 2.5, washerThickness: 0.375, holeRowConfirmed: true },
  { da: 1, label: "1", threadsPerIn: 8, hole: 1.875, washer: 3, washerThickness: 0.375, holeRowConfirmed: true },
  { da: 1.25, label: "1-1/4", threadsPerIn: 7, hole: 2.125, washer: 3.5, washerThickness: 0.375, holeRowConfirmed: true },
  { da: 1.5, label: "1-1/2", threadsPerIn: 6, hole: 2.375, washer: 4, washerThickness: 0.375, holeRowConfirmed: true },
  { da: 1.75, label: "1-3/4", threadsPerIn: 5, hole: 2.875, washer: 4.5, washerThickness: 0.75, holeRowConfirmed: true },
  { da: 2, label: "2", threadsPerIn: 4.5, hole: 3.25, washer: 5, washerThickness: 0.75, holeRowConfirmed: true },
]);

/** The smallest rod in the table, where auto-design starts. */
export const SMALLEST_ROD: RodRow = ROD_TABLE.reduce((a, b) => (b.da < a.da ? b : a));


export const rodRow = (da: number): RodRow | null => ROD_TABLE.find((r) => Math.abs(r.da - da) < 1e-6) ?? null;
/** Tensile stress area, in². */
export const rodStressArea = (r: RodRow): number => 0.7854 * (r.da - 0.9743 / r.threadsPerIn) ** 2;
/** Bearing area of a heavy hex nut head, in². */
export function nutBearingArea(da: number): number {
  const f = 1.5 * da + 0.125;
  return (Math.sqrt(3) / 2) * f * f - (Math.PI * da * da) / 4;
}

/** Conversions from SI input units into the imperial units the engine works in. */
export const SI_TO = Object.freeze({
  /** m → ft */ largeLength: 1 / 0.3048,
  /** mm → in */ smallLength: 1 / 25.4,
  /** kN → kip */ force: 1 / 4.4482216152605,
  /** kN·m → kip·ft */ moment: 1 / 1.3558179483314,
  /** kPa → psf */ soilPressure: 1 / 0.04788025898,
  /** MPa → psi */ concreteStress: 1 / 0.00689475729,
  /** MPa → ksi */ steelStress: 1 / 6.89475729,
  /** kN/m³ → pcf */ unitWeight: 1 / 0.157087463,
});

/** ACI 318M bar designations (No. 10 … No. 36) and the A615 inch-pound bar each is. */
export const METRIC_BAR_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "10": "#3",
  "13": "#4",
  "16": "#5",
  "19": "#6",
  "22": "#7",
  "25": "#8",
  "29": "#9",
  "32": "#10",
  "36": "#11",
  "43": "#14",
  "57": "#18",
});

export const WATER_PCF = 62.4;
