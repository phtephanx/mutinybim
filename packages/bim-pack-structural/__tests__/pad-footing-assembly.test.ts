/**
 * `struct.pad_footing_assembly`: an isolated pad footing, its bottom bars, a
 * gravity base plate and four anchor rods designed and checked together.
 *
 * The expected numbers are worked by hand from the code text (ACI 318-19
 * Chapters 13, 17 and 22, AISC 360-22 J2 and J8, AISC Design Guide 1, OSHA
 * 1926.755) and typed here as literals; none comes from calling the engine's
 * own formulas. The working is in the comments next to each value.
 *
 * Synthetic data only.
 */
import { designPadAssembly, padCheckInputOf, padFootingAssemblyInputSchema, PAD_METHODS, runPadAssembly, type PadAssemblyDetail, type PadMethodRegistry } from "../src";

type Input = Parameters<typeof padFootingAssemblyInputSchema.parse>[0];
type Obj = Record<string, unknown>;

/** Every geometry value given: a check-only run of one known footing, plate and rod group. */
const BASE = {
  units: "imperial",
  mode: "check",
  design_id: "T1",
  revision: "A",
  reactions: [
    { id: "S", label: "Service D + L", level: "service", compression: 120 },
    { id: "U", label: "Strength 1.2D + 1.6L", level: "strength", compression: 168 },
  ],
  soil: { allowable_bearing: 3000, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 120, embedment_depth: 4, groundwater: "none" },
  materials: { fc: 4000, fy: 60000, plate_grade: "A36", rod_grade: "F1554-36" },
  column: { section: "W10X33", d: 9.73, bf: 7.96, tf: 0.435, tw: 0.29, orientation_deg: 0 },
  footing: { width_x: 7, width_y: 7, thickness: 18, cover: 3, bars_x: { size: "#5", count: 9 }, bars_y: { size: "#5", count: 9 } },
  plate: { n: 16, b: 12, thickness: 1, grout_thickness: 1.5, weld_size: 0.25 },
  anchors: { diameter: 0.75, embedment: 12, spacing_n: 13, spacing_b: 8, hole_diameter: 1.3125, shear_transfer: "friction" },
} as const;

/** The same engineer inputs with no geometry: auto-design picks every size. */
const AUTO = { ...BASE, mode: "auto", footing: { cover: 3 }, plate: { grout_thickness: 1.5 }, anchors: { diameter: 0.75, embedment: 12, hole_diameter: 1.3125, shear_transfer: "friction" } } as const;

const merge = (base: Obj, over: Obj): Obj => {
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k]) ? merge(base[k] as Obj, v as Obj) : v;
  return out;
};
const run = (over: Obj = {}, base: Obj = BASE, methods?: PadMethodRegistry): PadAssemblyDetail => designPadAssembly(padFootingAssemblyInputSchema.parse(merge(base, over) as Input), methods ? { methods } : {});
const check = (r: PadAssemblyDetail, key: string) => {
  const c = r.checks.find((x) => x.key === key);
  if (!c) throw new Error(`no check ${key}: ${r.checks.map((x) => x.key).join(", ")}`);
  return c;
};
const has = (r: PadAssemblyDetail, key: string) => r.checks.some((x) => x.key === key);

/** The method registry with every method marked confirmed: exercises the PASS path that real runs reach once the open references are confirmed. */
const CONFIRMED = Object.fromEntries(Object.entries(PAD_METHODS).map(([id, m]) => [id, { ...m, evidence: m.evidence === "unconfirmed" ? "secondary" : m.evidence }])) as unknown as PadMethodRegistry;

describe("pad footing assembly: a straightforward check", () => {
  const r = run();

  it("soil bearing: q = (P + footing + soil above) / A", () => {
    // A = 84 x 84 = 7056 in.²; footing 7056·18·150/1728 = 11,025 lb;
    // soil above the footing less the column envelope (Tekla's Af − Ac):
    // (7056 − 9.73·7.96)·(48 − 18)·120/1728 = 14,538.6 lb;
    // q = (120,000 + 11,025 + 14,538.6)/7056·144 = 2,970.7 psf.
    const c = check(r, "bearing:S");
    expect(c.demand).toBeCloseTo(2970.7, 0);
    expect(c.capacity).toBe(3000);
    expect(c.status).toBe("pass");
  });

  it("plate bearing: AISC J8 with √(A2/A1) capped at 2", () => {
    // φPp = 0.65·0.85·4000·192·2 = 848,640 lb.
    const c = check(r, "plate_bearing");
    expect(c.capacity).toBeCloseTo(848.64, 2);
    expect(c.demand).toBeCloseTo(168, 6);
  });

  it("plate thickness: Design Guide 1, cantilever m governs", () => {
    // m = (16 − 0.95·9.73)/2 = 3.378; n = (12 − 0.8·7.96)/2 = 2.816;
    // X = 4·9.73·7.96/17.69²·168/848.64 = 0.1960, λ = 0.4668, λn' = 1.027;
    // t = 3.378·√(2·168,000/(0.9·36,000·12·16)) = 0.785 in.
    const c = check(r, "plate_thickness");
    expect(c.demand).toBeCloseTo(0.785, 3);
    expect(c.capacity).toBe(1);
  });

  it("punching, Tekla default: d/2 from the column face, λs applied", () => {
    // d = 18 − 3 − 0.625 = 14.375 (average of the two layers); λs = √(2/(1 + 1.4375)) = 0.9058;
    // section 9.73 + d = 24.105 by 7.96 + d = 22.335; bo = 92.88 in.;
    // Vu = 168,000·(1 − 24.105·22.335/7056) = 155.2 kip; vc = 4·λs·√4000 (row (a) governs);
    // φVc = 0.75·4·0.9058·√4000·92.88·14.375 = 229.5 kip.
    expect(check(r, "footing.two_way_shear").words).toContain("Vu 155.2 kip vs φVc 229.5 kip");
  });

  it("one-way shear x, Tekla default: d from the column face, λs applied", () => {
    // dx = 14.6875; λs = √(2/(1 + 1.46875)) = 0.9001; ρw = 9·0.31/(84·14.6875) = 0.002261;
    // Vu = 23.81 psi·84·((84 − 9.73)/2 − 14.6875) = 44.9 kip; φVc = 0.75·8·λs·ρw^(1/3)·√4000·84·14.6875 = 55.3 kip.
    expect(check(r, "footing.one_way_shear_x").words).toContain("Vu 44.9 kip vs φVc 55.3 kip");
  });

  it("ACI 318-19 basis on request: sections halfway to the plate edge (13.2.7), λs neglected (13.2.6.2)", () => {
    const aci = run({ code: { critical_section: "base_plate_midway", size_effect: false } });
    // section (9.73 + 16)/2 + d = 27.24 by (7.96 + 12)/2 + d = 24.355; bo = 103.19 in.;
    // Vu = 168,000 − 168,000/7056·27.24·24.355 = 152.2 kip; φVc = 0.75·4·√4000·103.19·14.375 = 281.4 kip.
    expect(check(aci, "footing.two_way_shear").words).toContain("Vu 152.2 kip vs φVc 281.4 kip");
    // Vu = 23.81 psi·84·((84 − 12.865)/2 − 14.6875) = 41.8 kip; φVc = 0.75·8·ρw^(1/3)·√4000·84·14.6875 = 61.5 kip.
    expect(check(aci, "footing.one_way_shear_x").words).toContain("Vu 41.8 kip vs φVc 61.5 kip");
  });

  it("weld: the column perimeter at 0.75·0.6·FEXX·0.707·w", () => {
    // Compression only: no weld strength check, only the J2.4 minimum (min(tf, tp) = 0.435 → 3/16 in.).
    expect(check(r, "weld_min_size").demand).toBeCloseTo(0.1875, 6);
    expect(has(r, "weld_strength:U")).toBe(false);
  });

  it("zero tension still gets the minimum anchorage: four rods and the OSHA erection load", () => {
    // 1926.755: 300 lb at 18 in. from the column face; about the flange: 300·(18 + 7.96/2)/8/2 = 412.1 lb per rod.
    expect(check(r, "osha_rod_count").demand).toBe(4);
    const c = check(r, "osha_rods");
    expect(c.demand).toBeCloseTo(0.41, 2); // rows carry kip to 2 decimals
    expect(c.capacity).toBeCloseTo(14.549, 2); // φNsa = 0.75·0.3345·58,000
    expect(has(r, "rod_tension:U")).toBe(false);
  });

  it("withholds PASS until the erection check covers the foundation and weld", () => {
    expect(r.failures).toEqual([]);
    expect(r.status).toBe("UNVERIFIED");
    expect(r.unverified).toContainEqual(expect.objectContaining({ method: "osha_erection", toConfirm: expect.stringMatching(/weld and foundation/) }));
    const open = { ...PAD_METHODS, aci17_steel_tension: { ...PAD_METHODS.aci17_steel_tension, evidence: "unconfirmed" } } as unknown as PadMethodRegistry;
    const u = run({}, BASE, open);
    expect(u.status).toBe("UNVERIFIED");
    expect(u.unverified.map((x) => x.method)).toEqual(expect.arrayContaining(["aci17_steel_tension"]));
    expect(run({}, BASE, CONFIRMED).status).toBe("PASS");
  });

  it("cannot make a tubular column a W section by entering four dimensions", () => {
    // A tube is designed as a tube: DG1's HSS plate method on its design wall, never the W method with the typed flanges.
    const tube = run({ column: { section: "HSS8X8X1/4", d: 8, bf: 8, tf: 0.25, tw: 0.25 } });
    expect(tube.checks.find((c) => c.key === "plate_thickness")?.methods.map((m) => m.id)).toEqual(["dg1_thickness_hss"]);
    expect(tube.notes.join(" ")).toMatch(/HSS design wall 0\.233 in\./);
    expect(run({ column: { section: "HSS6.625X0.280" } }).unsupported.join(" ")).toMatch(/round HSS and pipe columns are outside this calc/);
  });

  it("never says PASS when a required check is missing", () => {
    // Without a bearing basis the soil bearing check cannot run; the rest still pass on a confirmed registry.
    const noBasis = run({ soil: { bearing_basis: undefined } }, BASE, CONFIRMED);
    expect(has(noBasis, "bearing:S")).toBe(false);
    expect(noBasis.status).toBe("INCOMPLETE INPUTS");
  });

  it("the calc point form cites every value", () => {
    const out = runPadAssembly(padFootingAssemblyInputSchema.parse(BASE as unknown as Input));
    expect(out.values.length).toBeGreaterThan(5);
    for (const v of out.values) expect(v.cite.length).toBeGreaterThan(0);
  });
});

describe("pad footing assembly: uplift, the rods and the plate in tension", () => {
  const up = run({ reactions: [{ id: "S", label: "s", level: "service", uplift: 10 }, { id: "U", label: "u", level: "strength", uplift: 20 }] });

  it("is UNSUPPORTED for the footing top steel but still checks uplift, the rods and the plate", () => {
    expect(up.status).toBe("UNSUPPORTED");
    expect(up.unsupported.join(" ")).toMatch(/top reinforcement/);
    // Uplift: 1.5·10 = 15 kip vs footing 11,025 + soil 14,538.6 = 25.56 kip.
    const u = check(up, "uplift:S");
    expect(u.demand).toBeCloseTo(15, 6);
    expect(u.capacity).toBeCloseTo(25.56, 2);
    // Rod steel: 20/4 = 5 kip vs φNsa = 0.75·0.7854(0.75 − 0.9743/10)²·58,000 = 14.549 kip.
    expect(check(up, "rod_tension:U").capacity).toBeCloseTo(14.549, 2);
    // AISC J3.7 as Tekla checks the rods: φ·0.75Fu·Ab = 0.75·0.75·58·π·0.75²/4 = 14.41 kip.
    expect(check(up, "rod_tension_aisc:U").capacity).toBeCloseTo(14.41, 2);
    // Breakout: hef 12, edges 35.5 and 38 in. > 18; ANc = (13 + 36)(8 + 36) = 2156, ANco = 1296;
    // Nb = min(24·√4000·12^1.5, 16·√4000·12^(5/3)) = 63,098 lb; φNcbg = 0.7·2156/1296·63,098 = 73.48 kip.
    expect(check(up, "breakout_tension:U").capacity).toBeCloseTo(73.478, 2);
    // Pullout: heavy hex nut F = 1.25 in., Abrg = (√3/2)·1.25² − π·0.75²/4 = 0.9114 in.²; φNpn = 0.7·8·0.9114·4000 = 20.41 kip.
    expect(check(up, "pullout:U").capacity).toBeCloseTo(20.415, 2);
    // Plate in tension: a = 13/2 − 9.73/2 = 1.635; b_eff = min(DG1 2a per rod × 2 = 6.54, Tekla min(B, bf + N − d) = 12) = 6.54;
    // t = √(4·10,000·1.635/(0.9·36,000·6.54)) = 0.556 in.
    expect(check(up, "plate_tension:U").demand).toBeCloseTo(0.5556, 3);
    // Weld: L = 2(2·7.96 − 0.29) + 2(9.73 − 0.87) = 48.98 in. at 0.75·0.6·70·0.707·0.25 = 5.568 kip/in. = 272.7 kip.
    expect(check(up, "weld_strength:U").capacity).toBeCloseTo(272.7, 1);
  });

  it("an anchor failure: rod steel in tension governs at 60 kip of uplift", () => {
    // 60/4 = 15 kip > 14.549 (fail, 1.031); breakout 60/73.48 = 0.817; pullout 15/20.41 = 0.735.
    const r = run({ reactions: [{ id: "U", label: "u", level: "strength", uplift: 60 }] });
    expect(check(r, "rod_tension:U").status).toBe("fail");
    expect(check(r, "rod_tension:U").utilisation).toBeCloseTo(1.031, 2);
    expect(check(r, "breakout_tension:U").status).toBe("pass");
    expect(check(r, "pullout:U").status).toBe("pass");
    expect(r.status).toBe("FAIL");
  });

  it("AISC J3 rod shear and tension with shear, as Tekla checks the rods", () => {
    // Uplift 20 kip with 6 kip of shear on the rods: two rods take the shear (oversized holes), 3 kip each.
    // Ab = π·0.75²/4 = 0.4418 in.²; Fnv = 0.450·58 × 0.80 grout = 20.88 ksi; φRnv = 0.75·20.88·0.4418 = 6.918 kip.
    // frv = 3/0.4418 = 6.791 ksi; F'nt = 1.3·43.5 − 43.5·6.791/(0.75·20.88) = 37.69 ksi ≤ 43.5; φF'nt·Ab = 12.49 kip vs 5 kip.
    const r = run({ reactions: [{ id: "S", label: "s", level: "service", uplift: 10, vx: 6 }, { id: "U", label: "u", level: "strength", uplift: 20, vx: 6 }], anchors: { shear_transfer: "anchor_rods" } });
    expect(check(r, "rod_shear_aisc:U").capacity).toBeCloseTo(6.92, 2);
    expect(check(r, "rod_shear_aisc:U").demand).toBeCloseTo(3, 6);
    expect(check(r, "rod_combined_aisc:U").capacity).toBeCloseTo(12.49, 2);
    expect(check(r, "rod_combined_aisc:U").demand).toBeCloseTo(5, 6);
  });

  it("side-face blowout: two rods along a near edge use Nsb without the corner factor (17.6.4.2)", () => {
    // Footing 21 × 20 in. so ca1 = 21/2 − 13/2 = 4 in. < 0.4·hef = 4.8 in.; ca2 = 20/2 − 8/2 = 6 in. (< 3ca1, but the pair rule applies).
    // Abrg = 0.9114 in.²; Nsb = 160·4·√0.9114·√4000 = 38,642 lb; s = 8 < 6ca1 = 24: Nsbg = (1 + 8/24)·Nsb = 51,523 lb; φ = 0.70 → 36.07 kip.
    const r = run({ footing: { width_x: 21 / 12, width_y: 20 / 12 }, reactions: [{ id: "U", label: "u", level: "strength", uplift: 20 }] });
    expect(check(r, "side_face_x:U").capacity).toBeCloseTo(36.07, 1);
    expect(check(r, "side_face_x:U").demand).toBeCloseTo(10, 6);
    expect(has(r, "side_face_y:U")).toBe(false); // ca1 = 6 ≥ 4.8
  });

  it("tension and shear interaction: both ratios above 0.2, so the sum is held to 1.2 (17.8.3)", () => {
    // N ratio = max(5/14.549, 20/73.478, 5/20.415) = 0.3437; V ratio = max(3/6.052, 0.155, 6/146.955) = 0.4957;
    // (0.3437 + 0.4957)/1.2 = 0.6995.
    const r = run({ reactions: [{ id: "U", label: "u", level: "strength", uplift: 20, vx: 6 }], anchors: { shear_transfer: "anchor_rods" } });
    expect(check(r, "interaction:U").utilisation).toBeCloseTo(0.6995, 2);
  });

  it("dead surcharge resists uplift; live surcharge never does", () => {
    // 100 psf dead on 49 ft² = 4.9 kip: 25.564 + 4.9 = 30.464 kip. 250 psf live adds nothing.
    const r = run({ reactions: [{ id: "S", label: "s", level: "service", uplift: 10 }], soil: { dead_surcharge: 100, live_surcharge: 250 } });
    expect(check(r, "uplift:S").capacity).toBeCloseTo(30.46, 2);
  });
});

describe("pad footing assembly: shear", () => {
  const sheared = (vx: number, over: Obj = {}) => run(merge({ reactions: [{ id: "S", label: "s", level: "service", compression: 120, vx }, { id: "U", label: "u", level: "strength", compression: 168, vx }] }, over));

  it("sliding: μ·N/FS with dead weight only, passive only when elected", () => {
    // N = 120 + 11.025 + 14.539 = 145.564 kip; 0.35·145.564/1.5 = 33.965 kip.
    const r = sheared(40);
    expect(check(r, "sliding:S").capacity).toBeCloseTo(33.96, 2); // rows carry kip to 2 decimals
    expect(check(r, "sliding:S").status).toBe("fail");
    const withPassive = sheared(40, { soil: { passive: { elect: true, resistance: 10 } } });
    expect(check(withPassive, "sliding:S").capacity).toBeCloseTo(43.96, 2);
    expect(check(withPassive, "sliding:S").status).toBe("pass");
  });

  it("live surcharge adds to bearing but never to sliding resistance", () => {
    const r = sheared(4, { soil: { dead_surcharge: 100, live_surcharge: 250 } });
    // Sliding: 0.35·(145.564 + 4.9)/1.5 = 35.108 kip (live 12.25 kip not counted).
    expect(check(r, "sliding:S").capacity).toBeCloseTo(35.108, 2);
    // Bearing counts both: total 145,564 + 4,900 + 12,250 = 162,714 lb; e = 4000·19.5/162,714 = 0.4794 in.;
    // q = 162,714/7056·144·(1 + 6·0.4794/84) = 3,434 psf.
    expect(check(r, "bearing:S").demand).toBeCloseTo(3434, -1);
  });

  it("shear goes by friction or by the rods, never both", () => {
    const friction = sheared(6);
    expect(has(friction, "shear_friction:U")).toBe(true);
    // DG1 3rd ed. Eq. 4-30: 0.65·0.40·168 = 43.68 kip ≤ 0.75·min(0.2·4000, 800)·192 = 115.2 kip.
    expect(check(friction, "shear_friction:U").capacity).toBeCloseTo(43.68, 3);
    expect(has(friction, "rod_shear:U")).toBe(false);
    const rods = sheared(6, { anchors: { shear_transfer: "anchor_rods" } });
    expect(has(rods, "shear_friction:U")).toBe(false);
    // Two rods take the shear (washers not welded): 3 kip vs 0.65·0.6·0.3345·58,000·0.8 (grout) = 6.05 kip.
    expect(check(rods, "rod_shear:U").demand).toBeCloseTo(3, 6);
    expect(check(rods, "rod_shear:U").capacity).toBeCloseTo(6.052, 2);
    // Pryout: kcp 2: 0.7·2·104,968 = 146.96 kip.
    expect(check(rods, "pryout:U").capacity).toBeCloseTo(146.955, 1);
    // Concrete breakout toward x: ca1 = 42 − 6.5 = 35.5, limited by ca2 38/1.5 = 25.33 (17.7.2.1.2);
    // Avc = (2·38 + 8)·18 = 1512, Avco = 4.5·25.33² = 2888.9, ψh = √(38/18) = 1.453, Vb = 9·√4000·25.33^1.5 = 72.58 kip;
    // φVcb = 0.7·1512/2888.9·1.453·72.58 = 38.64 kip; 6/38.64 = 0.155.
    expect(check(rods, "breakout_shear:U").utilisation).toBeCloseTo(0.155, 3);
  });

  it("a shear lug is UNSUPPORTED, not silently replaced", () => {
    const r = sheared(6, { anchors: { shear_transfer: "shear_lug" }, soil: { allowable_bearing: 4000 } });
    expect(r.failures).toEqual([]);
    expect(r.status).toBe("UNSUPPORTED");
    expect(r.unsupported.join(" ")).toMatch(/lug/i);
  });

  it("shear without a transfer method is an incomplete input", () => {
    const r = sheared(6, { anchors: { shear_transfer: undefined }, soil: { allowable_bearing: 4000 } });
    expect(r.failures).toEqual([]);
    expect(r.status).toBe("INCOMPLETE INPUTS");
    expect(r.missing.join(" ")).toMatch(/shear_transfer/);
  });
});

describe("pad footing assembly: edges, moments and missing inputs", () => {
  it("insufficient edge distance fails the anchor edge check", () => {
    // 18 in. footing: x edge = 9 − 6.5 = 2.5 in. < 3 in. (cover, Table 17.9.2(a) untorqued): 3/2.5 = 1.2.
    const r = run({ footing: { width_x: 1.5 } });
    expect(check(r, "anchor_edge").status).toBe("fail");
    expect(check(r, "anchor_edge").utilisation).toBeCloseTo(1.2, 3);
  });

  it("a moment makes the run UNSUPPORTED and is reported, never dropped", () => {
    const r = run({ reactions: [{ id: "S", label: "s", level: "service", compression: 120, mx: 15 }, { id: "U", label: "u", level: "strength", compression: 168 }] });
    expect(r.status).toBe("UNSUPPORTED");
    expect(r.missing).toEqual([]);
    expect(r.unsupported.join(" ")).toMatch(/moment/i);
    expect(r.unsupported.join(" ")).toMatch(/required check not run for the unsupported condition: soil bearing/);
    expect(r.reactions.find((s) => s.id === "S")?.mx).toBe(15);
    expect(has(r, "bearing:S")).toBe(false);
  });

  it("missing embedment: INCOMPLETE INPUTS, never an invented hef", () => {
    const r = run({ anchors: { embedment: undefined } });
    expect(r.status).toBe("INCOMPLETE INPUTS");
    expect(r.missing.join(" ")).toMatch(/embedment/);
    expect(has(r, "breakout_tension:U")).toBe(false);
  });

  it("missing bearing basis: INCOMPLETE INPUTS", () => {
    const r = run({ soil: { bearing_basis: undefined } });
    expect(r.status).toBe("INCOMPLETE INPUTS");
    expect(r.missing.join(" ")).toMatch(/bearing_basis/);
  });

  it("net bearing deducts γs·Df", () => {
    // 2,970.7 − 120·4 = 2,490.7 psf.
    expect(check(run({ soil: { bearing_basis: "net" } }), "bearing:S").demand).toBeCloseTo(2490.7, 0);
  });
});

describe("pad footing assembly: auto-design", () => {
  const smaller = (r: PadAssemblyDetail, over: (i: Obj) => Obj) => {
    const input = padCheckInputOf(r) as unknown as Obj;
    return designPadAssembly(padFootingAssemblyInputSchema.parse(over(input) as Input));
  };

  it("bearing controls the plan: one 3 in. step smaller fails bearing", () => {
    const r = run({}, AUTO);
    const d = r.design!;
    expect(r.failures).toEqual([]);
    expect(d.footing.widthX).toBe(d.footing.widthY);
    expect(check(r, "bearing:S").utilisation).toBeGreaterThan(0.95);
    const less = smaller(r, (i) => merge(i, { footing: { width_x: d.footing.widthX - 0.25, width_y: d.footing.widthY - 0.25 } }));
    expect(check(less, "bearing:S").status).toBe("fail");
  });

  it("shear controls the thickness: one inch thinner fails a shear check", () => {
    const r = run({ reactions: [{ id: "S", label: "s", level: "service", compression: 300 }, { id: "U", label: "u", level: "strength", compression: 440 }], soil: { allowable_bearing: 9000 } }, AUTO);
    expect(r.failures).toEqual([]);
    const t = r.design!.footing.thickness;
    const thinner = smaller(r, (i) => merge(i, { footing: { thickness: t - 1 } }));
    const failed = thinner.checks.filter((c) => c.status === "fail").map((c) => c.key);
    expect(failed.some((k) => /two_way_shear|one_way_shear/.test(k))).toBe(true);
  });

  it("flexure controls the bars on a large, lightly loaded footing: one bar fewer fails flexure or steel", () => {
    const r = run({ reactions: [{ id: "S", label: "s", level: "service", compression: 200 }, { id: "U", label: "u", level: "strength", compression: 300 }], soil: { allowable_bearing: 1500 } }, AUTO);
    expect(r.failures).toEqual([]);
    expect(Math.max(check(r, "footing.flexure_x").utilisation, check(r, "footing.flexure_y").utilisation)).toBeGreaterThan(0.95);
    const d = r.design!;
    const fewer = smaller(r, (i) => merge(i, { footing: { bars_x: { size: d.footing.barsX.size, count: d.footing.barsX.count - 1 } } }));
    expect(fewer.checks.some((c) => c.status === "fail" && /footing\.(flexure|steel)_x/.test(c.key))).toBe(true);
  });

  it("plate bending controls the plate thickness: one 1/8 in. step thinner fails Design Guide 1", () => {
    const r = run({}, AUTO);
    const tp = r.design!.plate.thickness;
    expect(check(r, "plate_thickness").utilisation).toBeGreaterThan(0.85);
    const thinner = smaller(r, (i) => merge(i, { plate: { thickness: tp - 0.125 } }));
    expect(check(thinner, "plate_thickness").status).toBe("fail");
  });

  it("plate bearing fails on a weak concrete and a heavy load", () => {
    // f'c 2500: φPp = 0.65·0.85·2500·192·2 = 530.4 kip < 600 kip.
    const r = run({ reactions: [{ id: "S", label: "s", level: "service", compression: 400 }, { id: "U", label: "u", level: "strength", compression: 600 }], materials: { fc: 2500 } });
    expect(check(r, "plate_bearing").capacity).toBeCloseTo(530.4, 2);
    expect(check(r, "plate_bearing").status).toBe("fail");
  });

  it("a locked value is kept, and the recheck of the design gives the same checks", () => {
    const r = run({ footing: { thickness: 24 } }, AUTO);
    expect(r.design!.footing.thickness).toBe(24);
    expect(r.design!.locked).toContain("footing.thickness");
    const re = designPadAssembly(padFootingAssemblyInputSchema.parse(padCheckInputOf(r) as unknown as Input));
    expect(re.mode).toBe("check");
    expect(re.status).toBe(r.status);
    const u = (x: PadAssemblyDetail) => Object.fromEntries(x.checks.map((c) => [c.key, Math.round(c.utilisation * 1000) / 1000]));
    expect(u(re)).toEqual(u(r));
  });

  it("a hand edit after a passing design is rechecked on its own checks", () => {
    const r = run({}, AUTO, CONFIRMED);
    expect(r.status).toBe("PASS");
    const edited = padCheckInputOf(r) as unknown as Obj;
    const re = designPadAssembly(padFootingAssemblyInputSchema.parse(merge(edited, { footing: { thickness: 12 } }) as Input), { methods: CONFIRMED });
    expect(re.status).toBe("FAIL");
  });
});

describe("pad footing assembly: units and revisions", () => {
  it("SI input gives the same checks as the imperial input", () => {
    const si = {
      units: "si",
      mode: "check",
      design_id: "T1",
      revision: "A",
      reactions: [
        { id: "S", label: "Service D + L", level: "service", compression: 533.787 }, // 120 kip
        { id: "U", label: "Strength 1.2D + 1.6L", level: "strength", compression: 747.302 }, // 168 kip
      ],
      soil: { allowable_bearing: 143.641, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 18.8501, embedment_depth: 1.2192, groundwater: "none" },
      materials: { fc: 27.579, fy: 413.6854, plate_grade: "A36", rod_grade: "F1554-36" },
      column: { section: "W10X33", d: 247.142, bf: 202.184, tf: 11.049, tw: 7.366, orientation_deg: 0 },
      footing: { width_x: 2.1336, width_y: 2.1336, thickness: 457.2, cover: 76.2, bars_x: { size: "#5", count: 9 }, bars_y: { size: "#5", count: 9 } },
      plate: { n: 406.4, b: 304.8, thickness: 25.4, grout_thickness: 38.1, weld_size: 6.35, min_thickness: 12.7 }, // the SI default minimum is 12 mm, not 1/2 in.
      anchors: { diameter: 19.05, embedment: 304.8, spacing_n: 330.2, spacing_b: 203.2, hole_diameter: 33.3375, shear_transfer: "friction" },
    };
    const a = run();
    const b = designPadAssembly(padFootingAssemblyInputSchema.parse(si as unknown as Input));
    expect(b.checks.map((c) => c.key)).toEqual(a.checks.map((c) => c.key));
    for (const c of a.checks) expect(Math.abs(check(b, c.key).utilisation - c.utilisation)).toBeLessThan(2e-3);
    expect(b.status).toBe(a.status);
  });

  it("the fingerprint is the run's revision id: the same input gives the same one, any change a new one", () => {
    const a = run();
    expect(run().fingerprint).toBe(a.fingerprint);
    expect(a.fingerprint).toMatch(/^sha384:[0-9a-f]{96}$/);
    expect(run({ footing: { thickness: 19 } }).fingerprint).not.toBe(a.fingerprint);
    expect(run({ revision: "B" }).fingerprint).not.toBe(a.fingerprint);
  });
});
