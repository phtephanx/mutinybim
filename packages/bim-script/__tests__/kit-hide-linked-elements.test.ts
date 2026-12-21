/**
 * @jest-environment node
 *
 * `documents.hideLinkedElements` / `documents.showLinkedElements`: a script
 * hides single linked IFC elements in a view by GlobalId, keeps the view's
 * other linked-model settings, shows them again one by one or all at once,
 * and is refused in words for a bad GlobalId or a view that draws no links.
 */
import {
  DEFAULT_SETTINGS,
  VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE,
  asRevision,
  executeCommand,
  withUpgradePolicy,
  type LinkedSurfaceSource,
  type ModelState,
  type Revision,
  type ViewElement,
} from "@permitzip/bim-kernel";
import { defineScript, runScript, sliceModel, type ScriptOutput } from "../src";
import { documents } from "../src/kit-documents";

const OLD_UNIT = "1Rtu0old0Proxy00000001";
const OTHER_UNIT = "1Rtu0old0Proxy00000002";

function modelWithViews(): ModelState {
  let model: ModelState = { modelId: "hide-linked-kit", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = executeCommand(model, { type: "create_3d_view", viewId: "v-3d", name: "Roof 3D" } as never);
  if (!made.ok) throw new Error(made.error.message);
  const schedule: ViewElement = { id: "v-sched", kind: "view", viewType: "schedule", name: "Door schedule" } as ViewElement;
  model = { ...made.model, elements: { ...made.model.elements, [schedule.id]: schedule } };
  // Store a category override so the test sees it kept.
  const res = executeCommand(model, {
    type: "set_view_properties",
    viewId: "v-3d",
    props: { references: { arch: { visible: true, halftone: true, categories: { IFCSLAB: { visible: false } } } } },
  } as never);
  if (!res.ok) throw new Error(res.error.message);
  return res.model;
}

function apply(initial: ModelState, output: ScriptOutput): ModelState {
  if (output.kind !== "edits") throw new Error(`Expected edits, got ${output.kind}`);
  let model = initial;
  withUpgradePolicy(
    (f) => f === VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE,
    () => {
      for (const batch of output.batches) {
        for (const cmd of batch.commands) {
          const res = executeCommand(model, cmd);
          if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
          model = { ...res.model, revision: (model.revision + 1) as Revision };
        }
      }
    },
  );
  return model;
}

function script(run: Parameters<typeof defineScript>[0]["run"]) {
  return defineScript({ kind: "layout", reads: { kinds: ["view"] }, parameters: {}, run });
}

async function run(model: ModelState, s: ReturnType<typeof script>) {
  return runScript(s, { slice: sliceModel(model, s.manifest.reads, [], [VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE]), values: {}, scriptHash: "sha256:hide-linked" });
}

const refs = (model: ModelState) => (model.elements["v-3d"] as ViewElement).props?.references;

describe("documents.hideLinkedElements", () => {
  it("hides one linked element by GlobalId, keeping the view's category settings", async () => {
    const base = modelWithViews();
    const out = await run(base, script((ctx) => {
      ctx.report("hidden", documents.hideLinkedElements(ctx, "Roof 3D", { link: "arch", globalIds: [OLD_UNIT] }));
    }));
    expect(out.report?.find((r) => r.label === "hidden")?.value).toEqual([OLD_UNIT]);
    const model = apply(base, out);
    expect(refs(model)?.arch).toMatchObject({ visible: true, halftone: true, categories: { IFCSLAB: { visible: false } }, hiddenElements: [OLD_UNIT] });

    // Hiding the same one again changes nothing.
    const again = await run(model, script((ctx) => ctx.report("hidden", documents.hideLinkedElements(ctx, "v-3d", { link: "arch", globalIds: [OLD_UNIT] }))));
    expect(again.report?.find((r) => r.label === "hidden")?.value).toEqual([OLD_UNIT]);
    expect(again.kind === "edits" ? again.batches.flatMap((b) => b.commands) : []).toHaveLength(0);
  });

  it("shows one again, then every one, and leaves a view with none stored alone", async () => {
    const base = modelWithViews();
    const hid = apply(base, await run(base, script((ctx) => void documents.hideLinkedElements(ctx, "v-3d", { link: "arch", globalIds: [OLD_UNIT, OTHER_UNIT] }))));
    expect(refs(hid)?.arch?.hiddenElements).toEqual([OLD_UNIT, OTHER_UNIT]);

    const one = apply(hid, await run(hid, script((ctx) => void documents.showLinkedElements(ctx, "v-3d", { link: "arch", globalIds: [OLD_UNIT] }))));
    expect(refs(one)?.arch?.hiddenElements).toEqual([OTHER_UNIT]);

    const all = apply(one, await run(one, script((ctx) => void documents.showLinkedElements(ctx, "v-3d", { link: "arch" }))));
    expect(refs(all)?.arch).not.toHaveProperty("hiddenElements");
    expect(refs(all)?.arch?.categories).toEqual({ IFCSLAB: { visible: false } });

    const none = await run(all, script((ctx) => ctx.report("hidden", documents.showLinkedElements(ctx, "v-3d", { link: "other-link" }))));
    expect(none.report?.find((r) => r.label === "hidden")?.value).toEqual([]);
    expect(none.kind === "edits" ? none.batches.flatMap((b) => b.commands) : []).toHaveLength(0);
  });

  it("uses the placement read from the model, even for two links to the same file and GlobalId", async () => {
    const links: LinkedSurfaceSource[] = ["arch", "copy"].map(linkId => ({
      modelId: "shared.ifc", linkId, label: linkId, discipline: "architecture",
      elements: [{ globalId: OLD_UNIT, name: "Unit", ifcClass: "IFCBUILDINGELEMENTPROXY", kind: "proxy", box: [0, 0, 0, 10, 10, 10] }],
    }));
    const base = modelWithViews();
    const read = async (model: ModelState, s: ReturnType<typeof script>, linkedSources = links) =>
      runScript(s, { slice: sliceModel(model, { ...s.manifest.reads, linked: true }, [], [VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE], {}, { linkedSources }), values: {}, scriptHash: "links" });
    const hide = script(ctx => {
      const row = ctx.model.linkedElements().find(el => el.linkedModelLabel === "arch");
      if (!row) throw new Error("Missing linked unit");
      documents.hideLinkedElements(ctx, "v-3d", { link: row.linkedPlacementId ?? row.linkedModelId, globalIds: [row.globalId] });
    });
    const saved = apply(base, await read(base, hide));
    expect(refs(saved)).toEqual({ arch: { ...refs(base)?.arch, hiddenElements: [OLD_UNIT] } });
    const reopened: ModelState = JSON.parse(JSON.stringify(saved));
    const restore = script(ctx => void documents.showLinkedElements(ctx, "v-3d", { link: "shared.ifc" }));
    await expect(read(reopened, restore)).rejects.toThrow(/placement/i);
    expect(refs(apply(reopened, await read(reopened, restore, links.slice(0, 1))))).toEqual(refs(base));
  });

  it("never treats invalid GlobalIds as a request to clear the list", async () => {
    const base = modelWithViews();
    const hid = apply(base, await run(base, script(ctx => void documents.hideLinkedElements(ctx, "v-3d", { link: "arch", globalIds: [OLD_UNIT] }))));
    await expect(run(hid, script(ctx => void documents.hideLinkedElements(ctx, "v-3d", { link: "arch", globalIds: "all" as never })))).rejects.toThrow(/globalIds/);
    await expect(run(hid, script(ctx => void documents.showLinkedElements(ctx, "v-3d", { link: "arch", globalIds: null as never })))).rejects.toThrow(/globalIds/);
  });

  it("refuses a GlobalId with spaces, a missing link and a view that draws no links", async () => {
    const base = modelWithViews();
    await expect(run(base, script((ctx) => void documents.hideLinkedElements(ctx, "v-3d", { link: "arch", globalIds: ["not a guid"] })))).rejects.toThrow(/not an IFC GlobalId/);
    await expect(run(base, script((ctx) => void documents.hideLinkedElements(ctx, "v-3d", { link: "", globalIds: [OLD_UNIT] })))).rejects.toThrow(/name the linked model/);
    await expect(run(base, script((ctx) => void documents.hideLinkedElements(ctx, "Door schedule", { link: "arch", globalIds: [OLD_UNIT] })))).rejects.toThrow(/linked models draw only/);
  });
});
