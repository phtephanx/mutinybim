/**
 * `struct.pad_footing_assembly` under a rectangular or square HSS column.
 *
 * The footing and anchor checks only see the column's footprint, so they
 * run as for a W. What changes is the plate and its weld: DG1 takes both
 * cantilevers at 0.95 times the tube's depth and width and drops λn' (DG1
 * 2nd ed. §3.1.3, 3rd ed. §4.3.1); the design wall is 0.93 × the nominal
 * wall (AISC 360-22 B4.2, ERW); the fillet is counted on the tube's flat
 * faces only. Round HSS and pipe are refused.
 *
 * Expected numbers are worked by hand in the comments. Synthetic data only.
 */
import { designPadAssembly, padFootingAssemblyInputSchema, parseHssDesignation, PAD_METHODS, type PadAssemblyDetail, type PadMethodRegistry } from "../src";

type Input = Parameters<typeof padFootingAssemblyInputSchema.parse>[0];

/** The W10X33 check of pad-footing-assembly.test.ts with an HSS8X8X1/2 in its place. */
const BASE = {
  units: "imperial",
  mode: "check",
  design_id: "H1",
  revision: "A",
  reactions: [
    { id: "S", label: "Service D + L", level: "service", compression: 120 },
    { id: "U", label: "Strength 1.2D + 1.6L", level: "strength", compression: 168 },
  ],
  soil: { allowable_bearing: 3000, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 120, embedment_depth: 4, groundwater: "none" },
  materials: { fc: 4000, fy: 60000, plate_grade: "A36", rod_grade: "F1554-36" },
  column: { section: "HSS8X8X1/2", orientation_deg: 0 },
  footing: { width_x: 7, width_y: 7, thickness: 18, cover: 3, bars_x: { size: "#5", count: 9 }, bars_y: { size: "#5", count: 9 } },
  plate: { n: 16, b: 12, thickness: 1, grout_thickness: 1.5, weld_size: 0.25 },
  anchors: { diameter: 0.75, embedment: 12, spacing_n: 13, spacing_b: 8, hole_diameter: 1.3125, shear_transfer: "friction" },
} as const;

const run = (column: Record<string, unknown> = BASE.column, extra: Record<string, unknown> = {}): PadAssemblyDetail =>
  designPadAssembly(padFootingAssemblyInputSchema.parse({ ...BASE, column, ...extra } as Input));
/** The method registry with every method marked confirmed, as pad-footing-assembly.test.ts does: the PASS path. */
const CONFIRMED = Object.fromEntries(Object.entries(PAD_METHODS).map(([id, m]) => [id, { ...m, evidence: m.evidence === "unconfirmed" ? "secondary" : m.evidence }])) as unknown as PadMethodRegistry;
const confirmedRun = (): PadAssemblyDetail => designPadAssembly(padFootingAssemblyInputSchema.parse({ ...BASE } as Input), { methods: CONFIRMED });
const check = (r: PadAssemblyDetail, key: string) => {
  const c = r.checks.find((x) => x.key === key);
  if (!c) throw new Error(`no check ${key}: ${r.checks.map((x) => x.key).join(", ")}`);
  return c;
};

describe("HSS designations", () => {
  it("reads a rectangular or square tube's outside size and nominal wall", () => {
    expect(parseHssDesignation("HSS8X8X1/2")).toMatchObject({ shape: "HSS_RECT", d: 8, bf: 8, tNominal: 0.5 });
    expect(parseHssDesignation("hss 10×6×.375")).toMatchObject({ shape: "HSS_RECT", d: 10, bf: 6, tNominal: 0.375 });
    expect(parseHssDesignation("HSS12X8X5/16")).toMatchObject({ d: 12, bf: 8, tNominal: 0.3125 });
    expect(parseHssDesignation("HSS6.625X0.280")).toMatchObject({ shape: "HSS_ROUND", d: 6.625 });
    expect(parseHssDesignation("HSS8 1/2 X 6 X 3/8")).toMatchObject({ d: 8.5, bf: 6, tNominal: 0.375 });
    expect(parseHssDesignation("HSS8/0X6X3/8")).toBeNull();
    expect(parseHssDesignation("W10X33")).toBeNull();
    expect(parseHssDesignation("HSS4X4X3")).toBeNull(); // a wall past half the width is no tube
  });
});

describe("pad footing assembly under an HSS8X8X1/2", () => {
  const r = run();

  it("takes the design wall as 0.93 × the nominal wall and says so", () => {
    expect(r.notes.join(" ")).toMatch(/HSS design wall 0\.465 in\. = 0\.93 × the 0\.500 in\. nominal wall/);
  });

  it("plate thickness: both cantilevers at 0.95 times the tube, no λn'", () => {
    // m = (16 − 0.95·8)/2 = 4.2; n = (12 − 0.95·8)/2 = 2.2; ℓ = 4.2 (λn' not used).
    // t = 4.2·√(2·168,000/(0.9·36,000·12·16)) = 4.2·√0.0540123 = 0.97610 in.
    const c = check(r, "plate_thickness");
    expect(c.demand).toBeCloseTo(0.9761, 3);
    expect(c.methods.map((x) => x.id)).toEqual(["dg1_thickness_hss"]);
    expect(c.words).toMatch(/λn' not used for a tube/);
    // The same plate under the W10X33 needs m = (16 − 0.95·9.73)/2 = 3.378, n = (12 − 0.8·7.96)/2 = 2.816; a W is not a tube.
  });

  it("weld: the tube's flat faces only, with the 0.465 in. wall as the thinner part", () => {
    // L = 2(8 + 8) − 24·0.465 = 20.84 in.; Table J2.4 for a 0.465 in. part: 3/16 in.
    expect(check(r, "weld_min_size").demand).toBe(0.1875);
    expect(check(r, "weld_min_size").methods.map((x) => x.id)).toEqual(["aisc_weld_min", "hss_wall"]);
    const label = r.checks.find((c) => c.key.startsWith("rod_column_clearance"))?.label;
    expect(label).toBe("Rods clear the column walls");
  });

  it("weld strength under shear runs on the 20.84 in. of flat faces", () => {
    // 4 kip of shear in the strength set. L = 2(8 + 8) − 24·0.465 = 20.84 in.
    // φRn = 0.75·0.60·70·0.707·0.25 in.·20.84 in. = 116.04 kip.
    const sheared = run(BASE.column, { reactions: [BASE.reactions[0], { ...BASE.reactions[1], vx: 4 }] });
    const c = check(sheared, "weld_strength:U");
    expect(c.capacity).toBeCloseTo(116.04, 1);
    expect(c.words).toMatch(/the tube's flat faces, corners left out/);
    expect(c.methods.map((x) => x.id)).toEqual(expect.arrayContaining(["hss_wall", "hss_weld_outline"]));
    expect(PAD_METHODS.hss_weld_outline.evidence).toBe("derivation");
  });

  it("soil cover over the footing less the 8 × 8 in. tube", () => {
    // (7056 − 64)·30·120/1728 = 14,566.7 lb; q = (120,000 + 11,025 + 14,566.7)/7056·144 = 2,971.3 psf.
    expect(check(r, "bearing:S").demand).toBeCloseTo(2971.3, 0);
  });

  it("adds no unconfirmed method of its own: it is UNVERIFIED only for the erection check a W pad also leaves open, and PASS once that is confirmed", () => {
    const used = r.checks.flatMap((c) => c.methods);
    expect([...new Set(used.filter((x) => x.evidence === "unconfirmed").map((x) => x.id))]).toEqual(["osha_erection"]);
    expect(used.map((x) => x.id)).toEqual(expect.arrayContaining(["dg1_thickness_hss", "hss_wall"]));
    expect(r.unsupported).toEqual([]);
    expect(r.status).toBe("UNVERIFIED");
    expect(confirmedRun().status).toBe("PASS");
  });

  it("gives the same result from shape HSS with the dimensions typed in", () => {
    const typed = run({ shape: "HSS", d: 8, bf: 8, t: 0.465, orientation_deg: 0 });
    expect(check(typed, "plate_thickness").demand).toBeCloseTo(check(r, "plate_thickness").demand, 6);
    expect(typed.status).toBe(r.status);
  });

  it("auto-designs a plate, rods and footing for the tube", () => {
    const auto = designPadAssembly(padFootingAssemblyInputSchema.parse({ ...BASE, mode: "auto", footing: { cover: 3 }, plate: { grout_thickness: 1.5 }, anchors: { diameter: 0.75, embedment: 12, hole_diameter: 1.3125, shear_transfer: "friction" } } as Input));
    expect(auto.status).toBe("UNVERIFIED");
    expect(auto.checks.filter((c) => c.status === "fail")).toEqual([]);
    // The rods clear the 8 in. tube along N.
    expect(auto.design?.anchors.spacingN ?? 0).toBeGreaterThan(8);
  });
});

describe("shapes outside the calc", () => {
  it("refuses a round HSS as UNSUPPORTED rather than designing it", () => {
    const r = run({ section: "HSS6.625X0.280", orientation_deg: 0 });
    expect(r.status).toBe("UNSUPPORTED");
    expect(r.unsupported.join(" ")).toMatch(/round HSS and pipe columns are outside this calc/);
  });

  it("refuses an HSS it cannot read and a shape it does not design", () => {
    expect(run({ section: "HSS8X8", shape: "W", orientation_deg: 0 }).unsupported.join(" ")).toMatch(/not a designation this calc reads/);
    expect(run({ shape: "C", d: 8, bf: 3, tf: 0.4, tw: 0.3, orientation_deg: 0 }).unsupported.join(" ")).toMatch(/only wide-flange \(W\) and rectangular or square HSS/);
  });

  it("asks for the tube's size and wall when shape HSS comes without them", () => {
    const r = run({ shape: "HSS", d: 8, bf: 8, orientation_deg: 0 });
    expect(r.status).toBe("INCOMPLETE INPUTS");
  });
});
