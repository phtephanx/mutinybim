/**
 * @jest-environment node
 *
 * The compact beam key and the reference top-of-steel system: what prints, where, and what it never prints.
 */
import type { Beam, BimElement, ModelState, PlanGraphic, PlanGraphicsContext, Primitive } from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, PackSet, withPackSet } from "@permitzip/bim-pack";
import { STRUCTURAL_ANNOTATION_VIEW_GRAPHICS, tosMarkerPrimitives } from "../src/annotation-view-graphics";
import { relativeOffsetText, structuralAnnotationViewSchema, tosOffsetFor, tosReferenceFor, referenceElevationText, type TosReference } from "../src/annotation-model";
import { STEEL_BEAM_PLAN_GRAPHICS } from "../src/graphics";
import { FT, ROOF, twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const inPack = <R>(fn: () => R): R => withPackSet(SET, fn);
const KIP = 4448.2216152605;
const IN = 25.4;

const withValues = (m: ModelState, id: string, values: Record<string, unknown>): ModelState => {
  const e = m.elements[id] as BimElement;
  return { ...m, elements: { ...m.elements, [id]: { ...e, values: { ...("values" in e ? e.values : {}), ...values } } as BimElement } };
};
const patchBeam = (m: ModelState, id: string, patch: Record<string, unknown>): ModelState => ({ ...m, elements: { ...m.elements, [id]: { ...(m.elements[id] as object), ...patch } as unknown as BimElement } });

type Tag = Extract<PlanGraphic, { form: "tag_place" }>;
function draw(m: ModelState, id: string, hints?: unknown): readonly PlanGraphic[] {
  const el = m.elements[id] as BimElement;
  const ctx = { elements: m.elements, scale: 50, detail: "medium", unitSystem: "imperial", ...(hints ? { viewHints: { structuralAnnotation: hints } } : {}) } as unknown as PlanGraphicsContext;
  return inPack(() => STEEL_BEAM_PLAN_GRAPHICS.planGraphics(el, ctx) ?? []);
}
const tags = (g: readonly PlanGraphic[]): Tag[] => g.filter((x): x is Tag => x.form === "tag_place" && x.text !== undefined);
const texts = (g: readonly PlanGraphic[]): string[] => tags(g).map((t) => t.text!);

describe("compact beam key", () => {
  const m0 = twoBayFrame() as ModelState;

  it("an older beam in an older view keeps the legacy label: nothing changes without an opt-in", () => {
    expect(texts(draw(m0, "B1"))).toEqual(["W16×26"]);
    expect(texts(draw(withValues(m0, "B1", { "struct.camber": 0.75 * IN, "struct.camber_unit": "mm" }), "B1"))).toEqual(['W16×26 [C=0.75"]']);
  });

  it("the view asks for it: the key prints the stored section and nothing else when nothing else is known", () => {
    expect(texts(draw(m0, "B1", { notation: "compact" }))).toEqual(["W16X26"]);
  });

  it("section, studs and camber share one line; a zero camber and a missing stud count leave no trace", () => {
    const full = withValues(m0, "B1", { "struct.stud_count": 24, "struct.camber": 0.75 * IN, "struct.camber_unit": "mm" });
    expect(texts(draw(full, "B1", { notation: "compact" }))).toEqual(['W16X26 24 ST C=3/4"']);
    const zero = withValues(m0, "B1", { "struct.camber": 0 });
    expect(texts(draw(zero, "B1", { notation: "compact" }))).toEqual(["W16X26"]);
    const noStuds = withValues(m0, "B1", { "struct.stud_count": 0, "struct.camber": 0.75 * IN, "struct.camber_unit": "mm" });
    expect(texts(draw(noStuds, "B1", { notation: "compact" }))).toEqual(['W16X26 C=3/4"']);
    // The zero stays known in the model.
    expect(((zero.elements["B1"] as Beam).values as Record<string, unknown>)["struct.camber"]).toBe(0);
  });

  it("a beam carrying its own annotation values uses the compact key even in a view that says nothing", () => {
    const noted = withValues(m0, "B1", { "struct.stud_count": 24 });
    expect(texts(draw(noted, "B1"))).toEqual(["W16X26 24 ST"]);
    expect(texts(draw(noted, "B1", { notation: "legacy" }))).toEqual(["W16×26"]);
  });

  it("reactions sit at their own ends, kips only; the start value is always at the start end", () => {
    const m = withValues(m0, "B1", { "struct.reaction_start": 15 * KIP, "struct.reaction_end": 12.5 * KIP });
    const g = tags(draw(m, "B1", { notation: "compact" }));
    const start = g.find((t) => t.text === "15")!;
    const end = g.find((t) => t.text === "12.5")!;
    const b = m.elements["B1"] as Beam;
    expect(Math.abs(start.at.x - b.start.x)).toBeLessThan(Math.abs(start.at.x - b.end.x));
    expect(Math.abs(end.at.x - b.end.x)).toBeLessThan(Math.abs(end.at.x - b.start.x));
    // Reverse the beam: the same stored values stay with their physical ends.
    const flipped = patchBeam(m, "B1", { start: b.end, end: b.start });
    const gf = tags(draw(flipped, "B1", { notation: "compact" }));
    const fStart = gf.find((t) => t.text === "15")!;
    expect(Math.abs(fStart.at.x - b.end.x)).toBeLessThan(Math.abs(fStart.at.x - b.start.x));
  });

  it("an unknown reaction prints nothing, a stored zero prints 0", () => {
    const one = withValues(m0, "B1", { "struct.reaction_start": 15 * KIP });
    expect(texts(draw(one, "B1", { notation: "compact" })).sort()).toEqual(["15", "W16X26"]);
    const zero = withValues(m0, "B1", { "struct.reaction_end": 0 });
    expect(texts(draw(zero, "B1", { notation: "compact" })).sort()).toEqual(["0", "W16X26"]);
  });

  it("a typed grade note prints in brackets below the beam; an empty one prints nothing", () => {
    const m = withValues(m0, "B1", { "struct.grade_note": "65 KSI" });
    const g = tags(draw(m, "B1", { notation: "compact" }));
    expect(g.map((t) => t.text).sort()).toEqual(["W16X26", "[65 KSI]"]);
    const above = g.find((t) => t.text === "W16X26")!;
    const below = g.find((t) => t.text === "[65 KSI]")!;
    expect(below.at.y).not.toBe(above.at.y);
    expect(texts(draw(withValues(m0, "B1", { "struct.grade_note": "  " }), "B1", { notation: "compact" }))).toEqual(["W16X26"]);
  });

  it("the relative offset prints below the beam, only when it is not zero", () => {
    const refs: TosReference[] = [{ id: "r1", at: { x: 0, y: 0 }, levelId: ROOF }];
    const hints = { notation: "compact", references: refs };
    expect(texts(draw(m0, "B1", hints))).toEqual(["W16X26"]);
    const low = patchBeam(m0, "B1", { placement: { ...((m0.elements["B1"] as Beam).placement as object), startOffsetMm: -6 * IN, endOffsetMm: -6 * IN } });
    expect(texts(draw(low, "B1", hints)).sort()).toEqual(['[-6"]', "W16X26"].sort());
    const withNote = withValues(low, "B1", { "struct.grade_note": "65 KSI" });
    expect(texts(draw(withNote, "B1", hints))).toContain('[-6"] [65 KSI]');
  });
});

describe("reference top of steel", () => {
  const m0 = twoBayFrame() as ModelState;
  const beamAt = (offIn: number): Beam => patchBeam(m0, "B1", { placement: { ...((m0.elements["B1"] as Beam).placement as object), startOffsetMm: offIn * IN, endOffsetMm: offIn * IN } }).elements["B1"] as Beam;
  const roofRef: TosReference = { id: "r1", at: { x: 0, y: 0 }, levelId: ROOF };

  it("offsets come from the beam's actual top of steel and the reference, and follow either one", () => {
    const off = (b: Beam, ref: TosReference) => relativeOffsetText(tosOffsetFor(m0.elements, [ref], b), "imperial");
    expect(off(beamAt(0), roofRef)).toBeNull();
    expect(off(beamAt(-6), roofRef)).toBe('-6"');
    expect(off(beamAt(3), roofRef)).toBe('+3"');
    expect(off(beamAt(-1.5), roofRef)).toBe('-1 1/2"');
    expect(off(beamAt(-15), roofRef)).toBe(`-1'-3"`);
    // Move the reference up 6": a beam at the old reference is now 6" below it.
    expect(off(beamAt(0), { ...roofRef, offsetMm: 6 * IN })).toBe('-6"');
    // A stated elevation does the same.
    expect(off(beamAt(-6), { id: "r2", at: { x: 0, y: 0 }, elevationMm: 15 * FT - 6 * IN })).toBeNull();
  });

  it("follows the level: moving the level moves the reference, a deleted level leaves it unresolved, not zero", () => {
    const raised = { ...m0, elements: { ...m0.elements, [ROOF]: { ...(m0.elements[ROOF] as object), elevationMm: 16 * FT } as unknown as BimElement } };
    const beam = m0.elements["B1"] as Beam;
    // The beam rides its level too, so its offset to a reference on that level stays zero.
    expect(relativeOffsetText(tosOffsetFor(raised.elements, [roofRef], beam), "imperial")).toBeNull();
    const gone = { ...m0.elements } as Record<string, BimElement>;
    delete gone[ROOF];
    expect(referenceElevationText({ elements: gone }, roofRef, "imperial")).toBeNull();
    expect(tosOffsetFor(gone, [roofRef], beam)).toEqual({ kind: "unknown", why: "reference_unresolved" });
    expect(referenceElevationText(m0, roofRef, "imperial")).toBe(`15'-0"`);
  });

  it("a sloped beam has no single offset, and a beam without a line placement has none either", () => {
    const sloped = patchBeam(m0, "B1", { placement: { ...((m0.elements["B1"] as Beam).placement as object), startOffsetMm: 0, endOffsetMm: -3 * IN } }).elements["B1"] as Beam;
    expect(tosOffsetFor(m0.elements, [roofRef], sloped)).toEqual({ kind: "unknown", why: "beam_elevation_unknown" });
    const loose = { ...(m0.elements["B1"] as Beam), placement: undefined } as Beam;
    expect(tosOffsetFor(m0.elements, [roofRef], loose).kind).toBe("unknown");
  });

  it("which reference applies is never guessed", () => {
    const beam = m0.elements["B1"] as Beam; // x 0..30 ft, y 0
    const west = { id: "west", at: { x: 0, y: 0 }, levelId: ROOF, region: { minX: -1, minY: -1, maxX: 15 * FT, maxY: 5 * FT } } as TosReference;
    const east = { id: "east", at: { x: 0, y: 0 }, levelId: ROOF, offsetMm: -6 * IN, region: { minX: 15 * FT, minY: -1, maxX: 31 * FT, maxY: 5 * FT } } as TosReference;
    expect(tosReferenceFor([], beam).kind).toBe("none");
    // The beam crosses from one region into the other: ambiguous.
    const middle = { ...west, id: "middle", region: { minX: 12 * FT, maxX: 18 * FT, minY: -1, maxY: 5 * FT } };
    expect(tosReferenceFor([roofRef, middle], beam).kind).toBe("ambiguous");
    expect(tosReferenceFor([west, east], beam).kind).toBe("ambiguous");
    expect(tosOffsetFor(m0.elements, [west, east], beam)).toEqual({ kind: "unknown", why: "ambiguous_reference" });
    // Naming one is the engineer's decision.
    const named = withValues(m0, "B1", { "struct.tos_reference": "east" }).elements["B1"] as Beam;
    expect(relativeOffsetText(tosOffsetFor(m0.elements, [west, east], named), "imperial")).toBe('+6"');
    expect(tosOffsetFor(m0.elements, [west, east], withValues(m0, "B1", { "struct.tos_reference": "nope" }).elements["B1"] as Beam).kind).toBe("unknown");
    // Wholly inside one region: that region's reference.
    const shortBeam = patchBeam(m0, "B1", { end: { x: 10 * FT, y: 0 } }).elements["B1"] as Beam;
    expect(tosReferenceFor([west, east], shortBeam)).toMatchObject({ kind: "ok", how: "region" });
    // Two plan-wide references: ambiguous.
    expect(tosReferenceFor([roofRef, { ...roofRef, id: "r2" }], beam).kind).toBe("ambiguous");
    expect(tosReferenceFor([roofRef], beam)).toMatchObject({ kind: "ok", how: "plan" });
  });

  it("the stored record is strict: one datum, unique ids", () => {
    const ok = { references: [{ id: "a", at: { x: 0, y: 0 }, levelId: "L" }] };
    expect(structuralAnnotationViewSchema.safeParse(ok).success).toBe(true);
    expect(structuralAnnotationViewSchema.safeParse({ references: [{ id: "a", at: { x: 0, y: 0 }, levelId: "L", elevationMm: 1 }] }).success).toBe(false);
    expect(structuralAnnotationViewSchema.safeParse({ references: [{ id: "a", at: { x: 0, y: 0 } }] }).success).toBe(false);
    expect(structuralAnnotationViewSchema.safeParse({ references: [ok.references[0], ok.references[0]] }).success).toBe(false);
    expect(structuralAnnotationViewSchema.safeParse({ notation: "fancy" }).success).toBe(false);
  });

  it("the marker prints TOS EL over the elevation, and ? when the level is gone", () => {
    const words = (p: Primitive[]) => p.filter((x): x is Extract<Primitive, { kind: "text" }> => x.kind === "text").map((x) => x.text);
    expect(words(tosMarkerPrimitives({ x: 0, y: 0 }, `115'-0"`))).toEqual(["TOS EL", `115'-0"`]);
    expect(words(tosMarkerPrimitives({ x: 0, y: 0 }, null))).toEqual(["TOS EL", "?"]);
    expect(tosMarkerPrimitives({ x: 0, y: 0 }, "x").filter((x) => x.kind === "fill")).toHaveLength(2);
    const prims: Primitive[] = [];
    STRUCTURAL_ANNOTATION_VIEW_GRAPHICS.draw({ model: m0, toPaper: (p: { x: number; y: number }) => ({ x: p.x / 50, y: p.y / 50 }), prims } as never, { references: [roofRef] });
    expect(words(prims)).toEqual(["TOS EL", `15'-0"`]);
    prims.length = 0;
    STRUCTURAL_ANNOTATION_VIEW_GRAPHICS.draw({ model: m0, toPaper: (p: { x: number; y: number }) => p, prims } as never, undefined);
    expect(prims).toHaveLength(0);
  });
});
