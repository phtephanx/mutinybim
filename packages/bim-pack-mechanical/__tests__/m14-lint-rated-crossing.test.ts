/**
 * @jest-environment node
 *
 * Round 14 lane M14 step 1: the Checklist's lint findings for Mechanical's
 * route rules. A supply duct across a 1-hour wall with no damper there is a
 * `duct-rated-crossing` finding that selects the duct and the wall and
 * offers Fix (place a fire damper); a ceiling step above the duct is a
 * `duct-ceiling-clearance` finding. Findings come from the pieces in the
 * edit's scope only: a scope away from the duct reports nothing. Placing the
 * damper clears the crossing finding.
 *
 * Fails on round 13's code: Mechanical had no route lint rules
 * (`lint/route-crossings.ts` didn't exist).
 */
import { FIRE_RESISTANCE_KEY } from "@permitzip/bim-pack-architecture";
import { asElementId, lineJoinsOf, type PartInstance } from "@permitzip/bim-kernel";
import { checkRouteSpan, routeFinishPlan } from "@permitzip/bim-kernel/rated-routes";
import { withPackSet } from "@permitzip/bim-kernel/packs";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { DUCT_CEILING_CLEARANCE_RULE_ID, DUCT_RATED_CROSSING_RULE_ID, routeCrossingRules } from "../src/lint/route-crossings";
import { M14_SET, ratedWalls, routeSupply, segmentIds, withDamperType } from "./m14-fixtures";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";

describe("m14 lint: rated crossings and ceiling clearance on touched ducts", () => {
  it("flags the crossing with Select (duct + wall) and Fix; a scope away from the duct says nothing; the damper clears it", () => {
    withPackSet(M14_SET, () => {
      const m = new Log(withDamperType(ratedWalls("m14-lint").head, "t-fd", "fire_smoke"));
      const routed = m.ok(routeSupply("run-l"));
      const seg = segmentIds(m.head, routed.elements.map((e) => e.id))[0];
      if (!seg) throw new Error("no segment");
      const engine = new LintEngine(routeCrossingRules);
      engine.build(m.head);
      const found = engine.check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.rule === DUCT_RATED_CROSSING_RULE_ID);
      expect(found.map((f) => [f.elementIds.includes(seg), f.elementIds.includes("corridor") || f.elementIds.includes("smoke")])).toEqual([
        [true, true],
        [true, true],
      ]);
      expect(found.map((f) => f.message).sort()).toEqual([expect.stringMatching(/^1-hour wall .*: a fire damper goes here$/), expect.stringMatching(/^Smoke barrier wall .*: a smoke damper goes here$/)]);
      expect(found.every((f) => f.fix?.tool === "bim_place_part" && /damper/.test(f.fix.hint))).toBe(true);
      expect(found.find((f) => f.elementIds.includes("corridor"))?.at).toMatchObject({ level: "Level 1", x_ft: expect.closeTo(9.84, 1), y_ft: 0 });

      // Touched spans only: a scope far from the duct runs nothing on it.
      const far = engine.run({ box: { min: { x: 50_000, y: 50_000, z: 0 }, max: { x: 51_000, y: 51_000, z: 3000 } }, documents: [], changed: [] }, { config: DEFAULT_LINT_CONFIG });
      expect(far.filter((f) => f.rule === DUCT_RATED_CROSSING_RULE_ID)).toEqual([]);

      // A fire/smoke damper at each crossing clears both.
      m.ok({ type: "place_part", partId: "fd-1", typeId: "t-fd", levelId: "L1", position: { x: 3000, y: 0 }, offsetMm: 3048 });
      m.ok({ type: "place_part", partId: "fd-2", typeId: "t-fd", levelId: "L1", position: { x: 5000, y: 0 }, offsetMm: 3048 });
      const cleared = new LintEngine(routeCrossingRules);
      cleared.build(m.head);
      expect(cleared.check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.rule === DUCT_RATED_CROSSING_RULE_ID)).toEqual([]);
    });
  });

  it.each([
    { arrangement: "parallel", y: 450, elevationMm: 3048 },
    { arrangement: "stacked", y: 0, elevationMm: 2500 },
  ])("keeps both crossings on the unprotected $arrangement duct", ({ y, elevationMm }) => {
    withPackSet(M14_SET, () => {
      const m = new Log(withDamperType(ratedWalls().head, "t-fsd", "fire_smoke"));
      m.ok(routeSupply("protected"));
      const route = routeSupply("second");
      const added = m.ok({ ...route, elevationMm, points: route.points.map(p => ({ ...p, y })) });
      const [second] = segmentIds(m.head, added.elements.map(e => e.id));
      if (!second) throw new Error("Missing second duct");
      const findings = () => {
        const engine = new LintEngine(routeCrossingRules);
        engine.build(m.head);
        return engine.check({ config: DEFAULT_LINT_CONFIG }).filter(f => f.rule === DUCT_RATED_CROSSING_RULE_ID);
      };
      const protect = (prefix: string, y: number, offsetMm: number) => {
        for (const x of [3000, 5000]) {
          m.ok({ type: "place_part", partId: prefix + x, typeId: "t-fsd", levelId: "L1", position: { x, y }, offsetMm });
        }
      };
      protect("first-", 0, 3048);
      expect(findings().map(f => [...f.elementIds].sort()).sort()).toEqual([
        [second, "corridor"].sort(), [second, "smoke"].sort(),
      ].sort());
      protect("second-", y, elevationMm);
      expect(findings()).toEqual([]);
    });
  });

  it("respects explicit host and run associations even for coincident insertion points", () => {
    withPackSet(M14_SET, () => {
      const m = new Log(withDamperType(ratedWalls().head, "t-fsd", "fire_smoke"));
      const segment = (prefix: string, elevationMm: number) => {
        const added = m.ok({ ...routeSupply(prefix), elevationMm });
        const [id] = segmentIds(m.head, added.elements.map(e => e.id));
        if (!id) throw new Error("Missing duct");
        return asElementId(id);
      };
      const lower = segment("lower", 2400);
      const upper = segment("upper", 2800);
      m.ok({ type: "place_part", partId: "test-fd", typeId: "t-fsd", levelId: "L1", position: { x: 3000, y: 0 }, offsetMm: 2400 });
      const part = m.head.elements["test-fd"];
      if (part?.kind !== "part") throw new Error("Missing damper");
      const needsFire = (patch: Partial<PartInstance>) => {
        const model = { ...m.head, elements: { ...m.head.elements, [part.id]: { ...part, ...patch } } };
        return routeFinishPlan(model, [lower], "verify").placed.some(hit => hit.hostId === "corridor");
      };
      expect(needsFire({ supportedRunId: lower })).toBe(false);
      expect(needsFire({ supportedRunId: upper })).toBe(true);
      expect(needsFire({ links: { in: { elementId: upper, port: "end" } } })).toBe(true);
      expect(needsFire({ host: { kind: "wall_face", elementId: "smoke", stationMm: 2000, side: 1 } })).toBe(true);
      expect(needsFire({ planned: {} })).toBe(true);
    });
  });

  it.each([
    { site: "first wall", x: 3000, smokeX: 3500, levelId: "L1", offsetMm: 3048, needed: ["smoke"] },
    { site: "second wall", x: 3500, smokeX: 3500, levelId: "L1", offsetMm: 3048, needed: ["corridor"] },
    { site: "both walls touched, even off centre", x: 3190, smokeX: 3400, levelId: "L1", offsetMm: 3048, needed: ["corridor", "smoke"] },
    { site: "same height from above", x: 3000, smokeX: 3500, levelId: "L2", offsetMm: -952, needed: ["smoke"] },
    { site: "equal offset at the wrong height", x: 3000, smokeX: 3500, levelId: "L2", offsetMm: 3048, needed: ["corridor", "smoke"] },
    { site: "one wall at search limit", x: 3600, smokeX: 5000, levelId: "L1", offsetMm: 3048, needed: ["smoke"] },
  ])("attributes a single damper in preview, Finish and Checklist: $site", ({ x, smokeX, levelId, offsetMm, needed }) => {
    withPackSet(M14_SET, () => {
      const m = new Log(withDamperType(ratedWalls("damper", smokeX).head, "t-fsd", "fire_smoke"));
      m.ok({ type: "place_part", partId: "fsd", typeId: "t-fsd", levelId, position: { x, y: 0 }, offsetMm });
      const route = routeSupply("air");
      const preview = checkRouteSpan(m.head, { kind: "run_segment", serviceId: "supply_air", levelId: "L1",
        start: route.points[0], end: route.points[1], bottomMm: 2921, topMm: 3175, widthMm: route.size.width });
      if ("refused" in preview) throw new Error(preview.refused);
      expect(preview.map(hit => hit.hostId)).toEqual(needed);
      const added = m.ok(route);
      const ids = segmentIds(m.head, added.elements.map(e => e.id));
      expect(routeFinishPlan(m.head, ids, "check").placed.map(hit => hit.hostId)).toEqual(needed);
      const engine = new LintEngine(routeCrossingRules);
      engine.build(m.head);
      const findings = engine.check({ config: DEFAULT_LINT_CONFIG }).filter(f => f.rule === DUCT_RATED_CROSSING_RULE_ID);
      expect(findings.map(f => f.elementIds.find(id => id === "corridor" || id === "smoke")).sort()).toEqual(needed);
    });
  });

  it("leaves the attribution open when a competing short wall folds across its own miter", () => {
    withPackSet(M14_SET, () => {
      const m = new Log(withDamperType(ratedWalls("folded").head, "t-fsd", "fire_smoke"));
      const wall = (elementId: string, x: number, y: number, endX: number, endY: number) => m.ok({
        type: "create_element", kind: "wall", elementId, levelId: "L1", size: { heightMm: 3500, thicknessMm: 200 },
        placement: { kind: "line", start: { x, y }, end: { x: endX, y: endY } },
        ...(elementId === "short" ? { values: { [FIRE_RESISTANCE_KEY]: 1 } } : {}),
      });
      wall("short", 3500, -60, 3500, 60);
      wall("first", 3500, -60, 4200, -60);
      wall("last", 3500, 60, 4200, 60);
      expect(lineJoinsOf(m.head.elements, "short")?.faces).toMatchObject({ startRight: 100, endRight: 20 });
      m.ok({ type: "place_part", partId: "fsd", typeId: "t-fsd", levelId: "L1", position: { x: 3000, y: 0 }, offsetMm: 3048 });
      const added = m.ok(routeSupply("air"));
      const ids = segmentIds(m.head, added.elements.map(e => e.id));
      expect(routeFinishPlan(m.head, ids, "check").placed.map(hit => hit.hostId)).toEqual(["corridor", "short", "smoke"]);
    });
  });

  it("honors an explicit host when an unhosted body could serve either wall", () => {
    withPackSet(M14_SET, () => {
      const m = new Log(withDamperType(ratedWalls("hosted", 3400).head, "t-fsd", "fire_smoke"));
      m.ok({ type: "place_part", partId: "fsd", typeId: "t-fsd", levelId: "L1", position: { x: 3190, y: 0 }, offsetMm: 3048 });
      const added = m.ok(routeSupply("air"));
      const ids = segmentIds(m.head, added.elements.map(e => e.id));
      const fsd = m.head.elements.fsd;
      if (fsd?.kind !== "part") throw new Error("Missing damper");
      const host = { kind: "wall_face", elementId: asElementId("smoke"), stationMm: 2000, side: 1 } as const;
      const model = { ...m.head, elements: { ...m.head.elements, fsd: { ...fsd, host } } };
      expect(routeFinishPlan(model, ids, "check").placed.map(hit => hit.hostId)).toEqual(["corridor"]);
    });
  });

  it.each([1, -1])("checks and places at each wall's own height on a duct with slope sign %i", (sign) => {
    withPackSet(M14_SET, () => {
      const m = new Log(withDamperType(ratedWalls().head, "t-fsd", "fire_smoke"));
      const routed = m.ok(routeSupply("inclined"));
      const [id] = segmentIds(m.head, routed.elements.map(e => e.id));
      const run = id && m.head.elements[id];
      if (!run || run.kind !== "run_segment") throw new Error("Missing inclined duct");
      const sloped = { ...run, start: { ...run.start, z: 2000 - sign * 1200 }, end: { ...run.end, z: 2000 + sign * 1200 } };
      const model = new Log({ ...m.head, elements: { ...m.head.elements, [run.id]: sloped } });
      // The midpoint is within the leg's overall bounds, but misses both wall crossings.
      for (const x of [3000, 5000]) {
        model.ok({ type: "place_part", partId: "wrong-" + x, typeId: "t-fsd", levelId: "L1", position: { x, y: 0 }, offsetMm: 2000 });
      }
      const engine = new LintEngine(routeCrossingRules);
      engine.build(model.head);
      const findings = engine.check({ config: DEFAULT_LINT_CONFIG }).filter(f => f.rule === DUCT_RATED_CROSSING_RULE_ID);
      const heights = [2000 - sign * 300, 2000 + sign * 300];
      expect(["corridor", "smoke"].map(wall => findings.find(f => f.elementIds.includes(wall))?.at?.z_ft))
        .toEqual(heights.map(mm => expect.closeTo(mm / 304.8, 1)));
      const plan = routeFinishPlan(model.head, [run.id], "finish");
      expect(plan.commands.map(c => c.type === "place_part" && c.offsetMm)).toEqual(heights);
      for (const c of plan.commands) model.ok(c);
      expect(routeFinishPlan(model.head, [run.id], "again").commands).toEqual([]);
    });
  });

  it("a ceiling step reaching down over the duct is a clearance finding with the height to drop to", () => {
    withPackSet(M14_SET, () => {
      const m = ratedWalls("m14-clear");
      m.ok({ type: "create_ceiling", ceilings: [{ ceilingId: "soffit", levelId: "L1", outline: [{ x: 500, y: -1000 }, { x: 2500, y: -1000 }, { x: 2500, y: 1000 }, { x: 500, y: 1000 }], heightMm: 3200 }] });
      m.ok(routeSupply("run-c"));
      const engine = new LintEngine(routeCrossingRules);
      engine.build(m.head);
      const clearance = engine.check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.rule === DUCT_CEILING_CLEARANCE_RULE_ID);
      expect(clearance).toHaveLength(1);
      expect(clearance[0]?.message).toMatch(/drop the run to .* or lower here/);
      expect(clearance[0]?.fix?.tool).toBe("bim_move_elements");
    });
  });
});
