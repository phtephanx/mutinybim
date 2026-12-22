/**
 * @jest-environment node
 *
 * `documents.setView(ctx, view, { references })`: how linked models draw in a
 * view, per link, from a script. It used to be dropped without a word (the
 * run saved an edit that changed nothing); now it saves, merges per link,
 * checks each display, and setView refuses an option it doesn't read.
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

const commands = (out: ScriptOutput) => (out.kind === "edits" ? out.batches.flatMap((b) => b.commands) : []);

describe("documents.setView references", () => {
  it("hides a linked IFC category in the view and keeps the other links", async () => {
    const base = modelWithViews();
    const out = await run(base, script((ctx) => {
      documents.setView(ctx, "v-3d", { references: { mep: { visible: true, halftone: false, categories: { IFCCOVERING: { visible: false } } } } });
    }));
    const model = apply(base, out);
    expect(refs(model)?.mep).toEqual({ visible: true, halftone: false, categories: { IFCCOVERING: { visible: false } } });
    // The link the script didn't name keeps its display.
    expect(refs(model)?.arch).toEqual(refs(base)?.arch);
  });

  it("replaces a named link's display, and null puts it back to the default", async () => {
    const base = modelWithViews();
    const replaced = apply(base, await run(base, script((ctx) => documents.setView(ctx, "v-3d", { references: { arch: { visible: true, halftone: true, categories: { IFCCOVERING: { visible: false } } } } }))));
    expect(refs(replaced)?.arch?.categories).toEqual({ IFCCOVERING: { visible: false } });
    const cleared = apply(replaced, await run(replaced, script((ctx) => documents.setView(ctx, "v-3d", { references: { arch: null } }))));
    expect(refs(cleared)?.arch).toBeUndefined();
  });

  it("uses the same placement as hide/show, and rejects ambiguous or repeated link keys", async () => {
    const links: LinkedSurfaceSource[] = ["arch", "copy"].map(linkId => ({
      modelId: "shared.ifc", linkId, label: linkId, discipline: "architecture", elements: [],
    }));
    const base = modelWithViews();
    const display = { visible: true, halftone: false, hiddenElements: [OTHER_UNIT, OLD_UNIT, OLD_UNIT] };
    const edit = (linkedSources: LinkedSurfaceSource[], repeated = false) => {
      const s = script(ctx => documents.setView(ctx, "v-3d", { references: { "shared.ifc": display, ...(repeated ? { arch: null } : {}) } }));
      return runScript(s, { slice: sliceModel(base, { ...s.manifest.reads, linked: true }, [], [VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE], {}, { linkedSources }), values: {}, scriptHash: "links" });
    };
    await expect(edit(links)).rejects.toThrow(/multiple placements/);
    await expect(edit(links.slice(0, 1), true)).rejects.toThrow(/more than once/);
    const model = apply(base, await edit(links.slice(0, 1)));
    expect(refs(model)).toEqual({ arch: { ...display, hiddenElements: [OLD_UNIT, OTHER_UNIT] } });
    // The linked file need no longer contain a stored GlobalId for the user to show it again.
    const restored = apply(model, await run(model, script(ctx => {
      documents.showLinkedElements(ctx, "v-3d", { link: "arch", globalIds: [OLD_UNIT] });
    })));
    expect(refs(restored)?.arch?.hiddenElements).toEqual([OTHER_UNIT]);
  });

  it("does not emit unchanged references or an empty hidden list for older peers", async () => {
    const base = modelWithViews();
    const unchanged = await run(base, script(ctx => {
      documents.setView(ctx, "v-3d", { references: {} });
      documents.setView(ctx, "v-3d", { references: { absent: null } });
      documents.setView(ctx, "v-3d", { references: { arch: { visible: true, halftone: true, categories: { IFCSLAB: { visible: false } }, hiddenElements: [] } } });
      ctx.report("done", true);
    }));
    expect(commands(unchanged)).toHaveLength(0);
    const edit = (ids: string[]) => {
      const s = script(ctx => documents.setView(ctx, "v-3d", { references: { arch: { visible: true, halftone: true, hiddenElements: ids } } }));
      return runScript(s, { slice: sliceModel(base, s.manifest.reads, [], []), values: {}, scriptHash: "old" });
    };
    expect(refs(apply(base, await edit([])))?.arch).not.toHaveProperty("hiddenElements");
    await expect(edit([OLD_UNIT])).rejects.toThrow(/older version/);
  });

  it("refuses a view outside the authorized slice even when given a known id", async () => {
    const s = defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
      documents.setView(ctx, "v-3d", { references: { arch: null } });
    } });
    await expect(run(modelWithViews(), s)).rejects.toThrow(/in what the script reads/);
  });

  it("refuses a display the view can't store, in words", async () => {
    const base = modelWithViews();
    await expect(run(base, script((ctx) => documents.setView(ctx, "v-3d", { references: { arch: { visible: true } as never } })))).rejects.toThrow(/references\.arch isn't a linked model display at halftone/);
    await expect(run(base, script((ctx) => documents.setView(ctx, "v-3d", { references: { arch: { visible: true, halftone: true, categories: { coverings: { visible: false } } } } })))).rejects.toThrow(/IFC category/);
    await expect(run(base, script((ctx) => documents.setView(ctx, "Door schedule", { references: { arch: { visible: false, halftone: true } } })))).rejects.toThrow(/linked models draw only/);
  });

  it("refuses an option setView doesn't read instead of saving an edit that changes nothing", async () => {
    const base = modelWithViews();
    await expect(run(base, script((ctx) => documents.setView(ctx, "v-3d", { refrences: { arch: { visible: false, halftone: true } } } as never)))).rejects.toThrow(/Unknown documents\.setView option "refrences" \(did you mean "references"\?\)/);
    // An option set to undefined says nothing; with nothing to change there is no step, so the run says it made no edits.
    await expect(run(base, script((ctx) => documents.setView(ctx, "v-3d", { scale: undefined })))).rejects.toThrow(/made no edits/);
    const withReport = await run(base, script((ctx) => {
      documents.setView(ctx, "v-3d", {});
      ctx.report("view", "unchanged");
    }));
    expect(commands(withReport)).toHaveLength(0);
  });
});
