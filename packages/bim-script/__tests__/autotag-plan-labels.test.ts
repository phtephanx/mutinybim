/**
 * @jest-environment node
 *
 * Two drafting faults on discipline plans, through the discipline-plan-labels
 * example and the printed plan (buildViewScene, the drawing a sheet prints):
 *
 * 1. documents.autoTag placed a panel's tag on the NEC 110.26 working space
 *    name drawn in front of it, with leaders "always" too: the placement
 *    knew placed annotations, linework and room names, not the words the plan
 *    prints on its own. Now every word the plan prints is an obstacle, and a
 *    tag with a leader may move further off when nothing near is clear.
 * 2. A mechanical or electrical plan printed the steel beams' sizes. A plan
 *    drawn for one discipline now prints another discipline's members as
 *    reference without their automatic labels, unless the view asks for them
 *    (`showReferenceDisciplines`, or a category override that sets their tone).
 *
 * Fails on the old code: the tag's box overlaps "NEC 110.26" / "WORKING
 * SPACE", and the power and mechanical plans print "W16×26".
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  annotationBoxes,
  buildViewScene,
  documentIndex,
  executeCommand,
  paperMapping,
  paperTextWidth,
  paperToModel,
  planAutoTags,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
  type ViewElement,
} from "@permitzip/bim-kernel";
import { runScript, sliceModel, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import example from "../examples/discipline-plan-labels";

installFirstPartyAddOns();

function runCmds(model: ModelState, cmds: readonly Command[]): ModelState {
  let cur = model;
  withUpgradePolicy(() => true, () => {
    for (const cmd of cmds) {
      const res = executeCommand(cur, cmd);
      if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
      cur = { ...res.model, revision: (cur.revision + 1) as Revision };
    }
  });
  return cur;
}

async function exec(model: ModelState, script: ScriptDefinition): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:autotag-plan-labels" }));
  if (output.kind !== "edits") throw new Error(`Script failed: ${JSON.stringify(output)}`);
  return { output, model: runCmds(model, output.batches) };
}

const empty = (): ModelState => ({ modelId: "autotag-plan-labels", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

const viewNamed = (model: ModelState, name: string): ViewElement => {
  const v = Object.values(model.elements).find((el): el is ViewElement => el.kind === "view" && el.name === name);
  if (!v) throw new Error(`no view ${name}`);
  return v;
};

type Box = { readonly min: { x: number; y: number }; readonly max: { x: number; y: number } };
const overlap = (a: Box, b: Box) => a.min.x < b.max.x && a.max.x > b.min.x && a.min.y < b.max.y && a.max.y > b.min.y;

/** Every word the printed plan shows, with its paper box in the view's own frame (the frame tags are placed in). */
function printedWords(model: ModelState, view: ViewElement): { readonly text: string; readonly box: Box; readonly tone?: string }[] {
  const { scene, frame } = buildViewScene(model, view.id);
  const { toPaper } = paperMapping(view);
  return scene.primitives.flatMap((p) => {
    if (p.kind !== "text") return [];
    const c = toPaper(paperToModel(frame, p.at));
    const w = paperTextWidth(p.text, p.size, p.bold === true);
    const x0 = p.anchor === "middle" ? c.x - w / 2 : p.anchor === "end" ? c.x - w : c.x;
    return [{ text: p.text, box: { min: { x: x0, y: c.y - p.size * 1.1 }, max: { x: x0 + w, y: c.y + p.size * 0.25 } }, ...(p.tone ? { tone: p.tone } : {}) }];
  });
}

describe("discipline plan labels", () => {
  let model: ModelState;
  let output: ScriptOutput;
  beforeAll(async () => {
    ({ model, output } = await exec(empty(), example));
  });

  it("autoTag keeps the panel's tag off its working space's name, on a leader", () => {
    expect(output.report?.find((r) => r.label === "Tags")?.value).toEqual({ tagged: 1, unplaced: [] });
    const view = viewNamed(model, "Level 2 - Power");
    const items = (documentIndex(model).itemsByOwner.get(view.id) ?? []).filter((i) => !i.deleted && i.tag);
    expect(items).toHaveLength(1);
    expect(items[0]!.tag!.leader).toBe(true);
    const [tagBox] = annotationBoxes(model, view, items, paperMapping(view).toPaper);
    const words = printedWords(model, view);
    const space = words.filter((w) => /110\.26|WORKING|SPACE|CLR/.test(w.text));
    // The working space and its name still print.
    expect(space.length).toBeGreaterThan(0);
    for (const w of words) {
      if (w.text === "LP-2") continue; // the tag's own words
      expect({ word: w.text, overlaps: overlap(tagBox!, w.box) }).toEqual({ word: w.text, overlaps: false });
    }
  });

  it("the power and mechanical plans print the beams without their sizes; the framing plan prints them", () => {
    const sizes = (name: string) => printedWords(model, viewNamed(model, name)).filter((w) => w.text.startsWith("W16×26"));
    expect(sizes("Level 2 - Power")).toEqual([]);
    expect(sizes("Level 2 - Mechanical")).toEqual([]);
    expect(sizes("Level 2 - Framing")).toHaveLength(2);
    // The beams themselves still draw, halftone, on the mechanical plan.
    const { scene } = buildViewScene(model, viewNamed(model, "Level 2 - Mechanical").id);
    expect(scene.primitives.some((p) => p.kind === "line" && p.tone === "halftone")).toBe(true);
    // Equipment marks and room names on a discipline plan are not members: the room name still prints.
    expect(printedWords(model, viewNamed(model, "Level 2 - Mechanical")).some((w) => w.text === "ELECTRICAL")).toBe(true);
  });

  it("keeps a tag off the size of the beam that the limit or deduplication leaves untagged", () => {
    // At 1:96 the first candidate for the upper beam lies over the lower
    // beam’s automatic size label. Both pieces carry the same mark.
    const beam = (id: string, y: number): Command => ({
      type: "create_element", elementId: id, kind: "beam", levelId: "l", classId: "struct.beam_steel", label: "W16X26",
      placement: { kind: "line", start: { x: 0, y }, end: { x: 4800, y } }, size: { widthMm: 150, depthMm: 400 },
      values: { "struct.section": "W16X26", mark: "B1" },
    });
    const m = runCmds(empty(), [
      { type: "create_level", levelId: "l", name: "L", elevationMm: 0 },
      { type: "create_view", viewId: "v", name: "Framing", viewType: "floor_plan", crop: { min: { x: -1200, y: -1500 }, max: { x: 6900, y: 3400 } }, props: { level: "L", scale: 96, discipline: "structure" } },
      beam("upper", 750), beam("lower", 0),
    ]);
    for (const options of [{ limit: 1 }, { dedupeBy: "mark" }]) {
      const plan = planAutoTags(m, "v", { idPrefix: "t", categories: ["beam"], ...options });
      expect(plan.items.map((i) => i.elementId)).toEqual(["upper"]);
      const tag = plan.items[0]!;
      const after = runCmds(m, [{ type: "add_drawing_item", itemId: tag.itemId, ownerId: "v", shape: "tag", points: [tag.at], tag: tag.tag }]);
      const view = viewNamed(after, "Framing");
      const [box] = annotationBoxes(after, view, documentIndex(after).itemsByOwner.get("v")!, paperMapping(view).toPaper);
      const sizes = printedWords(after, view).filter((w) => w.text.startsWith("W16×26"));
      expect(sizes).toHaveLength(1);
      expect(overlap(box!, sizes[0]!.box)).toBe(false);
    }
  });

  it("a discipline plan shows another discipline's member labels when asked", () => {
    const mech = viewNamed(model, "Level 2 - Mechanical");
    const withProps = (props: NonNullable<ViewElement["props"]>): ModelState => ({ ...model, elements: { ...model.elements, [mech.id]: { ...mech, props: { ...mech.props, ...props } } } });
    const sizes = (m: ModelState) => printedWords(m, viewNamed(m, "Level 2 - Mechanical")).filter((w) => w.text.startsWith("W16×26")).length;
    expect(sizes(withProps({ showReferenceDisciplines: ["structure"] }))).toBe(2);
    expect(sizes(withProps({ showReferenceDisciplines: ["all"] }))).toBe(2);
    expect(sizes(withProps({ showReferenceDisciplines: ["architecture"] }))).toBe(0);
    expect(sizes(withProps({ categoryOverrides: { structure: { halftone: false } } }))).toBe(2);
  });
});
