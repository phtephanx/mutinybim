/**
 * @jest-environment node
 *
 * Clearance zones and hosts in the coordination lint (workstream `spatial`):
 * clearance-intrusion fires on something solid inside a zone and stays quiet
 * when the zone is clear or only touched; floating-equipment reads a part's
 * stated host and curb first, says when the host is gone or moved, and the
 * drill (RTU on the linked roof with service clearance → a second unit moved
 * into it → the deck it stood on removed) shows in the per-edit lint block.
 */
import { ANALYTICAL_STAND_IN_KEY, builtinPartType, withUpgradePolicy, type ClearanceZone, type Slab } from "@permitzip/bim-kernel";
import { LintEngine, lintEdit, type LintBlock } from "../src";
import { config, engineFor, FT, IN, linkedBuilding, Model, ROOF_ELEVATION, rulesFired, SUPPLY } from "./fixtures";

const PANEL = builtinPartType("builtin:panelboard-225@1");
const SERVICE: ClearanceZone = { id: "service", name: "Service access", purpose: "service_access", face: "front", depth: 4 * FT };
const WORKING: ClearanceZone = { id: "working_space", name: "Working space", purpose: "working_space", face: "front", depth: 3 * FT, width: 30 * IN, height: 6.5 * FT, fromFloor: true };

const fired = (m: Model, rule: string, linked = [linkedBuilding()]) => rulesFired(m.head, linked).get(rule) ?? [];

function withServiceZone(m: Model): void {
  m.ok({ type: "set_part_clearances", id: "rtu-1", scope: "type", zones: [SERVICE] });
}

function placePanel(m: Model, at: { x: number; y: number }): void {
  if (!PANEL) throw new Error("starter library is missing the panelboard");
  m.ok({ type: "place_part", partId: "mdp-1", typeId: PANEL.id, partType: PANEL.definition, levelId: "lvl-1", position: at, offsetMm: 0, mark: "MDP-1" });
  m.ok({ type: "set_part_clearances", id: "mdp-1", scope: "instance", overrides: { working_space: { name: WORKING.name, purpose: "working_space", face: "front", depth: 3 * FT, width: 30 * IN, height: 6.5 * FT, fromFloor: true } } });
}

describe("clearance-intrusion on linked slopes", () => {
  // A closed slab rises four feet, crossing floor level halfway along Y.
  const w = 60 * FT, h = 40 * FT;
  const xyz = [-3, -2].flatMap(z => [[0, 0, z * FT], [w, 0, z * FT], [w, h, (z + 4) * FT], [0, h, (z + 4) * FT]]);
  const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
    .flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flatMap(i => xyz[i!]!));
  const ramp = (trianglesMm?: readonly number[], elevation = 0, top = 2 * FT) => {
    const link = linkedBuilding();
    return [{ ...link, elements: [{
      ...link.elements[elevation ? 1 : 0]!,
      box: [0, 0, elevation - 3 * FT, w, h, elevation + top] as const,
      trianglesMm: trianglesMm?.map((n, i) => i % 3 === 2 ? elevation + n : n),
    }] }];
  };

  it("clears a working space above the low end but catches the same slab uphill", () => {
    const m = new Model();
    placePanel(m, { x: 10 * FT, y: 10 * FT });
    expect(fired(m, "clearance-intrusion", ramp(faces))).toEqual([]);
    m.ok({ type: "move_elements", ids: ["mdp-1"], delta: { x: 0, y: 20 * FT } });
    // Near the uphill panel the surface is lower than the high end used by the bounds.
    const hits = fired(m, "clearance-intrusion", ramp(faces));
    expect(hits).toEqual([expect.stringMatching(/^Linked bounds overlap .*working space.* by .*Verify in section/)]);
  });

  it("retains the bounds finding for absent, open, invalid, duplicate or mismatched geometry", () => {
    const m = new Model();
    placePanel(m, { x: 10 * FT, y: 10 * FT });
    for (const link of [ramp(), ramp(faces.slice(9)), ramp([NaN, ...faces.slice(1)]),
      ramp([...faces, ...faces]), ramp(faces, 0, 3 * FT)]) {
      expect(fired(m, "clearance-intrusion", link)).toEqual([expect.stringMatching(/^Linked bounds overlap .*working space.*Verify in section/)]);
    }
  });

  it("keeps the review when a folded-back sheet has paired edges but no thickness", () => {
    const m = new Model();
    placePanel(m, { x: 10 * FT, y: 10 * FT });
    // The same face twice, then a double-sided quad with different diagonals.
    for (const indices of [[0, 1, 6, 6, 1, 0], [0, 1, 6, 0, 6, 7, 0, 7, 1, 1, 7, 6]]) {
      expect(fired(m, "clearance-intrusion", ramp(indices.flatMap(i => xyz[i]!))))
        .toEqual([expect.stringContaining("working space")]);
    }
  });

  it("checks a rooftop service zone above the local deck", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 20 * FT, y: 10 * FT });
    withServiceZone(m);
    expect(fired(m, "clearance-intrusion", ramp(undefined, ROOF_ELEVATION))).toEqual([expect.stringMatching(/^Linked bounds overlap .*service access/)]);
    expect(fired(m, "clearance-intrusion", ramp(faces, ROOF_ELEVATION))).toEqual([]);
  });
});

describe("clearance-intrusion", () => {
  it("counts the linked wall once at a panel, even with an analytical copy, and still checks real walls", () => {
    const x = 12 * FT;
    const linked = [{ ...linkedBuilding(), elements: [{
      globalId: "wall-1", name: "Architect's wall", ifcClass: "IFCWALL", kind: "wall" as const, storey: "Level 1",
      box: [x - 4 * IN, 0, 0, x + 4 * IN, 30 * FT, 12 * FT] as const,
    }] }];
    const panel = (standIn: boolean) => withUpgradePolicy(() => true, () => {
      const m = new Model();
      placePanel(m, { x: 10 * FT, y: 10 * FT });
      m.ok({
        type: "create_element", elementId: "wall", kind: "wall", levelId: "lvl-1",
        size: { thicknessMm: 8 * IN, heightMm: 12 * FT },
        placement: { kind: "line", start: { x, y: 0 }, end: { x, y: 30 * FT } },
        ...(standIn ? { values: { [ANALYTICAL_STAND_IN_KEY]: true } } : {}),
      });
      return m;
    });
    const shell = panel(true);
    expect(fired(shell, "clearance-intrusion", linked)).toEqual([expect.stringContaining("Architect's wall (linked)")]);
    expect(fired(shell, "clearance-intrusion", [])).toEqual([]);
    expect(fired(panel(false), "clearance-intrusion", [])).toEqual([expect.stringContaining("working space")]);
  });

  it("a second rooftop unit inside the first one's service access is flagged, by name and depth", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 20 * FT, y: 20 * FT });
    withServiceZone(m);
    m.placeRtu("rtu-2", { x: 25 * FT, y: 20 * FT });
    const hits = fired(m, "clearance-intrusion");
    expect(hits.some((h) => /^RTU-2 is \d+'-[\d \/]+" into RTU-1's service access \(4'-0" front\)$/.test(h))).toBe(true);
  });

  it("near miss: the same unit beyond the zone, and zones may overlap each other", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 20 * FT, y: 20 * FT });
    withServiceZone(m);
    m.placeRtu("rtu-2", { x: 40 * FT, y: 20 * FT });
    expect(fired(m, "clearance-intrusion")).toEqual([]);
  });

  it("a duct through MDP-1's NEC 110.26 working space is an error; one above 6'-6\" is not", () => {
    const m = new Model();
    placePanel(m, { x: 10 * FT, y: 10 * FT });
    m.duct("sa", SUPPLY, [[0, 10], [30, 10]], 4);
    const e = engineFor(m.head, [linkedBuilding()]);
    const hit = e.check({ config: config({ ruleset: "issue" }) }).find((f) => f.rule === "clearance-intrusion");
    expect(hit?.severity).toBe("error");
    expect(hit?.message).toMatch(/Supply Air 1 .* into MDP-1's working space \(3'-0" front\)/);

    const high = new Model();
    placePanel(high, { x: 10 * FT, y: 10 * FT });
    high.duct("sa", SUPPLY, [[0, 10], [30, 10]], 8.5);
    expect(fired(high, "clearance-intrusion")).toEqual([]);
  });

  it("says why it can't run on a model with no clearance zones", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 20 * FT, y: 20 * FT });
    const row = engineFor(m.head).availability(config({ ruleset: "issue" })).find((r) => r.rule === "clearance-intrusion");
    expect(row?.available).toBe(false);
    withServiceZone(m);
    expect(engineFor(m.head).availability(config({ ruleset: "issue" })).find((r) => r.rule === "clearance-intrusion")?.available).toBe(true);
  });
});

describe("floating-equipment with a stated host", () => {
  const roofHost = { kind: "linked" as const, referenceId: "linked-arch-v3", globalId: "2Fq-roof-slab", name: "ROOF", surface: "roof" as const, topMm: ROOF_ELEVATION };

  it("a unit on a 14 in. curb on the linked roof is seated, not floating", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT });
    m.ok({ type: "set_part_host", ids: ["rtu-1"], host: roofHost, curbMm: 14 * IN });
    expect(fired(m, "floating-equipment")).toEqual([]);
  });

  it("raised above its curb, it floats and the fix names its host", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT });
    m.ok({ type: "set_part_host", ids: ["rtu-1"], host: roofHost, curbMm: 14 * IN });
    m.ok({ type: "move_elements", ids: ["rtu-1"], delta: { x: 0, y: 0 }, dzMm: 1 * FT });
    expect(fired(m, "floating-equipment")).toEqual([`RTU-1 is 1'-0" above ROOF (linked) on a 1'-2" curb`]);
  });

  // The top falls 1 ft across 40 ft. Its high edge stays put even as the slope changes.
  function ramp(drop: number, extra: number[] = []) {
    const link = linkedBuilding();
    const hi = ROOF_ELEVATION, lo = hi - drop, w = 60 * FT, h = 40 * FT;
    const trianglesMm = [
      0, 0, hi, w, 0, hi, 0, h, lo,
      w, h, lo, 0, h, lo, w, 0, hi,
      0, 0, hi - FT, 0, h, lo - FT, w, 0, hi - FT,
      w, h, lo - FT, w, 0, hi - FT, 0, h, lo - FT,
      0, 0, hi, w, 0, hi, 0, 0, hi - FT,
      ...extra,
    ];
    return [{ ...link, elements: link.elements.map(e => e.globalId === roofHost.globalId
      ? { ...e, box: [0, 0, lo - FT, w, h, hi] as const, trianglesMm } : e) }];
  }

  it("checks both trades at their own seat on one linked roof, including the shared triangle edge", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 30 * FT, y: 20 * FT });
    placePanel(m, { x: 50 * FT, y: 30 * FT });
    m.ok({ type: "set_part_host", ids: ["rtu-1"], host: { ...roofHost, topMm: ROOF_ELEVATION - 6 * IN }, curbMm: 4 * IN });
    m.ok({ type: "set_part_host", ids: ["mdp-1"], host: { ...roofHost, topMm: ROOF_ELEVATION - 9 * IN }, curbMm: 2 * IN });
    expect(fired(m, "floating-equipment", ramp(FT))).toEqual([]);
    expect(fired(m, "floating-equipment", ramp(2 * FT))).toEqual(expect.arrayContaining([
      expect.stringContaining("moved down 0'-6\" since RTU-1"),
      expect.stringContaining("moved down 0'-9\" since MDP-1"),
    ]));
    m.ok({ type: "move_elements", ids: ["rtu-1"], delta: { x: 0, y: 0 }, dzMm: FT });
    expect(fired(m, "floating-equipment", ramp(FT))).toEqual([expect.stringContaining("RTU-1 is 1'-0\" above")]);
  });

  it("keeps the stated link across a version change and never guesses between duplicate host IDs", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 30 * FT, y: 20 * FT });
    m.ok({ type: "set_part_host", ids: ["rtu-1"], host: { ...roofHost, topMm: ROOF_ELEVATION - 6 * IN } });
    const old = ramp(FT)[0]!, current = ramp(2 * FT)[0]!;
    const next = { ...current, linkId: roofHost.referenceId, modelId: "linked-arch-v4" };
    expect(fired(m, "floating-equipment", [next])).toEqual([expect.stringContaining("moved down 0'-6\"")]);
    const matching = old.elements.find(e => e.globalId === roofHost.globalId)!;
    for (const elements of [[matching, ...current.elements], [...current.elements, matching]]) {
      expect(fired(m, "floating-equipment", [{ ...current, elements }])).toEqual([expect.stringContaining("more than one")]);
    }
  });

  it("requires a unique placement for legacy model IDs and prefers an explicit link", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 30 * FT, y: 20 * FT });
    const north = { ...ramp(FT)[0]!, linkId: "north" };
    const south = { ...ramp(2 * FT)[0]!, linkId: "south" };
    const host = { ...roofHost, topMm: ROOF_ELEVATION - 6 * IN };
    m.ok({ type: "set_part_host", ids: ["rtu-1"], host });
    for (const links of [[north, south], [south, north]]) {
      expect(fired(m, "floating-equipment", links)).toEqual([expect.stringContaining("more than one linked placement")]);
    }
    m.ok({ type: "set_part_host", ids: ["rtu-1"], host: { ...host, referenceId: "south" } });
    expect(fired(m, "floating-equipment", [north, south])).toEqual([expect.stringContaining("moved down 0'-6\"")]);
  });

  it("keeps bounds review for an invalid face set or a seat outside the supplied triangles", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 30 * FT, y: 20 * FT });
    m.ok({ type: "set_part_host", ids: ["rtu-1"], host: { ...roofHost, topMm: ROOF_ELEVATION - 6 * IN } });
    expect(fired(m, "floating-equipment", ramp(FT, Array(9).fill(0)))[0]).toContain("moved up");
    m.ok({ type: "move_elements", ids: ["rtu-1"], delta: { x: 50 * FT, y: 0 } });
    expect(fired(m, "floating-equipment", ramp(FT))[0]).toContain("moved up");
  });

  it("the architect raised the roof since: says the host moved", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT });
    m.ok({ type: "set_part_host", ids: ["rtu-1"], host: { ...roofHost, topMm: ROOF_ELEVATION - 6 * IN } });
    expect(fired(m, "floating-equipment")[0]).toMatch(/^ROOF \(linked\) moved up 0'-6" since RTU-1 was stood on it/);
  });
});

describe("the drill, through the per-edit lint block", () => {
  function edit(engine: LintEngine, m: Model, apply: () => string[]): LintBlock {
    const before = m.head;
    const changed = apply();
    // No time budget: these check what the lint finds, not how fast the machine is.
    return lintEdit(engine, { before, after: m.head, changedIds: changed, options: { config: config() }, budgetMs: Number.POSITIVE_INFINITY });
  }

  it("RTU on a deck over the linked roof with service clearance → a second unit moved into it → the deck removed", () => {
    const m = new Model();
    const deckTop = ROOF_ELEVATION + 2 * FT;
    m.ok({ type: "create_level", levelId: "lvl-deck", name: "MECH DECK", elevationMm: deckTop });
    const deck: Slab = { id: "deck-1" as Slab["id"], kind: "slab", version: 0, authoredRev: {}, partition: { level: "MECH DECK", zone: "Z1", discipline: "architecture" }, outline: [{ x: 10 * FT, y: 10 * FT }, { x: 50 * FT, y: 10 * FT }, { x: 50 * FT, y: 30 * FT }, { x: 10 * FT, y: 30 * FT }], thickness: 6 * IN };
    m.put(deck);
    const engine = new LintEngine();
    engine.build(m.head, [linkedBuilding()]);

    const placed = edit(engine, m, () => m.placeRtu("rtu-1", { x: 20 * FT, y: 20 * FT }, 0, "lvl-deck"));
    edit(engine, m, () => m.ok({ type: "set_part_host", ids: ["rtu-1"], host: { kind: "slab", elementId: "deck-1" }, curbMm: 14 * IN }));
    edit(engine, m, () => m.ok({ type: "set_part_clearances", id: "rtu-1", scope: "type", zones: [SERVICE] }));
    expect(placed.new.map((f) => f.rule)).not.toContain("outside-building");

    edit(engine, m, () => m.placeRtu("rtu-2", { x: 40 * FT, y: 20 * FT }, 14 * IN, "lvl-deck"));
    const moved = edit(engine, m, () => m.ok({ type: "move_elements", ids: ["rtu-2"], delta: { x: -15 * FT, y: 0 } }));
    expect(moved.new.map((f) => f.rule)).toContain("clearance-intrusion");
    expect(moved.new.find((f) => f.rule === "clearance-intrusion")?.msg).toMatch(/RTU-2 is .* into RTU-1's service access/);

    const removed = edit(engine, m, () => m.ok({ type: "delete_elements", ids: ["deck-1"], policy: "refuse" }));
    expect(removed.new.find((f) => f.rule === "floating-equipment" && f.ids.includes("rtu-1"))?.msg).toBe("RTU-1 has nothing under it: its host slab deck-1 (deleted) is gone");
  });
});
