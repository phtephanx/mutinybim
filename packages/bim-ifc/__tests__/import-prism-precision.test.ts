/**
 * @jest-environment node
 *
 * A prism written as faces whose bottom or top corners sit a few thousandths of a millimetre off level (rounding in the
 * tool that wrote it) is level within the precision the file states for its model, so it comes in. That precision is
 * trusted only up to a hundredth of a millimetre, and only to tell which corners are on the bottom or the top: a file
 * that states none, or nonsense, keeps the strict check, and a top that is really tilted stays linked.
 */
import { landImport, planCommit, withUpgradePolicy, buildViewPickIndex, pickAt, type BimElement, type Command, type ModelState } from "@permitzip/bim-kernel";
import { MAX_LEVEL_TOLERANCE_MM, levelTolerance } from "../../bim-kernel/src/import/prism-evidence";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "precision", sourceId: "v1", label: "Other tool", disciplines: ["architecture"] };

type P = readonly [number, number];
const L_SHAPE: readonly P[] = [[0, 0], [600, 0], [600, 200], [200, 200], [200, 500], [0, 500]];
const HEIGHT = 2700;

type Units = "mm" | "m" | "ft";
const PER_MM: Record<Units, number> = { mm: 1, m: 1 / 1000, ft: 1 / 304.8 };

/**
 * A proxy of the L prism, as a faceted brep, in a file of `units` that states `precision` (as written, or "$"). Each
 * top corner is raised by `top(i)` mm and each bottom corner by `bottom(i)` mm, shared by every face that meets it.
 */
function file(units: Units, precision: string, top: (i: number) => number, bottom: (i: number) => number = () => 0, outline: readonly P[] = L_SHAPE): string {
  const t = IfcText.start(units === "ft" ? "ft" : "mm");
  t.storey("Level 1", 0);
  const k = PER_MM[units];
  const n = outline.length;
  const at = (i: number, up: boolean) => {
    const [x, y] = outline[i % n]!;
    return t.pt(x * k, y * k, (up ? HEIGHT + top(i % n) : bottom(i % n)) * k);
  };
  const corners = { low: outline.map((_, i) => at(i, false)), high: outline.map((_, i) => at(i, true)) };
  const face = (ids: readonly number[]) => t.add("IFCFACE", `(#${t.add("IFCFACEOUTERBOUND", `#${t.add("IFCPOLYLOOP", `(${ids.map((i) => `#${i}`).join(",")})`)},.T.`)})`);
  const faces = [
    face([...corners.low].reverse()),
    face(corners.high),
    ...outline.map((_, i) => face([corners.low[i]!, corners.low[(i + 1) % n]!, corners.high[(i + 1) % n]!, corners.high[i]!])),
  ];
  const solid = t.add("IFCFACETEDBREP", `#${t.add("IFCCLOSEDSHELL", `(${faces.map((f) => `#${f}`).join(",")})`)}`);
  t.product("Level 1", "IFCBUILDINGELEMENTPROXY", "Thing", [1000 * k, 2000 * k, 0], t.body([solid], "Body", "Brep"), "$", { tag: "T-1" });
  let text = t.text().replace("$,'Model',3,1.E-05,", `$,'Model',3,${precision},`);
  if (units === "m") text = text.replace("*,.LENGTHUNIT.,.MILLI.,.METRE.", "*,.LENGTHUNIT.,$,.METRE.");
  return text;
}

/** A few thousandths of a millimetre up or down, different at each corner, as a writer's rounding leaves them. */
const noise = (size: number) => (i: number) => [1, -0.6, 0.3, -1, 0.8, -0.2][i]! * size;

function outcome(text: string): { part: Extract<BimElement, { kind: "part" }> | null; type: Extract<BimElement, { kind: "part_type" }> | null; linked: unknown } {
  const plan = importIfc(text, opts);
  const part = plan.records.find((r): r is Extract<BimElement, { kind: "part" }> => r.kind === "part") ?? null;
  const type = plan.records.find((r): r is Extract<BimElement, { kind: "part_type" }> => r.kind === "part_type") ?? null;
  const linked = plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked ?? [];
  return { part, type, linked: linked.length ? linked : undefined };
}

const extrusionOf = (type: ReturnType<typeof outcome>["type"]) => {
  const [solid] = type?.definition.geometry ?? [];
  if (solid?.kind !== "extrusion") throw new Error("expected an extrusion");
  return solid;
};

describe("the precision a file states for its model, read in mm", () => {
  const read = (text: string) => readIfcSource(text, opts).products.find((p) => p.tag === "T-1")?.geometry.boxEvidence;
  const precisionOf = (units: Units, precision: string) => {
    const evidence = read(file(units, precision, () => 0));
    return typeof evidence === "object" ? evidence.precisionMm : "not faces";
  };

  it.each([
    ["mm", "0.01", 0.01],
    ["m", "1.E-05", 0.01],
    ["ft", "1.E-05", 0.003048],
    ["m", "1.", 1000],
  ] as const)("in a file in %s stating %s", (units, precision, mm) => {
    expect(precisionOf(units, precision)).toBeCloseTo(mm, 9);
  });

  it.each(["$", "0.", "-1.E-05"])("is left out when the file states %s", (precision) => {
    expect(precisionOf("m", precision)).toBeUndefined();
  });

  it("uses only the body's own model context, regardless of other contexts in the file", () => {
    const another = (own: string, other: string) => file("mm", own, noise(0.001))
      .replace(/#\d+=IFCGEOMETRICREPRESENTATIONCONTEXT\(.*?;/, (row) =>
        row + "\n" + row.replace(/^#\d+/, "#9999").replace(",3," + own + ",", ",3," + other + ","));
    expect(outcome(another("$", "0.01")).part).toBeNull();
    expect(outcome(another("0.01", "0.000001")).part).not.toBeNull();
  });

  it("inherits the parent model precision for a Body subcontext", () => {
    const text = file("mm", "0.01", noise(0.001)).replace(
      /#\d+=IFCSHAPEREPRESENTATION\((#\d+),/,
      (row, context: string) => `#9999=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${context},$,.MODEL_VIEW.,$);\n` +
        row.replace("(" + context, "(#9999"),
    );
    expect(text).toContain("IFCSHAPEREPRESENTATION(#9999,");
    expect(outcome(text).part).not.toBeNull();
  });

  it.each(["'Model',2", "'Plan',3"])("does not borrow a tolerance from %s", (context) => {
    const text = file("mm", "0.01", noise(0.001)).replace("'Model',3", context);
    expect(outcome(text).part).toBeNull();
  });
});

describe("the kernel's level tolerance from it", () => {
  it.each([
    [undefined, 1e-6],
    [Number.NaN, 1e-6],
    [0, 1e-6],
    [-0.01, 1e-6],
    [1e-9, 1e-6],
    [0.003048, 0.003048],
    [1000, MAX_LEVEL_TOLERANCE_MM],
    [Number.POSITIVE_INFINITY, 1e-6],
  ])("from %s mm is %s mm", (precision, tol) => {
    expect(levelTolerance(precision, 2700)).toBe(tol);
  });

  it("caps the tolerance at each end at 1/200 of a 1 mm height", () => {
    expect(levelTolerance(1000, 1)).toBe(0.005);
  });
});

describe("importing a prism whose levels are off by a thousandth of a millimetre or two", () => {
  it.each([
    ["mm", "0.01"],
    ["m", "1.E-05"],
    ["ft", "1.E-05"],
  ] as const)("comes in from a file in %s stating %s", (units, precision) => {
    const { part, type, linked } = outcome(file(units, precision, noise(0.001), noise(-0.0005)));
    expect(linked).toBeUndefined();
    const solid = extrusionOf(type);
    expect(solid.profile).toHaveLength(6);
    // The stored bottom and height stay within the file's precision of the corners.
    const mm = (d: unknown) => (typeof d === "number" ? d : NaN);
    expect(Math.abs(mm(solid.height) - HEIGHT)).toBeLessThan(0.002);
    expect(Math.abs((part?.offsetMm ?? NaN) + mm(solid.z))).toBeLessThan(0.001);
  });

  it("from a file stating a precision of a metre, still only a hundredth of a millimetre is trusted", () => {
    expect(outcome(file("m", "1.", noise(0.001))).linked).toBeUndefined();
    expect(outcome(file("m", "1.", noise(0.02))).linked).toEqual([{ reason: "its shape is a mesh, and a generic model here can only be a box, upright prism or cylinder", count: 1 }]);
  });

  it.each(["$", "0.", "-1.E-05"])("stays linked when the file states %s (the strict check)", (precision) => {
    expect(outcome(file("m", precision, noise(0.001))).linked).toEqual([{ reason: "its shape is a mesh, and a generic model here can only be a box, upright prism or cylinder", count: 1 }]);
    // Exactly level, it comes in whatever the file states.
    expect(outcome(file("m", precision, () => 0)).linked).toBeUndefined();
  });

  it("stays linked when its top is really tilted by a little, a twentieth of a millimetre across", () => {
    const tilt = (i: number) => (L_SHAPE[i]![0] / 600) * 0.05;
    for (const precision of ["1.E-05", "1."]) {
      expect(outcome(file("m", precision, tilt)).linked).toEqual([{ reason: "its shape is a mesh, and a generic model here can only be a box, upright prism or cylinder", count: 1 }]);
    }
  });
});

describe("a near-rectangle that comes in as a four-corner outline is an ordinary part", () => {
  const RECT: readonly P[] = [[0, 0], [2000, 0], [2000, 300], [0, 300]];
  let seq = 0;
  const apply = (m: ModelState, command: Command): ModelState => {
    seq += 1;
    const done = withUpgradePolicy(() => true, () => planCommit(m, [], { idempotencyKey: `precision-${seq}`, baseRevision: m.revision, actor: { id: "u", name: "U", kind: "human" }, command }, () => "2026-12-17T00:00:00.000Z"));
    if (!done.ok) throw new Error(`${command.type} refused: ${done.error.message}`);
    return done.model;
  };
  const partOf = (m: ModelState, id?: string) => Object.values(m.elements).find((e): e is Extract<BimElement, { kind: "part" }> => e.kind === "part" && (!id || e.id === id))!;
  const solidOf = (m: ModelState, part: Extract<BimElement, { kind: "part" }>) => {
    const type = m.elements[part.typeId];
    if (type?.kind !== "part_type") throw new Error("no type");
    return type.definition.geometry;
  };

  // The same rectangle with its top a thousandth of a millimetre off level (comes in as an outline) and exactly level (a box).
  it.each([["off level", noise(0.001), "extrusion"], ["exactly level", () => 0, "box"]] as const)("%s: picked, moved, turned, copied, and exported back as the same shape", (_, top, kind) => {
    const text = file("mm", "0.01", top, () => 0, RECT);
    const plan = importIfc(text, opts);
    let m = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const part = partOf(m);
    expect(solidOf(m, part).map((g) => g.kind)).toEqual([kind]);
    m = apply(m, { type: "create_view", viewId: "v-plan", name: "Level 1", viewType: "floor_plan", crop: { min: { x: -2000, y: -2000 }, max: { x: 8000, y: 8000 } }, props: { level: "Level 1", scale: 50 } });
    const view = m.elements["v-plan"];
    if (view?.kind !== "view") throw new Error("no view");
    // Picked in plan where it stands.
    expect(pickAt(buildViewPickIndex(m, view), { x: 2000, y: 2150 }, 20)).toContain(part.id);
    // Moved, turned and copied like any part, keeping its shape.
    m = apply(m, { type: "move_elements", ids: [part.id], delta: { x: 500, y: 250 } });
    expect(partOf(m, part.id).position).toEqual({ x: part.position.x + 500, y: part.position.y + 250 });
    m = apply(m, { type: "rotate_elements", ids: [part.id], angleDeg: 90 });
    expect(partOf(m, part.id).rotationDeg).toBeCloseTo((part.rotationDeg + 90) % 360, 9);
    m = apply(m, { type: "copy_elements", ids: [part.id], newIds: ["copy-1"], delta: { x: 0, y: 3000 } });
    expect(partOf(m, "copy-1").typeId).toBe(part.typeId);
    // Written back and read again: the same class, the same shape at the same place.
    const out = withUpgradePolicy(() => true, () => exportIfc({ model: m, project: { id: "p", name: "p" }, timeStamp: "2026-12-17T00:00:00" }));
    const again = importIfc(out.text, opts);
    const back = again.records.filter((r): r is Extract<BimElement, { kind: "part" }> => r.kind === "part");
    expect(back).toHaveLength(2);
    expect(readIfcSource(out.text, opts).products.filter((p) => p.entity === "IfcBuildingElementProxy")).toHaveLength(2);
    const before = readIfcSource(text, opts).products[0]!.geometry.bounds!;
    const moved = readIfcSource(out.text, opts).products.map((p) => p.geometry.bounds!).sort((a, b) => a.min.y - b.min.y)[0]!;
    // Turned a quarter about its own point and moved: still 2000 by 300 by 500.
    const size = (b: typeof before) => [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].map((v) => Math.round(v * 1000) / 1000);
    expect(size(moved)).toEqual([300, 2000, size(before)[2]]);
    const kinds = again.records.filter((r): r is Extract<BimElement, { kind: "part_type" }> => r.kind === "part_type").map((t) => t.definition.geometry.map((g) => g.kind));
    // Our own file writes it exactly level, so the outline comes back as a box: the same shape, now a box.
    expect(kinds).toEqual([["box"]]);
  });
});
