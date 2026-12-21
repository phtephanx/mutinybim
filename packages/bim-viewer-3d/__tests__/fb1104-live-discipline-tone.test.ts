/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinPartType, type BimElement, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { liveDisplayOf } from "../src/live-display";

installFirstPartyAddOns();

function multidisciplinaryModel(): ModelState {
  const log = twoLevels("live-discipline-tone");
  log.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L1", size: { thicknessMm: 200 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  log.ok({ type: "create_element", elementId: "beam", kind: "beam", levelId: "L1", size: { widthMm: 150, depthMm: 300 }, placement: { kind: "line", start: { x: 0, y: 3000 }, end: { x: 6000, y: 3000 } } });
  const rtu = builtinPartType("builtin:rtu-5-ton@1");
  if (!rtu) throw new Error("missing synthetic equipment type");
  log.ok({ type: "place_part", partId: "rtu", typeId: rtu.id, partType: rtu.definition, levelId: "L1", discipline: "mechanical", position: { x: 1000, y: 1000 }, mark: "RTU-1" });

  const source = log.head as ModelState;
  const elements: Record<string, BimElement> = { ...source.elements };
  for (const [id, discipline] of [["wall", "architecture"], ["beam", "structure"]] as const) {
    const element = elements[id];
    if (!element) throw new Error(`missing ${id}`);
    elements[id] = { ...element, partition: { ...(element.partition ?? { level: "L1", zone: "Z1", discipline: "general" }), discipline } } as BimElement;
  }
  return { ...source, elements };
}

function element(model: ModelState, id: string): BimElement {
  const found = model.elements[id];
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

const view = (props: ViewElement["props"]): Pick<ViewElement, "props"> => ({ props });

describe("live 3D discipline tone", () => {
  it("uses the selected discipline while retaining other disciplines as halftone context", () => {
    const model = multidisciplinaryModel();
    const before = JSON.stringify(model);
    const resolve = liveDisplayOf(model, {}, view({ discipline: "structure" }));
    expect(resolve?.(element(model, "beam"))).toEqual({ visible: true, halftone: false, dashed: false });
    expect(resolve?.(element(model, "wall"))).toEqual({ visible: true, halftone: true, dashed: false });
    expect(resolve?.(element(model, "rtu"))).toEqual({ visible: true, halftone: true, dashed: false });
    expect(JSON.stringify(model)).toBe(before);
  });

  it("keeps all-discipline views unchanged and the selected discipline in ink", () => {
    const model = multidisciplinaryModel();
    const all = liveDisplayOf(model, {}, view({}));
    const mechanical = liveDisplayOf(model, {}, view({ discipline: "mechanical" }));
    for (const id of ["wall", "beam", "rtu"]) expect(all?.(element(model, id)).halftone).toBe(false);
    expect(mechanical?.(element(model, "rtu")).halftone).toBe(false);
    expect(mechanical?.(element(model, "beam")).halftone).toBe(true);
    expect(mechanical?.(element(model, "wall")).halftone).toBe(true);
  });

  it("lets explicit category tone overrides retain or soften context", () => {
    const model = multidisciplinaryModel();
    const resolve = liveDisplayOf(model, {}, view({
      discipline: "structure",
      categoryOverrides: { walls: { halftone: false }, equipment: { halftone: false }, structure: { halftone: true } },
    }));
    expect(resolve?.(element(model, "wall")).halftone).toBe(false);
    expect(resolve?.(element(model, "rtu")).halftone).toBe(false);
    expect(resolve?.(element(model, "beam")).halftone).toBe(true);
  });
});
