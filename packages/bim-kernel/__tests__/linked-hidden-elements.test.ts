/**
 * @jest-environment node
 *
 * A view hides linked elements one by one, by IFC GlobalId
 * (`ReferenceDisplay.hiddenElements`): an old rooftop unit proxy goes, the
 * trees and gutters modelled as proxies stay. The schema is strict and
 * bounded; `set_view_properties` and `create_3d_view` store it only when the
 * peers read `views:linked_hidden_elements`; the printed 3D context leaves the
 * hidden element out and keeps its neighbour of the same category.
 */
import {
  DEFAULT_SETTINGS,
  MAX_REFERENCE_HIDDEN_ELEMENTS,
  VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE,
  asRevision,
  executeCommand,
  linkedContextSolids,
  referenceDisplayPreset,
  referenceDisplaySchema,
  resolveReferenceDisplay,
  withHiddenLinkedElements,
  withPens,
  withUpgradePolicy,
  type Command,
  type LinkedSurfaceSource,
  type ModelState,
  type ViewElement,
} from "../src";

const OLD_RTU = "1Rtu0old0Proxy00000001";
const TREE = "2Tree0Proxy00000000001";

function emptyModel(): ModelState {
  return { modelId: "m-linked-hide", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function run(model: ModelState, command: Command, features: readonly string[] = [VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE]) {
  return withUpgradePolicy((f) => features.includes(f), () => executeCommand(model, command));
}

function ok(model: ModelState, command: Command, features?: readonly string[]): ModelState {
  const r = run(model, command, features);
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return r.model;
}

const BOX = { center: { x: 5000, y: 5000, z: 1500 }, halfSize: { x: 6000, y: 6000, z: 2500 }, rotationDeg: 0 };
const view3d = (references?: Record<string, unknown>): Command => ({ type: "create_3d_view", viewId: "v3", name: "Roof 3D", cropBox: BOX, lookFrom: "south_west", ...(references ? { references } : {}) } as Command);

describe("referenceDisplaySchema: hiddenElements", () => {
  it("takes a bounded list of GlobalIds and stays strict", () => {
    expect(referenceDisplaySchema.parse({ visible: true, halftone: true, hiddenElements: [OLD_RTU] }).hiddenElements).toEqual([OLD_RTU]);
    expect(referenceDisplaySchema.safeParse({ visible: true, halftone: true, hiddenElements: [] }).success).toBe(true);
    const tooMany = Array.from({ length: MAX_REFERENCE_HIDDEN_ELEMENTS + 1 }, (_, i) => `g${i}`);
    expect(referenceDisplaySchema.safeParse({ visible: true, halftone: true, hiddenElements: tooMany }).success).toBe(false);
    for (const bad of ["", "has space", "x".repeat(65)]) {
      expect(referenceDisplaySchema.safeParse({ visible: true, halftone: true, hiddenElements: [bad] }).success).toBe(false);
    }
    expect(referenceDisplaySchema.safeParse({ visible: true, halftone: true, hiddenGlobalIds: [OLD_RTU] }).success).toBe(false);
  });
});

describe("withHiddenLinkedElements", () => {
  it("merges, sorts and drops repeats; shows one or all again", () => {
    const one = withHiddenLinkedElements({ visible: true, halftone: false, cutPen: "wide" }, [TREE, OLD_RTU, OLD_RTU], true, { surface: "3d", discipline: "architecture" });
    expect(one).toEqual({ visible: true, halftone: false, cutPen: "wide", hiddenElements: [OLD_RTU, TREE] });
    expect(withHiddenLinkedElements(one, [TREE], false, { surface: "3d", discipline: "architecture" }).hiddenElements).toEqual([OLD_RTU]);
    expect(withHiddenLinkedElements(one, "all", false, { surface: "3d", discipline: "architecture" })).toEqual({ visible: true, halftone: false, cutPen: "wide" });
  });

  it("starts from the view's default for that model, so hiding one changes nothing else", () => {
    const mep = withHiddenLinkedElements(undefined, [OLD_RTU], true, { surface: "3d", discipline: "mep" });
    expect(resolveReferenceDisplay(mep, "3d", "mep").halftone).toBe(resolveReferenceDisplay(undefined, "3d", "mep").halftone);
    const arch = withHiddenLinkedElements(undefined, [OLD_RTU], true, { surface: "drawing", discipline: "architecture" });
    expect(resolveReferenceDisplay(arch, "drawing", "architecture")).toEqual({ ...resolveReferenceDisplay(undefined, "drawing", "architecture"), hiddenElements: [OLD_RTU] });
  });

  it("is independent of the presets: a preset keeps them, and they don't make the display custom", () => {
    const stored = { visible: true, halftone: true, hiddenElements: [OLD_RTU] };
    expect(referenceDisplayPreset(stored)).toBe("halftone");
    expect(withPens({ visible: true, halftone: false, transparencyPct: 0 }, stored).hiddenElements).toEqual([OLD_RTU]);
  });
});

describe("storing hidden linked elements on a view", () => {
  it("set_view_properties and create_3d_view store them when the peers read them", () => {
    const made = ok(emptyModel(), view3d({ arch: { visible: true, halftone: true, hiddenElements: [OLD_RTU] } }));
    expect((made.elements.v3 as ViewElement).props?.references?.arch?.hiddenElements).toEqual([OLD_RTU]);
    const changed = ok(made, { type: "set_view_properties", viewId: "v3", props: { references: { arch: { visible: true, halftone: true, hiddenElements: [OLD_RTU, TREE] } } } } as Command);
    expect((changed.elements.v3 as ViewElement).props?.references?.arch?.hiddenElements).toEqual([OLD_RTU, TREE]);
  });

  it("refuses them in words while a peer can't read them, and still saves the rest", () => {
    const old = run(emptyModel(), view3d({ arch: { visible: true, halftone: true, hiddenElements: [OLD_RTU] } }), []);
    expect(old.ok).toBe(false);
    if (!old.ok) expect(old.error.message).toContain("Hiding individual linked elements in a view can't be saved yet");
    const plain = ok(emptyModel(), view3d({ arch: { visible: true, halftone: true } }), []);
    const r = run(plain, { type: "set_view_properties", viewId: "v3", props: { references: { arch: { visible: true, halftone: true, hiddenElements: [OLD_RTU] } } } } as Command, []);
    expect(r.ok).toBe(false);
    expect(run(plain, { type: "set_view_properties", viewId: "v3", props: { references: { arch: { visible: true, halftone: false } } } } as Command, []).ok).toBe(true);
  });
});

describe("printed 3D context", () => {
  const proxy = (globalId: string, x: number) => ({ globalId, name: globalId, ifcClass: "IFCBUILDINGELEMENTPROXY", kind: "proxy", box: [x, 2000, 3000, x + 1500, 3500, 4200] as const });
  const source: LinkedSurfaceSource = { linkId: "arch", modelId: "arch.ifc", label: "Architect", discipline: "architecture", elements: [proxy(OLD_RTU, 1000), proxy(TREE, 6000)] };
  const bounds = { min: { x: -1000, y: -1000, z: -1000 }, max: { x: 11000, y: 11000, z: 4500 } };
  const owners = (references: Record<string, unknown>) => linkedContextSolids([source], { props: { references } as ViewElement["props"] }, bounds).map((s) => s.owner);

  it("keeps identical GlobalIds on a second placement whose model ID matches the first link", () => {
    const first = { ...source, modelId: "arch" };
    const copy = { ...first, linkId: "copy" };
    const refs = { arch: { visible: true, halftone: true, hiddenElements: [OLD_RTU] } };
    const solids = linkedContextSolids([first, copy], { props: { references: refs } }, bounds);
    expect(solids.map(s => s.owner)).toEqual([`linked:arch:${TREE}`, `linked:copy:${OLD_RTU}`, `linked:copy:${TREE}`]);
  });

  it("leaves out the hidden element and keeps its neighbour of the same category", () => {
    expect(owners({})).toEqual([`linked:arch:${OLD_RTU}`, `linked:arch:${TREE}`]);
    expect(owners({ arch: { visible: true, halftone: true, hiddenElements: [OLD_RTU] } })).toEqual([`linked:arch:${TREE}`]);
    // Hiding the category takes both: the case this feature is for.
    expect(owners({ arch: { visible: true, halftone: true, categories: { IFCBUILDINGELEMENTPROXY: { visible: false } } } })).toEqual([]);
    // A GlobalId hidden on another link hides nothing here.
    expect(owners({ other: { visible: true, halftone: true, hiddenElements: [OLD_RTU] } })).toHaveLength(2);
  });
});
