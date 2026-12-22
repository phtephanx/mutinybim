/**
 * @jest-environment node
 *
 * Showcase P-109: the door clearance check on the Showcase model itself. The drain stack in front of the exterior
 * entry door is an error, the sink in the interior door's swing a warning, and the pipe above the head and the sink
 * beside the door are clear. The sheet's note says what the check reports; this holds the note to the model.
 */
import { buildViewScene, componentPlanOutline, executeCommand, validateModel, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { DOOR_CLEARANCE_RULE, DOOR_CLEARANCE_RULES, EXTERIOR_DOOR_LANDING_RULE } from "@permitzip/bim-pack-architecture";
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";
import { DOOR_CLEARANCE_ENTRY, DOOR_CLEARANCE_IDS, DOOR_CLEARANCE_INTERIOR, DOOR_CLEARANCE_SHEET, DOOR_CLEARANCE_CABINET_TYPE, DOOR_CLEARANCE_SYSTEM, DOOR_CLEARANCE_VIEW } from "../src/seed/showcase-door-clearance";

describe("Showcase P-109: pipes and fixtures in front of doors", () => {
  let m: ModelState;
  let found: Finding[];
  let all: Finding[];
  beforeAll(() => {
    installFirstPartyAddOns();
    m = createShowcaseDemoModel();
    const engine = new LintEngine();
    engine.build(m);
    all = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } });
    found = all.filter((f) => DOOR_CLEARANCE_RULES.includes(f.rule));
  });
  const on = (id: string) => found.filter((f) => f.elementIds.includes(id));

  it("reports the drain stack in the exterior entry door's landing as an error, citing IRC R311.3", () => {
    const stack = on(DOOR_CLEARANCE_IDS.stack);
    expect(stack).toHaveLength(1);
    expect(stack[0]).toMatchObject({ rule: EXTERIOR_DOOR_LANDING_RULE, severity: "error" });
    expect(stack[0]!.elementIds).toContain(DOOR_CLEARANCE_ENTRY);
    expect(stack[0]!.message).toMatch(/^Door P109-1 \(exterior\): .* is in its leaf swing and landing below the head \(clear floor: IRC R311\.3\/VRC 36 in\.\)$/);
    // No hard clash with the door or its wall: the gap this check closes.
    expect(all.filter((f) => f.rule === "clash-hard" && f.elementIds.includes(DOOR_CLEARANCE_IDS.stack))).toEqual([]);
  });

  it("reports the beam in the opposite landing as a separate exterior error", () => {
    // Try a beam on a copy of P-109 so this clearance case adds no framing to the building's gravity model.
    const entry = m.elements[DOOR_CLEARANCE_ENTRY];
    if (entry?.kind !== "opening") throw new Error("Missing P-109 entry");
    const { x, y } = entry.position;
    const beam = "trial-low-beam";
    const trial = withUpgradePolicy(() => true, () => executeCommand(m, {
      type: "create_element", elementId: beam, levelId: "L1", kind: "beam", classId: "struct.beam",
      placement: { kind: "line", start: { x: x - 914, y: y - 533 }, end: { x: x + 914, y: y - 533 } },
      baseOffsetMm: 914, size: { widthMm: 102, depthMm: 102 },
    }));
    if (!trial.ok) throw new Error(trial.error.message);
    const engine = new LintEngine();
    engine.build(trial.model);
    const hits = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" }, onlyRules: DOOR_CLEARANCE_RULES });
    expect(m.elements[beam]).toBeUndefined();
    expect(hits.filter(f => f.elementIds.includes(beam))).toEqual([expect.objectContaining({
      rule: EXTERIOR_DOOR_LANDING_RULE, severity: "error",
      elementIds: expect.arrayContaining([DOOR_CLEARANCE_ENTRY, beam]),
      message: expect.stringContaining("is in its landing below the head"),
    })]);
  });

  it("reports the sink in the interior door's leaf swing as a warning", () => {
    const sink = on(DOOR_CLEARANCE_IDS.sinkInSwing);
    expect(sink).toHaveLength(1);
    expect(sink[0]).toMatchObject({ rule: DOOR_CLEARANCE_RULE, severity: "warning" });
    expect(sink[0]!.elementIds).toContain(DOOR_CLEARANCE_INTERIOR);
    expect(sink[0]!.message).toMatch(/Door P109-2: ".*P109-C2" is in its leaf swing and landing below the head/);
  });

  // What the check finds in the rest of the Showcase on its first run: real items in door landings (a transformer, two
  // disconnects hung in a doorway, a server rack, a table, vanity corners, a bollard). A ratchet: this list may only shrink
  // as the Showcase is fixed. A new entry is a new obstruction (or a regression in the rule).
  const KNOWN: readonly (readonly [string, string])[] = [
    ["d-101", "t-1"], ["d-102", "sd-1e"], ["d-102", "sd-2d"], ["d-103", "vanity-l1"], ["d-106", "tbl-studio-4"],
    ["d-203", "vanity-l2"], ["d-dh-103", "site-bol-4"], ["d-dh-106", "dc-rack-dh2-F1"],
  ];
  it("reports nothing else on the Showcase beyond the known obstructions", () => {
    const others = found.filter((f) => !/P109-/.test(f.message)).map((f) => [...f.elementIds].sort().join(" + "));
    const known = KNOWN.map((pair) => [...pair].sort().join(" + "));
    expect(others.filter((pair) => !known.includes(pair))).toEqual([]);
    // Wall-mounted items allowed as protruding objects (a dimmer beside D201) and a wall light above 80 in. are not among them.
    expect(found.some((f) => f.elementIds.includes("sw-e1") || f.elementIds.includes("lt-dh-ext-3"))).toBe(false);
  });

  it("leaves the pipe above the head and the sink beside the door alone", () => {
    expect(on(DOOR_CLEARANCE_IDS.overhead)).toEqual([]);
    expect(on(DOOR_CLEARANCE_IDS.sinkBeside)).toEqual([]);
  });

  it("draws both checked cabinets on the plan and tags them by mark", () => {
    const { scene } = buildViewScene(m, DOOR_CLEARANCE_VIEW);
    const texts = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    for (const [id, mark] of [[DOOR_CLEARANCE_IDS.sinkBeside, "P109-C1"], [DOOR_CLEARANCE_IDS.sinkInSwing, "P109-C2"]] as const) {
      // A part with a body, so the IFC export writes one and the check reads its height; no fixture schedule lists it.
      expect(m.elements[id]).toMatchObject({ kind: "part", mark, typeId: DOOR_CLEARANCE_CABINET_TYPE });
      expect(texts.some((t) => t.includes(mark))).toBe(true);
    }
  });

  it("rotates the footprint about the component insertion point", () => {
    const corners = componentPlanOutline({ position: { x: 10, y: 20 }, size: { x: 8, y: 2 }, rotationDeg: 90 });
    expect(corners.map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual([[11, 16], [11, 24], [9, 24], [9, 16]]);
  });

  it("puts the plan and its note on sheet P-109, and the demo adds no model problems", () => {
    const sheet = m.elements[DOOR_CLEARANCE_SHEET];
    expect(sheet).toMatchObject({ kind: "sheet", number: "P-109" });
    const viewports = Object.values(m.elements).filter((e) => e.kind === "viewport" && (e as { sheetId?: string }).sheetId === DOOR_CLEARANCE_SHEET);
    expect(viewports.map((v) => (v as { viewId?: string }).viewId)).toEqual([DOOR_CLEARANCE_VIEW]);
    // The demo stack keeps out of the P-102 DWV riser and isometric, and has its base cleanout (no plumbing finding of its own).
    for (const id of ["view-plumb-riser-dwv", "view-plumb-iso"]) {
      const view = m.elements[id];
      if (view?.kind === "view") expect(view.props?.diagram?.hints?.hidden).toContain(DOOR_CLEARANCE_SYSTEM);
    }
    expect(all.filter((f) => f.rule === "cleanout-required-missing" && f.elementIds.includes(DOOR_CLEARANCE_SYSTEM))).toEqual([]);
    const issues = validateModel(m).filter((i) => i.elementIds?.some((id) => String(id).startsWith("p109-")));
    expect(issues).toEqual([]);
  });
});
