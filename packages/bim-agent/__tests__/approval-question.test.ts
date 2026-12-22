/**
 * @jest-environment node
 *
 * The question a person reads before an agent's edit lands says what the
 * apply really does (the tool's consequences, from the staged steps and the
 * model diff), not only the agent's summary.
 */
import type { ApprovalProposal } from "@permitzip/bim-mcp";
import { applyConsequences } from "@permitzip/bim-script";
import { DEFAULT_SETTINGS, type BimElement } from "@permitzip/bim-kernel";
import { approvalQuestion, type ApplyReview } from "../src/approval";

function element(id: string, kind: string, fields: Record<string, unknown>): BimElement {
  return { id, kind, version: 1, authoredRev: {}, ...fields } as unknown as BimElement;
}

describe("approvalQuestion", () => {
  it("lists the consequences by family, deletes and exports first, with before → after values", () => {
    const before = {
      settings: DEFAULT_SETTINGS,
      elements: {
        "wall-a": element("wall-a", "wall", { start: { x: 0, y: 0 }, end: { x: 6096, y: 0 } }),
        "wall-b": element("wall-b", "wall", { start: { x: 0, y: 3048 }, end: { x: 6096, y: 3048 } }),
      },
    };
    const after = {
      settings: DEFAULT_SETTINGS,
      elements: { "wall-a": element("wall-a", "wall", { version: 2, start: { x: 0, y: 610 }, end: { x: 6096, y: 610 } }) },
    };
    const consequences = applyConsequences({
      before, after, operations: ["move_elements", "delete_elements"],
      exports: [{ target: "ifc", label: "Coordination model" }],
    });
    const proposal: ApprovalProposal = {
      tool: "bim_apply_output", projectId: "p", modelId: "m",
      summary: "land \"Tidy up\" (the agent's description) in model m as one undo step: 0 new, 1 changed, 1 deleted, then export 1 file(s)",
      tier: "ask_every_time", reasons: ["It deletes 1 element."],
      exportDetails: ["Export \"Coordination model\" as ifc (whole model)."],
      consequences,
    };
    const review: ApplyReview = { proposal, script: null, agentRun: null, extra: {} };
    expect(approvalQuestion(review).split("\n")).toEqual([
      "The agent wants to apply to m: land \"Tidy up\" (the agent's description) in model m as one undo step: 0 new, 1 changed, 1 deleted, then export 1 file(s)",
      "  - What it does (read from the staged steps, not the agent's description):",
      "  - DELETES 1 element (delete_elements)",
      "    - wall wall-b",
      "  - EXPORTS 1 file after saving",
      "    - Export \"Coordination model\" as ifc (whole model).",
      "  - Moves, reshapes or resizes: 1 element (move_elements)",
      "    - wall wall-a: end {\"x\":6096,\"y\":0} → {\"x\":6096,\"y\":610}; start {\"x\":0,\"y\":0} → {\"x\":0,\"y\":610}",
      "  - It deletes 1 element.",
      "Apply it?",
    ]);
  });

  it("keeps the export lines when a proposal carries no consequences", () => {
    const proposal: ApprovalProposal = {
      tool: "bim_apply_output", projectId: "p", summary: "save a part", tier: "ask_every_time",
      exportDetails: ["Export \"Part\" as glb (1 named element(s))."],
    };
    expect(approvalQuestion({ proposal, script: null, agentRun: null, extra: {} })).toBe(
      "The agent wants to apply to p: save a part\n  - Export \"Part\" as glb (1 named element(s)).\nApply it?",
    );
  });
});
