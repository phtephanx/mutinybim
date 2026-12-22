/**
 * @jest-environment node
 *
 * `@permitzip/bim-script` viewport title API unification tests:
 * `documents.place` (string shorthand + options object) and `documents.setViewportTitle`
 * run end-to-end through `runScript` + `checkScriptOutput` and type-check cleanly
 * against `kitDeclarations()`.
 */
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState, type Revision, type Viewport } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { KIT_ENTRIES, checkScriptOutput, defineScript, documents, kitDeclarations, runScript, sliceModel, units } from "../src";
import { typeCheck } from "./support/type-check";

const ALL_FEATURES: readonly string[] = Object.values(PROTOCOL_FEATURES);

function baseModel(): ModelState {
  return {
    modelId: "script-vp-title",
    revision: 0 as Revision,
    elements: {
      L1: { id: "L1" as ModelState["elements"][string]["id"], version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 },
    },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

const typeCheckAgainstKit = (code: string) => typeCheck(new Map([["/kit/bim-script.d.ts", kitDeclarations()], ["/script.ts", code]]));

describe("@permitzip/bim-script viewport title unification", () => {
  it("wires title through both documents.place (shorthand and object) and documents.setViewportTitle", async () => {
    let vpNone = "";
    let vpNoScale = "";
    const script = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        const s = documents.sheet(ctx, { number: "A-101", name: "Plans" });
        const v1 = documents.planView(ctx, { level: "Level 1", name: "Plan 1", scale: 48 });
        const v2 = documents.planView(ctx, { level: "Level 1", name: "Plan 2", scale: 48 });
        vpNone = documents.place(ctx, s, v1, { x: units.mm(250), y: units.mm(250) }, 48, "none");
        vpNoScale = documents.place(ctx, s, v2, { x: units.mm(550), y: units.mm(250) }, 48, {
          offset: { x: units.mm(0), y: units.mm(10) },
          ruleLength: units.mm(90),
          title: "no_scale",
        });
        documents.setViewportTitle(ctx, vpNoScale, { title: "no_line" });
      },
    });

    const m = baseModel();
    const out = await runScript(script, { slice: sliceModel(m, script.manifest.reads, [], ALL_FEATURES), values: {}, scriptHash: "sha256:vp-title" });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    const checked = checkScriptOutput(m, out, { features: ALL_FEATURES, pictures: false });
    expect(checked.ok).toBe(true);

    let finalModel = m;
    withUpgradePolicy(
      (f) => ALL_FEATURES.includes(f),
      () => {
        for (const batch of out.batches) {
          for (const cmd of batch.commands) {
            const res = executeCommand(finalModel, cmd);
            if (!res.ok) throw new Error(`${cmd.type}: ${res.error.message}`);
            finalModel = { ...res.model, revision: (finalModel.revision + 1) as Revision };
          }
        }
      },
    );

    const el1 = finalModel.elements[vpNone] as Viewport | undefined;
    const el2 = finalModel.elements[vpNoScale] as Viewport | undefined;
    expect(el1?.title).toBe("none");
    expect(el2?.title).toBe("no_line");
    expect(el2?.titleOffsetMm).toEqual({ x: 0, y: 10 });
    expect(el2?.titleRuleMm).toBe(90);
  });

  it("type-checks documents.place and documents.setViewportTitle examples and ViewportTitle against kitDeclarations()", () => {
    const placeEntry = KIT_ENTRIES.find((e) => e.name === "documents.place");
    const setTitleEntry = KIT_ENTRIES.find((e) => e.name === "documents.setViewportTitle");
    expect(placeEntry).toBeDefined();
    expect(setTitleEntry).toBeDefined();
    expect(typeCheckAgainstKit(placeEntry!.example)).toEqual([]);
    expect(typeCheckAgainstKit(setTitleEntry!.example)).toEqual([]);

    const custom = `
import { defineScript, documents, units, type ViewportTitle } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const mode: ViewportTitle = "no_line";
    const s = documents.sheet(ctx, { number: "A-101", name: "Plan" });
    const v1 = documents.planView(ctx, { level: "L1", name: "Plan 1" });
    const v2 = documents.planView(ctx, { level: "L1", name: "Plan 2" });
    const vp1 = documents.place(ctx, s, v1, { x: units.mm(250), y: units.mm(250) }, 48, "none");
    const vp2 = documents.place(ctx, s, v2, { x: units.mm(500), y: units.mm(250) }, 48, { title: "no_scale", ruleLength: units.mm(80) });
    documents.setViewportTitle(ctx, vp1, { title: mode });
    documents.setViewportTitle(ctx, vp2, { title: "number_only" });
  },
});
`;
    expect(typeCheckAgainstKit(custom)).toEqual([]);
  });
});
