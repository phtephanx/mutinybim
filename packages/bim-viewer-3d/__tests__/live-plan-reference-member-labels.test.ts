/**
 * @jest-environment node
 *
 * The live plan follows the printed plan's rule for another discipline's
 * members: a mechanical plan shows a steel beam without its size, a framing
 * plan (or a mechanical plan that asks with `showReferenceDisciplines`) shows
 * it. Fails on the old code: the live plan printed "W14×22" on every plan.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { livePlanSymbols } from "../src/live-plan-graphics";
import { modelSolids } from "../src/native-geometry";

installFirstPartyAddOns();

function framed(): ModelState {
  const m = new Log({ modelId: "live-plan-reference-labels", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  m.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m.ok({ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 3000 });
  m.ok({ type: "create_element", kind: "beam", elementId: "B1", levelId: "L2", classId: "struct.beam_steel", label: "W14X22", values: { "struct.section": "W14X22" }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  return m.head;
}

describe("live plan: another discipline's member labels", () => {
  const model = framed();
  const bodies = new Set<string>(modelSolids(model).map((s) => s.elementId));
  const texts = (props: NonNullable<ViewElement["props"]>) =>
    livePlanSymbols(model, { levelId: "L2", scale: 96, detail: "medium", levels: null, hasBody: (id) => bodies.has(id), view: { props: { level: "L2", scale: 96, ...props } } })
      .texts.filter((t) => t.owner === "B1")
      .map((t) => t.text);

  it("a mechanical plan leaves the beam's size out", () => {
    expect(texts({ discipline: "mechanical" })).toEqual([]);
  });

  it("a framing plan, or a mechanical plan that asks, prints it", () => {
    expect(texts({ discipline: "structure" })).toEqual(["W14×22"]);
    expect(texts({ discipline: "mechanical", showReferenceDisciplines: ["structure"] })).toEqual(["W14×22"]);
    expect(texts({})).toEqual(["W14×22"]);
  });
});
