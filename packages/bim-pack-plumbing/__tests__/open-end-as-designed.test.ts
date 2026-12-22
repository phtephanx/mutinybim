/**
 * @jest-environment node
 *
 * An indirect waste or condensate line that stops above its receptor on purpose
 * can be marked open as designed, so `open-run-end` stops listing it with the
 * ends that were left open by accident. The mark says the end is meant to stay
 * open: it is not a finding that the discharge is right. The air gap, the
 * receptor, the opening and the direction are still reviewed, and a pipe on any
 * other system, or an end joined to something, can't carry the mark.
 *
 * Fails on the old code: a run end had no way to say it was open on purpose.
 */
import { asElementId, executeCommand, openEndsOf, withUpgradePolicy, type Command, type ModelState, type PartTypeDefinition, type SystemKind } from "@permitzip/bim-kernel";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { measure } from "@permitzip/bim-units";
import { WHOLE_MODEL_READ_SCOPE } from "@permitzip/bim-kernel/packs";
import { reviewIndirectWaste } from "../src/drainage/discharge-review";
import { DrainageBuilding, FT } from "../../bim-kernel/__tests__/drainage-fixtures";

const SERVICES = "services:registry";

const pipe = (id: string, kind: SystemKind, flowDirection: "in" | "out") => ({ id, label: id === "iw" ? "Indirect waste" : "Waste", domain: "pipe" as const, systemKind: kind, position: [0, 0, 0] as [number, number, number], direction: [0, 0, -1] as [number, number, number], shape: "round" as const, diameter: 38.1, flowDirection });

function fixture(familyName: string, connectors: PartTypeDefinition["connectors"]): PartTypeDefinition {
  return { familyName, typeName: "Test", category: "plumbing_fixture", typeParams: [], typeValues: {}, instanceParams: [], tagFields: [], geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 600, 600] }], symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }], connectors, source: { kind: "builtin", libraryVersion: "test" } };
}

const ICE_MAKER = fixture("Ice maker", [pipe("iw", "indirect_waste", "out")]);
const FLOOR_SINK = fixture("Floor sink", [pipe("iw", "indirect_waste", "in"), pipe("w", "sanitary", "out")]);

function kitchen(): DrainageBuilding {
  const b = new DrainageBuilding();
  withUpgradePolicy((f) => f === SERVICES, () => {
    b.ok({ type: "place_part", partId: "im-1", typeId: "type-im", partType: ICE_MAKER, levelId: "lvl-1", position: { x: 0, y: 0 }, mark: "IM-1" });
    b.ok({ type: "place_part", partId: "fs-1", typeId: "type-fs", partType: FLOOR_SINK, levelId: "lvl-1", position: { x: 6 * FT, y: 0 }, mark: "FS-1" });
  });
  return b;
}

const IW_SIZE = { shape: "pipe" as const, nominalMm: 38.1, material: "pvc" as const, spec: "dwv_sch40" };
const IW_SYSTEM = { id: "sys-iw", kind: "indirect_waste" as const, name: "Indirect waste 1" };

/** The ice machine's line, routed with the kernel's own command: it drops from 1200 mm to 700 mm over the floor sink, its lower end open. */
function line(kind: SystemKind = "indirect_waste", over: { readonly at?: number; readonly to?: number; readonly toSink?: boolean } = {}): ModelState {
  const b = kitchen();
  const x = 6 * FT + (over.at ?? 0);
  withUpgradePolicy((f) => f === SERVICES, () => b.ok({
    type: "route_run", idPrefix: "iw", levelId: "lvl-1", domain: "pipe", size: IW_SIZE, system: { ...IW_SYSTEM, kind }, elevationMm: 1200,
    points: [{ x, y: 0 }, { x, y: 0, elevationMm: over.to ?? 700 }],
  }));
  const m = b.head;
  const seg = m.elements["iw-s1"];
  if (!over.toSink || seg?.kind !== "run_segment") return m;
  return { ...m, elements: { ...m.elements, "iw-s1": { ...seg, links: { end: { elementId: asElementId("fs-1"), port: "iw" } } } } };
}

function lint(model: ModelState, rule: string): Finding[] {
  const e = new LintEngine(activeLintRules());
  e.build(model, []);
  return e.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.rule === rule);
}

function apply(model: ModelState, command: Command): ModelState {
  const r = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!r.ok) throw new Error(`expected ${command.type} to commit: ${r.error.message}`);
  return r.model;
}
function refusal(model: ModelState, command: Command): string {
  const r = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (r.ok) throw new Error(`expected ${command.type} to be refused`);
  return r.error.message;
}

const mark = (ids: string[], end: "start" | "end", reason?: string): Command => ({
  type: "set_element_values", elementIds: ids,
  values: { [`kernel.open_end_${end}`]: "open_as_designed", ...(reason ? { [`kernel.open_end_${end}_reason`]: reason } : {}) },
});
const markBoth = (reason?: string): Command => ({ type: "set_element_values", elementIds: ["iw-s1"], values: { "kernel.open_end_start": "open_as_designed", "kernel.open_end_end": "open_as_designed", ...(reason ? { "kernel.open_end_end_reason": reason } : {}) } });
const unmark = (end: "start" | "end"): Command => ({ type: "set_element_values", elementIds: ["iw-s1"], values: { [`kernel.open_end_${end}`]: null, [`kernel.open_end_${end}_reason`]: null } });
const openRunEnds = (m: ModelState) => lint(m, "open-run-end").filter((f) => f.elementIds.includes(asElementId("iw-s1")));

describe("an indirect discharge end marked open as designed", () => {
  it("an unmarked open end is listed; marked, it is not, and the mark keeps its reason", () => {
    const base = line();
    expect(openRunEnds(base)).toHaveLength(1);
    expect(openEndsOf(base.elements, { kinds: ["run_end"] }).map((e) => `${e.elementId}:${e.port}`)).toEqual(["iw-s1:end", "iw-s1:start"]);

    const marked = apply(base, markBoth("Air gap over FS-1"));
    expect(openRunEnds(marked)).toEqual([]);
    expect(openEndsOf(marked.elements, { kinds: ["run_end"] })).toEqual([]);
    const all = openEndsOf(marked.elements, { kinds: ["run_end"], includeIntentional: true });
    expect(all.find((e) => e.port === "end")).toMatchObject({ elementId: "iw-s1", disposition: { status: "open_as_designed", source: "instance", reason: "Air gap over FS-1" } });
    expect(all.find((e) => e.port === "start")?.disposition).toMatchObject({ status: "open_as_designed" });
  });

  it("clearing the mark brings the finding back", () => {
    const marked = apply(line(), markBoth());
    expect(openRunEnds(marked)).toEqual([]);
    expect(openRunEnds(apply(marked, unmark("end")))).toHaveLength(1);
  });

  it("only the marked end is excused: the other open end is still listed", () => {
    const marked = apply(line(), mark(["iw-s1"], "end"));
    const left = openEndsOf(marked.elements, { kinds: ["run_end"] }).map((e) => e.port);
    expect(left).toEqual(["start"]);
    expect(openRunEnds(marked)).toHaveLength(1);
  });

  it("an accidental disconnection on a sanitary run can't be marked, and says why", () => {
    const sanitary = line("sanitary");
    expect(refusal(sanitary, mark(["iw-s1"], "end"))).toMatch(/is on a sanitary system\. This service doesn't allow open ends by design/);
    expect(openRunEnds(sanitary)).toHaveLength(1);
  });

  it("a condensate line can carry it", () => {
    const condensate = line("condensate");
    expect(openRunEnds(apply(condensate, markBoth()))).toEqual([]);
  });

  it("an end that is joined to something isn't an open end: refused, and a solid joint to the sink is still an error", () => {
    const joined = line("indirect_waste", { toSink: true });
    expect(refusal(joined, mark(["iw-s1"], "end"))).toMatch(/end is joined to something, so it isn't an open end/);
    expect(lint(joined, "indirect-waste-no-air-gap")).toHaveLength(1);
  });

  it("refuses a mark on anything but a pipe segment, an unknown open-end key, a wrong value and a reason with no mark", () => {
    const base = line();
    expect(refusal(base, mark(["fs-1"], "end"))).toMatch(/isn't a parameter of Part FS-1/);
    expect(refusal(base, { type: "set_element_values", elementIds: ["iw-s1"], values: { "kernel.open_end_middle": "open_as_designed" } })).toMatch(/isn't an open-end value/);
    expect(refusal(base, { type: "set_element_values", elementIds: ["iw-s1"], values: { "kernel.open_end_end": "yes" } })).toMatch(/is "open_as_designed", or null/);
    expect(refusal(base, { type: "set_element_values", elementIds: ["iw-s1"], values: { "kernel.open_end_end_reason": "Air gap" } })).toMatch(/Give kernel\.open_end_end when you give a reason/);
  });

  it("is saved with the pipe: the stored model reads back the same and still excuses the end", () => {
    const marked = apply(line(), markBoth("Air gap over FS-1"));
    const reopened = JSON.parse(JSON.stringify(marked)) as ModelState;
    expect(reopened.elements["iw-s1"]).toEqual(marked.elements["iw-s1"]);
    expect(openRunEnds(reopened)).toEqual([]);
  });

  it("stays with the end when the pipe is split: the piece that keeps the open end is still excused", () => {
    const marked = apply(line(), markBoth());
    const split = apply(marked, { type: "split_run", idPrefix: "cut", segmentId: "iw-s1", atMm: 200 });
    expect(openEndsOf(split.elements, { kinds: ["run_end"] }).map((e) => `${e.elementId}:${e.port}`)).toEqual([]);
    expect(openEndsOf(split.elements, { kinds: ["run_end"], includeIntentional: true })).toHaveLength(2);
  });

  it("does not leave marks on new cut faces when split ends are disconnected", () => {
    const marked = apply(line(), markBoth("Intent"));
    const split = apply(marked, { type: "split_run", idPrefix: "cut", segmentId: "iw-s1", atMm: 200 });
    const head = split.elements["iw-s1"], tail = split.elements["cut-s1"];
    if (head?.kind !== "run_segment" || tail?.kind !== "run_segment") throw new Error("Missing split");
    expect(head.values?.["kernel.open_end_end"]).toBeUndefined();
    expect(tail.values?.["kernel.open_end_start_reason"]).toBeUndefined();
    const detached = { ...split.elements, [head.id]: { ...head, links: {} }, [tail.id]: { ...tail, links: {} } };
    expect(openEndsOf(detached, { kinds: ["run_end"] }).map(e => `${e.elementId}:${e.port}`).sort()).toEqual(["cut-s1:start", "iw-s1:end"]);
  });

  it("keeps an invalid saved mark visible and removable after changing service", () => {
    const marked = apply(line(), markBoth());
    const system = marked.elements["sys-iw"];
    if (system?.kind !== "mep_system") throw new Error("Missing system");
    const changed: ModelState = { ...marked, elements: { ...marked.elements, [system.id]: { ...system, systemKind: "sanitary" } } };
    expect(openEndsOf(changed.elements, { kinds: ["run_end"] })).toHaveLength(2);
    expect(openRunEnds(changed)).toHaveLength(1);
    expect(openRunEnds(apply(changed, unmark("end")))).toHaveLength(1);
  });

  it("moves with the pipe", () => {
    const marked = apply(line(), markBoth());
    const moved = apply(marked, { type: "move_elements", ids: ["iw-s1"], delta: { x: 0, y: 2 * FT } });
    expect(openEndsOf(moved.elements, { kinds: ["run_end"] })).toEqual([]);
    expect(openEndsOf(moved.elements, { kinds: ["run_end"], includeIntentional: true })).toHaveLength(2);
  });
});

describe("intentionally open is not verified: the review still judges the discharge", () => {
  const mm = (n: number) => measure("length", n, "mm");
  const spec = { segment: "iw-s1", end: "end", opening: { width: mm(500), depth: mm(200), rimOffset: mm(600) }, minimumGap: mm(75), maximumGap: mm(150) };
  const review = (model: ModelState, patch: object = {}) => reviewIndirectWaste(model, { ...spec, ...patch }, WHOLE_MODEL_READ_SCOPE);
  const drop = (x: number, z: number): ModelState => line("indirect_waste", { at: x, to: z });

  it("a marked end over the sink measures as before, with no receptor stays unverified, and off the opening it still needs review", () => {
    const over = apply(drop(0, 700), mark(["iw-s1"], "end"));
    expect(review(over, { receptor: "fs-1" })).toMatchObject({ status: "measured", reasons: [] });
    expect(review(over)).toMatchObject({ status: "unverified" });
    expect(review(over, { receptor: "missing-sink" })).toMatchObject({ status: "unverified" });
    const off = apply(drop(300, 700), mark(["iw-s1"], "end"));
    expect(review(off, { receptor: "fs-1" })).toMatchObject({ status: "review", reasons: ["outside_opening"] });
  });

  it("marking changes nothing in the review: the same answer marked and unmarked", () => {
    const plain = drop(0, 700);
    const over = apply(plain, mark(["iw-s1"], "end"));
    expect(review(over, { receptor: "fs-1" })).toEqual(review(plain, { receptor: "fs-1" }));
    // The end below the rim, and an end that is not plumb down, are both still raised.
    expect(review(apply(drop(0, 500), mark(["iw-s1"], "end")), { receptor: "fs-1" })).toMatchObject({ status: "review", reasons: expect.arrayContaining(["at_or_below_rim"]) });
  });
});
