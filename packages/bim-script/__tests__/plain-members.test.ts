/** @jest-environment node */
// Synthetic fixture for the script and direct slide checks.
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { checkStraightMove, isMoveAnswerCurrent, type MoveAnswer } from "@permitzip/bim-moves";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, checks, defineScript, parts, runScript, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();
const { mm } = units, FEATURES = Object.values(PROTOCOL_FEATURES) as string[];
const empty = (): ModelState => ({ modelId: "plain-members", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const slice = (m: ModelState) => sliceModel(m, { all: true }, [], FEATURES, {}, { moveLinkInventoryComplete: true });
type Out = Awaited<ReturnType<typeof runScript>>;
function applied(m: ModelState, out: Out): ModelState {
  if (out.kind !== "edits") throw new Error("expected edits");
  return out.batches.reduce((cur, batch) => {
    const r = withUpgradePolicy(f => FEATURES.includes(f), () => executeCommand(cur, batch as Command));
    if (!r.ok) throw new Error(r.error.message);
    return r.model;
  }, m);
}
/** Draw with the kit, put a 100 mm cube at the origin 750 to 850 mm up, and slide it 2 m along x. */
async function drawn(make: (ctx: ScriptContext, level: string) => void): Promise<ModelState> {
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run(ctx) {
    const level = building.level(ctx, { name: "Floor", elevation: mm(0) });
    make(ctx, level);
    const cube = parts.part("Probe", { type: "Cube", category: "generic" });
    cube.box({ length: mm(100), width: mm(100), height: mm(100) }, { base: mm(0) });
    ctx.edit({ type: "place_part", levelId: level, partId: "probe", typeId: "probe-type", mark: "PROBE", position: { x: 0, y: 0 }, offsetMm: 750, partType: cube.build() });
  } });
  return applied(empty(), await runScript(script, { slice: slice(empty()), scriptHash: "sha256:draw", values: {} }));
}
async function ask(m: ModelState): Promise<MoveAnswer> {
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, async run(ctx) {
    ctx.report("answer", await checks.move(ctx, { partId: "probe", kind: "slide", localAxis: [1, 0, 0], from: mm(0), to: mm(2000) }));
  } });
  const out = await runScript(script, { slice: slice(m), scriptHash: "sha256:ask", values: {} });
  const answer = out.report?.[0]?.value as unknown as MoveAnswer;
  expect(answer).toEqual(checkStraightMove(m, { partId: "probe", kind: "slide", localAxis: [1, 0, 0], fromMm: 0, toMm: 2000 }, []));
  return answer;
}
const H = [[-150, -150], [150, -150], [150, -135], [5, -135], [5, 135], [150, 135], [150, 150], [-150, 150], [-150, 135], [-5, 135], [-5, -135], [-150, -135]].map(([x, y]) => ({ x: mm(x!), y: mm(y!) }));
type Make = (ctx: ScriptContext, level: string, x: number, y: number) => void;
const beam = (extra: object): Make => (ctx, level, x, y) => { building.beam(ctx, { id: "member", level, from: { x: mm(x), y: mm(y - 2000) }, to: { x: mm(x), y: mm(y + 2000) }, startOffset: mm(1000), endOffset: mm(1000), ...extra } as Parameters<typeof building.beam>[1]); };
const column = (extra: object): Make => (ctx, level, x, y) => { building.column(ctx, { id: "member", level, at: { x: mm(x), y: mm(y) }, height: mm(3000), ...extra } as Parameters<typeof building.column>[1]); };
const steel = { classId: "struct.column_steel", columnMaterial: "steel" };
const members: [string, Make][] = [
  ["plain beam", beam({ width: mm(200), depth: mm(400) })],
  ["sloped plain beam", beam({ width: mm(200), depth: mm(400), endOffset: mm(2500) })],
  ["beam with its own outline", beam({ outline: H })],
  ["plain column", column({ width: mm(300), depth: mm(300) })],
  ["steel column with its own outline", column({ outline: H, ...steel })],
  ["catalogue steel column", column({ section: "W12X26", ...steel })],
];

it.each(members)("a %s 900 m away does not stop a clear 2 m slide", async (_name, make) => {
  const answer = await ask(await drawn((ctx, level) => make(ctx, level, 0, 900000)));
  expect(answer).toMatchObject({ state: "clear", unresolved: [], clearBeforeMm: 2000 });
});

it("a plain beam or column in the way is a contact, at the hand-worked distance", async () => {
  for (const [make, half] of [[beam({ width: mm(200), depth: mm(400) }), 100], [column({ width: mm(300), depth: mm(300) }), 150]] as const) {
    const answer = await ask(await drawn((ctx, level) => make(ctx, level, 1000, 0)));
    expect(answer).toMatchObject({ state: "blocked", unresolved: [] });
    expect(answer.contacts).toHaveLength(1);
    expect(answer.contacts[0]!.obstacleId).toBe("member");
    expect(answer.contacts[0]!.enterMm).toBeCloseTo(1000 - half - 50, 6);
    expect(answer.contacts[0]!.exitMm).toBeCloseTo(1000 + half + 50, 6);
  }
});

it("a sloped plain beam is judged on its slope, with its depth measured plumb", async () => {
  // Along x from 600 to 2600, top climbing 600 to 2600: the underside is 400 plumb below, so it passes 850 at x = 1250.
  const m = await drawn((ctx, level) => { building.beam(ctx, { id: "member", level, from: { x: mm(600), y: mm(0) }, to: { x: mm(2600), y: mm(0) }, startOffset: mm(600), endOffset: mm(2600), width: mm(200), depth: mm(400) }); });
  const [contact] = (await ask(m)).contacts;
  // The top reaches the cube's 750 underside at x = 750; the cube's leading face is 50 ahead of its centre.
  expect(contact!.enterMm).toBeCloseTo(700, 6);
  expect(contact!.exitMm).toBeCloseTo(1300, 6);
});

it("an outlined or catalogue member in the way names itself but never claims contact", async () => {
  for (const make of [beam({ outline: H }), column({ outline: H, ...steel }), column({ section: "W12X26", ...steel })]) {
    const answer = await ask(await drawn((ctx, level) => make(ctx, level, 1000, 0)));
    expect(answer).toMatchObject({ state: "not-proven", contacts: [], unresolved: ["member"] });
    expect(answer.clearBeforeMm).toBeGreaterThan(700);
    expect(answer.clearBeforeMm).toBeLessThan(950);
  }
});

it("a beam with no stated size, or a class this build does not know, still refuses", async () => {
  const unsized = await ask(await drawn((ctx, level) => beam({})(ctx, level, 0, 900000)));
  expect(unsized).toMatchObject({ state: "not-proven", clearBeforeMm: 0, unresolved: ["member"] });
  const m = await drawn((ctx, level) => beam({ width: mm(200), depth: mm(400) })(ctx, level, 0, 900000));
  const strange = { ...m, elements: { ...m.elements, member: { ...m.elements.member!, classId: "someone.elses_beam" } as BimElement } };
  expect(checkStraightMove(strange, { partId: "probe", kind: "slide", localAxis: [1, 0, 0], fromMm: 0, toMm: 2000 }, [])).toMatchObject({ state: "not-proven", unresolved: ["member"] });
});

it("changing a member's depth changes the fingerprint, so the earlier answer is stale", async () => {
  const at = async (depth: number) => ask(await drawn((ctx, level) => beam({ width: mm(200), depth: mm(depth) })(ctx, level, 0, 900000)));
  const first = await at(400), same = await at(400), deeper = await at(500);
  expect(isMoveAnswerCurrent(first, same)).toBe(true);
  expect(isMoveAnswerCurrent(first, deeper)).toBe(false);
});

const POST_TOP = 2400, EDGE_TOP = 3500, START = -500, STROKE = 1000;

const gauge = defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {
    step: { type: "choice", label: "Action", default: "build", choices: [{ value: "build", label: "Draw the bay once" }, { value: "check", label: "Recheck without edits" }] },
    depth: { type: "choice", label: "Edge beam depth", default: "900", choices: [{ value: "900", label: "900 mm" }, { value: "1000", label: "1000 mm" }] },
  },
  notes: { publicNote: "Invented inspection bay. Slide the gauge through the gap, then change the beam depth and ask again." },
  async run(ctx, { step, depth }) {
    if (step === "build") {
      const level = building.level(ctx, { name: "Level 1", elevation: mm(0) }), d = Number(depth);
      building.column(ctx, { id: "gauge-post", level, at: { x: mm(0), y: mm(0) }, width: mm(250), depth: mm(250), height: mm(POST_TOP), mark: "POST" });
      const edge = (id: string, y: number) => building.beam(ctx, { id, level, from: { x: mm(0), y: mm(0) }, to: { x: mm(150), y: mm(y) },
        startOffset: mm(EDGE_TOP), endOffset: mm(EDGE_TOP), width: mm(180), depth: mm(d), mark: "EDGE" });
      edge("gauge-edge-left", 3000); edge("gauge-edge-right", -3000);
      building.beam(ctx, { id: "gauge-brace", level, from: { x: mm(0), y: mm(0) }, to: { x: mm(2600), y: mm(0) },
        startOffset: mm(EDGE_TOP), endOffset: mm(EDGE_TOP + 900), width: mm(180), depth: mm(d), mark: "BRACE" });
      const body = parts.part("Inspection", { type: "Gauge block", category: "generic" });
      body.box({ length: mm(90), width: mm(110), height: mm(130) }, { base: mm(0) });
      ctx.edit({ type: "place_part", levelId: level, partId: "gauge-block", typeId: "gauge-block-type", mark: "GAUGE",
        position: { x: START, y: 0 }, offsetMm: POST_TOP + 15, partType: body.build() });
      ctx.label("Draw the inspection bay");
    }
    const slide = (from: number, to: number) => checks.move(ctx, { partId: "gauge-block", kind: "slide", localAxis: [1, 0, 0], from: mm(from), to: mm(to) });
    const say = (a: Awaited<ReturnType<typeof slide>>) => ({ state: a.state, firstContactMm: a.firstContactMm,
      contacts: a.contacts.map((c) => ({ id: c.obstacleId, enterMm: c.enterMm, exitMm: c.exitMm })),
      notJudged: a.unresolvedEvidence.map((u) => ({ id: u.obstacleId, reason: u.reason, fromMm: u.earliestPossibleMm })),
      // Same fingerprint: same question about the same shapes. A different one means an earlier answer is stale.
      fingerprint: a.basis.geometryKey.slice(-12) });
    ctx.report("Approach", say(await slide(0, STROKE)));
    ctx.report("Withdrawal", say(await slide(STROKE, 0)));
  },
});

it("runs the inspection gauge example: clear at 900, blocked both ways at 1000, brace met first on the way out", async () => {
  const run = async (depth: string) => {
    const out = await runScript(gauge, { slice: slice(empty()), scriptHash: "sha256:gauge", values: { step: "build", depth } });
    const model = applied(empty(), out), again = await runScript(gauge, { slice: slice(model), scriptHash: "sha256:gauge-again", values: { step: "check", depth } });
    expect(again.report).toEqual(out.report);
    return out.report!.map(r => r.value) as unknown as { state: string; contacts: { id: string; enterMm: number; exitMm: number }[]; notJudged: unknown[]; fingerprint: string }[];
  };
  const [inA, outA] = await run("900"), [inB, outB] = await run("1000");
  expect([inA, outA].map(a => [a!.state, a!.notJudged])).toEqual([["clear", []], ["clear", []]]);
  expect([inB!.state, outB!.state]).toEqual(["blocked", "blocked"]);
  expect(new Set(inB!.contacts.slice(0, 2).map(c => c.id))).toEqual(new Set(["gauge-edge-left", "gauge-edge-right"]));
  expect(outB!.contacts[0]!.id).toBe("gauge-brace");
  expect(inB!.fingerprint).not.toBe(inA!.fingerprint);
});

it("does not upgrade an outlined concrete column to certain contact just because its optional class is absent", async () => {
  const m = await drawn((ctx, level) => column({ outline: H })(ctx, level, 1000, 0));
  const member = m.elements.member!;
  if (member.kind !== "column") throw new Error("expected column");
  const { classId: _class, ...legacy } = member;
  expect(legacy.material).toBe("concrete");
  const answer = await ask({ ...m, elements: { ...m.elements, member: legacy } });
  expect(answer).toMatchObject({ state: "not-proven", contacts: [], unresolved: ["member"] });
});
