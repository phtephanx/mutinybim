/**
 * @jest-environment node
 *
 * The spread footing sheet never prints an unqualified design pass on inputs
 * nobody established (Phase 0, R1/R4/R5), and the anchor schedule's clean
 * state says "Geometry OK", never a structural "OK" (R6). The status changes
 * the words on the sheet only: every number is still the calc's.
 *
 * On the two-bay frame, F2A (5 ft square) carries C2A (W8, 8 in.). Its dead
 * load comes from the gravity load path, which leaves out the deck and
 * superimposed dead, so a fully stated F2A is PRELIMINARY at best.
 */
import { PackSet, installedFirstPartyPacks, withPackSet } from "@permitzip/bim-pack";
import { renderCalcBlock, type BimElement, type Component, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import { asElementId } from "@permitzip/bim-kernel/types";
import {
  ANCHOR_KEYS,
  ANCHOR_ROD_SCHEDULE,
  GEOMETRY_OK,
  LOAD_PATH_DEAD_LOAD_COMPLETE,
  SPREAD_FOOTING_SHEET_ID,
  encodeRods,
  spreadFooting,
  spreadFootingInputSchema,
  spreadFootingSheetSpec,
  structuralLoadPath,
} from "../src";
import { FT, twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const IN = 25.4;
const OPTIONS = { allowable_bearing_psf: 2000, bars_x_size: "#5", bars_x_count: 6 } as const;
const F2A = "F2A" as ElementId;

/** F2A with its thickness stated on the instance (20 in.). */
function stated(model: ModelState = twoBayFrame()): ModelState {
  const pad = model.elements[F2A];
  if (pad?.kind !== "component") throw new Error("Missing F2A");
  return { ...model, elements: { ...model.elements, [F2A]: { ...pad, values: { ...pad.values, "struct.footing_thickness_mm": 20 * IN } } } };
}

/** A modeled base plate under C2A on F2A (centred at line 2, x = 0), 14 x 12 in., four rods. */
function plate(over: { id?: string; widthIn?: number; depthIn?: number; rotationDeg?: number; at?: { x: number; y: number }; values?: Record<string, unknown> } = {}): Component {
  const at = over.at ?? { x: 0, y: 25 * FT };
  const rotationDeg = over.rotationDeg ?? 0;
  return {
    id: asElementId(over.id ?? "BP-C2A"), version: 1, authoredRev: {},
    kind: "component", category: "anchorage", classId: "struct.anchor_assembly", typeName: "Base plate",
    position: at, rotationDeg,
    size: { x: (over.widthIn ?? 14) * IN, y: (over.depthIn ?? 12) * IN },
    placement: { kind: "point", levelId: asElementId("level-ground"), position: at, offsetMm: 0, rotationDeg },
    values: {
      mark: "BP1", [ANCHOR_KEYS.plateThickness]: 25, [ANCHOR_KEYS.holeDiameter]: 22, [ANCHOR_KEYS.rodDiameter]: 19.05,
      [ANCHOR_KEYS.rodLength]: 450, [ANCHOR_KEYS.rodEmbedment]: 300, [ANCHOR_KEYS.rodCount]: 4,
      [ANCHOR_KEYS.rods]: encodeRods([{ x: -125, y: -100 }, { x: 125, y: -100 }, { x: -125, y: 100 }, { x: 125, y: 100 }]),
      [ANCHOR_KEYS.column]: "C2A",
      ...over.values,
    },
  } as Component;
}
const withElements = (model: ModelState, ...els: BimElement[]): ModelState => ({ ...model, elements: { ...model.elements, ...Object.fromEntries(els.map((e) => [e.id, e])) } });
const render = (model: ModelState, options: Record<string, string | number> = OPTIONS) => withPackSet(SET, () => renderCalcBlock(model, { template: SPREAD_FOOTING_SHEET_ID, options }, F2A));
const statusOf = (text: string, check: string) => new RegExp(`^${check.replace(/[()]/g, "\\$&")} \\|[^\\n]*\\| ([A-Z]+) \\| [\\d.]`, "m").exec(text)?.[1];

describe("spread footing sheet design status", () => {
  it("never prints OK while the load path's dead load is incomplete (R1)", () => {
    expect(LOAD_PATH_DEAD_LOAD_COMPLETE).toBe(false);
    const r = render(stated(), { ...OPTIONS, base_plate_x_in: 12, base_plate_y_in: 12 });
    expect(r.unresolved).toEqual([]);
    expect(r.text).toContain("Section: Design status: PRELIMINARY");
    expect(r.text).toContain("PRELIMINARY | Dead load from the gravity load path is incomplete");
    expect(r.text).toContain("NOT STRUCTURALLY CHECKED | Base plate bearing, bending and thickness; anchor rods; pedestals");
    expect(r.text).not.toContain("INCOMPLETE INPUTS");
    expect(r.text).not.toMatch(/ \| OK \| /);
    expect(statusOf(r.text, "Two-way (punching) shear")).toBe("PRELIM");
    expect(r.text).toMatch(/Result: Largest D\/C \(PRELIMINARY: [^)]*not a verified design\)/);
    expect(r.text).not.toContain("all checks pass");
  });

  it("keeps a failing check NG on preliminary loads: more dead load only makes it worse", () => {
    // 6 #5 on a 5 ft x 20 in. pad is below the 8.6.1.1 minimum.
    const r = render(stated(), { ...OPTIONS, base_plate_x_in: 12, base_plate_y_in: 12 });
    expect(statusOf(r.text, "Bottom steel, x direction")).toBe("NG");
    expect(r.text).toMatch(/Result: Largest D\/C \(PRELIMINARY: a check FAILS, not a verified design\)/);
  });

  it("does not change a number the calc gives (status is words only)", () => {
    withPackSet(SET, () => {
      const model = stated();
      const spec = spreadFootingSheetSpec(model, { subjectId: F2A, options: { ...OPTIONS, base_plate_x_in: 12, base_plate_y_in: 12 } });
      if ("refused" in spec) throw new Error(spec.refused);
      const load = structuralLoadPath(model).footings.find((f) => f.id === F2A);
      if (!load) throw new Error("F2A carries no load");
      const N = 4448.2216152605;
      const direct = spreadFooting(spreadFootingInputSchema.parse({
        width_x_ft: 5, width_y_ft: 5, thickness_in: 20, column_x_in: 8, column_y_in: 8, column_type: "steel_base_plate", base_plate_x_in: 12, base_plate_y_in: 12,
        dead_kip: Math.round(((load.load.dead + load.load.equipment) / N) * 100) / 100, live_kip: Math.round((load.load.live / N) * 100) / 100,
        allowable_bearing_psf: 2000, bars_x: { size: "#5", count: 6 },
      }));
      const checks = spec.sections?.find((s) => s.title === "ACI 318-19 checks");
      expect(checks?.rows.map((row) => row[2])).toEqual(direct.checks.map((c) => (Math.round(c.utilisation * 100) / 100).toFixed(2)));
    });
  });

  it("marks every check INCOMPLETE on the 18 in. modeling default thickness (R5)", () => {
    const r = render(twoBayFrame(), { ...OPTIONS, base_plate_x_in: 12, base_plate_y_in: 12 });
    expect(r.text).toContain("Footing thickness | 18 | in | assumed default");
    expect(r.text).toContain("Section: Design status: INCOMPLETE INPUTS");
    expect(r.text).toContain("INCOMPLETE INPUTS | Footing thickness is not established: 18 in. is the modeling default.");
    for (const check of ["Soil bearing (service)", "Two-way (punching) shear", "Bar spacing, x direction", "Depth above the bottom bars"]) expect(statusOf(r.text, check)).toBe("INCOMPLETE");
    expect(r.text).not.toMatch(/ \| (OK|PRELIM|NG) \| /);
    // A thickness on the footing's type counts as stated.
    const pad = twoBayFrame().elements[F2A] as Component;
    const type = { id: asElementId("type-pad-20"), version: 1, authoredRev: {}, kind: "element_type", name: "Pad 20 in.", forKinds: ["component"], values: { "struct.footing_thickness_mm": 20 * IN } } as unknown as BimElement;
    const typed = withElements(twoBayFrame(), type, { ...pad, typeId: type.id } as Component);
    expect(render(typed, { ...OPTIONS, base_plate_x_in: 12, base_plate_y_in: 12 }).text).toContain("Section: Design status: PRELIMINARY");
  });

  it("does not stand in a plate without saying so: plate-dependent checks read INCOMPLETE (R4)", () => {
    const r = render(stated());
    expect(r.text).toContain("NOT ESTABLISHED: column + 4 in. stand-in");
    expect(r.text).not.toContain("(assumed: column + 4 in.)");
    expect(r.text).toContain("INCOMPLETE INPUTS | No base plate is established for C2A");
    for (const check of ["Two-way (punching) shear", "One-way shear, x direction", "Flexure, y direction", "Bottom steel, x direction", "Bar development, x direction", "Column bearing on the footing"]) {
      expect(statusOf(r.text, check)).toBe("INCOMPLETE");
    }
    // Checks the plate does not move keep their (preliminary) state.
    expect(statusOf(r.text, "Soil bearing (service)")).toBe("PRELIM");
    expect(statusOf(r.text, "Bar spacing, x direction")).toBe("PRELIM");
    expect(statusOf(r.text, "Depth above the bottom bars")).toBe("PRELIM");
  });

  it("reads the plate from the one modeled anchor assembly that names the column", () => {
    const r = render(withElements(stated(), plate()));
    expect(r.unresolved).toEqual([]);
    expect(r.text).toContain("steel on a 14 x 12 in. base plate (BP1 (model))");
    expect(r.text).toContain("Section: Design status: PRELIMINARY");
    expect(r.text).not.toContain("No base plate is established");
    expect(r.dependsOn).toContain("BP-C2A");
    // A quarter turn on a square-set footing swaps the plate's x and y.
    expect(render(withElements(stated(), plate({ rotationDeg: 90 }))).text).toContain("steel on a 12 x 14 in. base plate (BP1 (model))");
    // Options that agree with the model are fine; ones that disagree are refused, never picked.
    expect(render(withElements(stated(), plate()), { ...OPTIONS, base_plate_x_in: 14, base_plate_y_in: 12 }).text).toContain("(BP1 (model))");
    const clash = render(withElements(stated(), plate()), { ...OPTIONS, base_plate_x_in: 16, base_plate_y_in: 16 });
    expect(clash.unresolved).toContain(SPREAD_FOOTING_SHEET_ID);
    expect(clash.text).toMatch(/disagrees with the modeled BP1/);
  });

  it("refuses a linked plate it cannot use instead of guessing one", () => {
    const cases: [ModelState, RegExp][] = [
      [withElements(stated(), plate(), plate({ id: "BP-C2A-2" })), /More than one base plate names C2A/],
      [withElements(stated(), plate({ at: { x: 50, y: 25 * FT } })), /off centre/],
      [withElements(stated(), plate({ rotationDeg: 30 })), /turned to F2A/],
      [withElements(stated(), plate({ values: { [ANCHOR_KEYS.support]: "F1A" } })), /names F1A as its support, not F2A/],
      [withElements(stated(), plate({ values: { [ANCHOR_KEYS.rodEmbedment]: 900 } })), /Correct the geometry errors on base plate BP1/],
    ];
    for (const [model, message] of cases) {
      const r = render(model);
      expect(r.unresolved).toContain(SPREAD_FOOTING_SHEET_ID);
      expect(r.text).toMatch(message);
    }
    // A plate bearing on this footing by name is accepted.
    expect(render(withElements(stated(), plate({ values: { [ANCHOR_KEYS.support]: "F2A" } }))).unresolved).toEqual([]);
  });

  it("names the unchecked base plate, rods and pedestals in the references", () => {
    expect(render(stated()).text).toMatch(/Reference: Not checked, .*base plate bending and thickness, anchor rods, pedestals\. A licensed engineer must review this check\./);
  });
});

describe("anchor assembly geometry status (R6)", () => {
  it("is labelled as geometry only", () => {
    expect(GEOMETRY_OK).toBe("Geometry OK");
    const headings = JSON.stringify(ANCHOR_ROD_SCHEDULE);
    expect(headings).toContain('"GEOMETRY CHECK"');
    expect(headings).not.toContain('"CHECK"');
  });
});
