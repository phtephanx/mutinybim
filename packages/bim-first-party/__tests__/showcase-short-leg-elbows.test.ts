/**
 * @jest-environment node
 *
 * Showcase M-209: four short duct jogs, each on the gentlest elbow that fits
 * its leg, as the route's own refusal names it. A round outside-air jog used
 * to be offered an unvaned mitred elbow as soon as its r/D 1.5 gored elbows
 * didn't fit; now a smooth elbow at r/D 1 or 0.75 comes first, rectangular
 * supply takes r/W 0.75 then turning vanes, and the unvaned mitred elbow is a
 * last resort that says so.
 */
import { planCommit, storedViewportOverhangs, validateModel, type Command, type ModelState, type RunFitting } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { SHORT_LEG_GROUP, SHORT_LEG_JOGS, SHORT_LEG_OA_SYSTEM, SHORT_LEG_SA_SYSTEM, SHORT_LEG_SHEET, SHORT_LEG_VIEW, SHORT_LEG_VIEWPORT, shortLegJogRoute } from "../src/seed/showcase-short-leg-elbows";

function refusal(model: ModelState, command: Command): string {
  const d = planCommit(model, [], { idempotencyKey: `m209-${command.type}-${Math.random()}`, baseRevision: model.revision, actor: { id: "priya", name: "Priya", kind: "human" }, command }, () => "2026-12-17T00:00:00.000Z");
  if (d.ok) throw new Error(`${command.type} was expected to be refused`);
  return d.error.message;
}

describe("Showcase M-209: short duct legs take the gentlest elbow that fits", () => {
  let m: ModelState;
  beforeAll(() => {
    m = createShowcaseDemoModel();
  });
  const elbowsOf = (prefix: string): RunFitting[] =>
    Object.values(m.elements).filter((el): el is RunFitting => el.kind === "run_fitting" && el.id.startsWith(`${prefix}-f`) && el.fittingType === "elbow");

  it.each(SHORT_LEG_JOGS.map((jog) => [jog.prefix, jog] as const))("%s is on the elbow its refusal names, never an unvaned mitred one", (_name, jog) => {
    const elbows = elbowsOf(jog.prefix);
    expect(elbows).toHaveLength(2);
    for (const f of elbows) {
      expect(f.family).toBe(jog.elbow.family);
      if (jog.elbow.params) expect(f.params).toMatchObject(jog.elbow.params);
    }
    // Moved clear of this jog, the same route on the system's default elbows is refused, naming exactly that elbow.
    const without: ModelState = { ...m, elements: Object.fromEntries(Object.entries(m.elements).filter(([id]) => !id.startsWith(`${jog.prefix}-`))) };
    const words = refusal(without, { ...shortLegJogRoute(jog, false), idPrefix: `${jog.prefix}-retry` });
    const named = jog.elbow.params
      ? `fittings: { ${jog.slot}: { family: "${jog.elbow.family}", params: { r_over_w: ${jog.elbow.params.r_over_w} } } }`
      : `fittings: { ${jog.slot}: { family: "${jog.elbow.family}" } }`;
    expect(words).toContain(`${named} (`);
    expect(words).not.toContain("duct.elbow.mitred ");
    expect(words).not.toMatch(/last resort/);
  });

  it("the round jog on a 12 in. leg names the unvaned mitred elbow only as a last resort, with why", () => {
    const [round] = SHORT_LEG_JOGS;
    if (!round) throw new Error("jog A");
    const words = refusal(m, { ...shortLegJogRoute({ ...round, legIn: 12, at: { x: round.at.x, y: round.at.y + 4 * 304.8 } }, false), idPrefix: "m209-oa-tight" });
    expect(words).toContain(`fittings: { elbow_round: { family: "duct.elbow.mitred" } } (Mitred elbow, no vanes) leaves room, but only as a last resort: an unvaned mitred elbow can have high pressure loss at 90°`);
  });

  it("is on sheet M-209 in its own view, inside the drawing area and hidden everywhere else", () => {
    expect(m.elements[SHORT_LEG_SHEET]).toMatchObject({ kind: "sheet", number: "M-209" });
    expect(m.elements[SHORT_LEG_VIEWPORT]).toMatchObject({ kind: "viewport", sheetId: SHORT_LEG_SHEET, viewId: SHORT_LEG_VIEW });
    expect(storedViewportOverhangs(m, [SHORT_LEG_VIEWPORT])).toEqual([]);
    const air = m.elements["view-diag-air"];
    expect(air?.kind === "view" && air.props?.diagram?.hints?.hidden).toEqual(expect.arrayContaining([SHORT_LEG_OA_SYSTEM, SHORT_LEG_SA_SYSTEM]));
    const pieces = Object.values(m.elements).filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && (el.systemId === SHORT_LEG_OA_SYSTEM || el.systemId === SHORT_LEG_SA_SYSTEM));
    expect(pieces.length).toBe(SHORT_LEG_JOGS.length * 5);
    for (const el of pieces) expect("groupId" in el && el.groupId).toBe(SHORT_LEG_GROUP);
  });

  it("leaves no finding on its own pieces", () => {
    const ids = new Set(Object.values(m.elements).filter((el) => el.id.startsWith("m209-")).map((el) => el.id as string));
    expect(validateModel(m).filter((issue) => issue.elementIds.some((id) => ids.has(id)))).toEqual([]);
  });
});
