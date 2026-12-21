/**
 * @jest-environment node
 *
 * The compact structural annotation through the model's real commit path on the Showcase: a moment checkbox's
 * command, undo and redo, a save and reload, association updates when geometry changes, and a build without
 * the structural view row. Every check reads the drawn sheet, not a stored flag.
 */
import { buildSheetSceneFor, commandSchema, dimensionLabels, planCommit, sceneToSvg, withUpgradePolicy, type Changeset, type DrawingItem, type ModelState } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { STRUCTURAL_ANNOTATION_BEAMS, STRUCTURAL_ANNOTATION_PLAN_VIEW, STRUCTURAL_ANNOTATION_SHEET, STRUCTURAL_ANNOTATION_SPOT_ID } from "../src/seed/showcase-structural-annotation";

const actor = { id: "avery", name: "Avery", kind: "human" as const };
let seq = 0;
function commit(head: ModelState, command: unknown, history: readonly Changeset[] = []): { model: ModelState; changeset: Changeset } {
  seq += 1;
  return withUpgradePolicy(() => true, () => {
    const d = planCommit(head, [], { idempotencyKey: `s509-life-${seq}`, baseRevision: head.revision, actor, command: commandSchema.parse(command) }, () => "2026-12-21T00:00:00.000Z", history);
    if (!d.ok) throw new Error(d.error.message);
    return { model: d.model, changeset: d.changeset };
  });
}
const svg = (m: ModelState): string => sceneToSvg(buildSheetSceneFor(m, STRUCTURAL_ANNOTATION_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
const triangles = (m: ModelState): number => [...svg(m).matchAll(/<polygon points="([^"]*)" fill="#000000" stroke="none"\/>/g)].filter((x) => (x[1] ?? "").trim().split(" ").length === 3).length;
const G4 = STRUCTURAL_ANNOTATION_BEAMS["G-4"];
const G3 = STRUCTURAL_ANNOTATION_BEAMS["G-3"];

const start = createShowcaseDemoModel("showcase-s509-life");

describe("structural annotation lifecycle", () => {
  it("draws a moment triangle when its end is checked, and none when it is unchecked", () => {
    const before = triangles(start);
    const on = commit(start, { type: "set_element_values", elementIds: [G4], values: { "struct.connection_end": "moment" } });
    expect(triangles(on.model)).toBe(before + 1);
    const off = commit(on.model, { type: "set_element_values", elementIds: [G4], values: { "struct.connection_end": "shear" } });
    expect(triangles(off.model)).toBe(before);
  });

  it("undoes and redoes the checkbox, one step each", () => {
    const before = triangles(start);
    const on = commit(start, { type: "set_element_values", elementIds: [G4], values: { "struct.connection_start": "moment" } });
    const undone = commit(on.model, { type: "undo", revision: on.changeset.revision }, [on.changeset]);
    expect(triangles(undone.model)).toBe(before);
    const redone = commit(undone.model, { type: "undo", revision: undone.changeset.revision }, [on.changeset, undone.changeset]);
    expect(triangles(redone.model)).toBe(before + 1);
  });

  it("keeps the reactions, studs, moment ends and reference after a save and reload", () => {
    const reloaded = JSON.parse(JSON.stringify(start)) as ModelState;
    expect(svg(reloaded)).toBe(svg(start));
    const out = svg(reloaded);
    expect(out).toContain("24 ST");
    expect(out).toContain("12.5");
    expect(out).toContain("TOS EL");
  });

  it("moves the beam's printed offset and the spot elevation when the beam's elevation changes", () => {
    const label = (m: ModelState) => withModelStatePacks(m, () => dimensionLabels(m, m.elements[STRUCTURAL_ANNOTATION_PLAN_VIEW] as never, m.elements[STRUCTURAL_ANNOTATION_SPOT_ID] as DrawingItem)).join(" ");
    expect(label(start)).toContain("EL. +11.50'");
    expect(svg(start)).toContain("[-6&quot;]");
    const placement = (start.elements[G3] as unknown as { placement: { kind: "line"; startOffsetMm: number; endOffsetMm: number } }).placement;
    expect(placement.startOffsetMm).toBeCloseTo(-152.4, 0);
    const raised = commit(start, { type: "set_element_placement", elementId: G3, placement: { ...placement, startOffsetMm: 0, endOffsetMm: 0 } });
    expect(label(raised.model)).toContain("EL. +12.00'");
    expect(svg(raised.model)).not.toContain("[-6&quot;]");
  });

  it("draws no reference marker and no offset for a view that carries no record, rather than a guess", () => {
    const bare = JSON.parse(JSON.stringify(start)) as { elements: Record<string, { props?: Record<string, unknown> }> };
    delete bare.elements[STRUCTURAL_ANNOTATION_PLAN_VIEW]!.props!.structuralAnnotation;
    const out = svg(bare as unknown as ModelState);
    expect(out).not.toContain("TOS EL");
    expect(out).not.toContain("[-6&quot;]");
  });
});
