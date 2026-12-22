/**
 * @jest-environment node
 *
 * Pocket doors: a sliding door with `architecture.door_pocket` draws its
 * leaf in the middle of the wall and a dashed pocket inside the wall beside
 * the opening, on the side it slides to; the door schedule's swing column
 * says "Pocket". Fails before the change: there is no pocket parameter, and
 * the door drew as a plain two-panel slider with nothing in the wall.
 */
import { DEFAULT_SETTINGS, executeCommand, OPENING_CUT_KEYS, withUpgradePolicy, type BimElement, type Command, type ModelState, type PlanGraphic, type Revision } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_FIELD_PROVIDER, ARCHITECTURE_PACK, ARCHITECTURE_PARAMETER_SET, DOOR_BODY, DOOR_OPERATION_KEY, DOOR_PLAN_GRAPHICS, DOOR_POCKET_KEY } from "../src";

type Poly = Extract<PlanGraphic, { form: "polyline" }>;

function run(commands: readonly Command[]): ModelState {
  let cur: ModelState = { modelId: "pocket", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of commands) {
    const res = executeCommand(cur, command);
    if (!res.ok) throw new Error(`${command.type} failed: ${res.error.message}`);
    cur = { ...res.model, revision: (cur.revision + 1) as Revision };
  }
  return cur;
}

/** A 6 m wall along x, 200 mm thick, with a 900 mm door D1 centred at 3000 (rough edges at 2550 and 3450). */
function door(values: Record<string, string | number | boolean>): ModelState {
  return withPackSet(PackSet.create([ARCHITECTURE_PACK]), () =>
    withUpgradePolicy(
      () => true,
      () =>
        run([
          { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
          { type: "create_element", elementId: "w", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } },
          { type: "create_hosted", elementId: "d", kind: "opening", openingType: "door", mark: "D1", hostId: "w", s: 3000, side: 1, size: { widthMm: 900, heightMm: 2100 }, values },
        ]),
    ),
  );
}

const planOf = (m: ModelState): readonly PlanGraphic[] =>
  DOOR_PLAN_GRAPHICS.planGraphics(m.elements.d!, { elements: m.elements, scale: 100, levelId: "L1", detail: "medium", drawing: "view", lookingUp: false, connectedTo: () => null }) ?? [];

/** The dashed outlines drawn, each as its x range and its half-depth across the wall. */
function pockets(m: ModelState): [number, number, number][] {
  return planOf(m)
    .filter((g): g is Poly => g.form === "polyline" && g.closed && g.dash === "dashed")
    .map((p) => {
      const xs = p.points.map((q) => q.x);
      const ys = p.points.map((q) => q.y);
      return [Math.min(...xs), Math.max(...xs), Math.max(...ys)];
    });
}

const swing = (m: ModelState) => ARCHITECTURE_FIELD_PROVIDER.fields?.find((f) => f.path === "swing" && f.classes.includes("arch.door"))?.read?.(m.elements.d as BimElement, { elements: m.elements });

describe("pocket doors", () => {
  it("is a door parameter that goes to IFC in the architecture property set", () => {
    const p = ARCHITECTURE_PARAMETER_SET.parameters.find((x) => x.key === DOOR_POCKET_KEY);
    expect(p).toMatchObject({ classes: ["arch.door"], valueType: "boolean", ifc: { pset: "MutinyBIM_Architecture", property: "Pocket" } });
  });

  it("draws the pocket inside the wall on the side the door slides to, as long as the leaf", () => {
    // Model and file both have 50 mm jambs, leaving 800 mm. Two leaves share a 3 mm meeting gap.
    expect(pockets(door({ [DOOR_OPERATION_KEY]: "SLIDING_TO_LEFT", [DOOR_POCKET_KEY]: true }))).toEqual([[1750, 2550, 40]]);
    expect(pockets(door({ [DOOR_OPERATION_KEY]: "SLIDING_TO_RIGHT", [DOOR_POCKET_KEY]: true }))).toEqual([[3450, 4250, 40]]);
    expect(pockets(door({ [DOOR_OPERATION_KEY]: "DOUBLE_DOOR_SLIDING", [DOOR_POCKET_KEY]: true }))).toEqual([
      [2151.5, 2550, 40],
      [3450, 3848.5, 40],
    ]);
  });

  it.each(["SLIDING_TO_LEFT", "SLIDING_TO_RIGHT", "DOUBLE_DOOR_SLIDING"])("matches the closed %s leaves in plan and model", operation => {
    const m = door({ [DOOR_OPERATION_KEY]: operation, [DOOR_POCKET_KEY]: true });
    const d = m.elements.d;
    if (!d) throw new Error("Missing door");
    const leaves = DOOR_BODY.solids(d, { elements: m.elements, floorMm: 0 })?.slice(3) ?? [];
    expect(leaves).toHaveLength(operation.startsWith("DOUBLE") ? 2 : 1);
    const plan = planOf(m).filter((g): g is Poly => g.form === "polyline" && !!g.closed && g.pen === "medium");
    expect(plan.map(g => g.points)).toEqual(leaves.map(({ shape }) => shape.form === "prism" ? shape.outline : null));
  });

  it("starts the pocket past a frame that fills a hole wider than the door", () => {
    // The hole reaches 60 mm past the door on the left, so the frame fills 2490..2550 and the leaf runs in beyond it.
    expect(pockets(door({ [DOOR_OPERATION_KEY]: "SLIDING_TO_LEFT", [DOOR_POCKET_KEY]: true, [OPENING_CUT_KEYS.start]: 60 }))).toEqual([[1690, 2490, 40]]);
  });

  it("leaves a plain slider and a swing door without a pocket", () => {
    expect(pockets(door({ [DOOR_OPERATION_KEY]: "SLIDING_TO_LEFT" }))).toEqual([]);
    expect(pockets(door({ [DOOR_OPERATION_KEY]: "SINGLE_SWING_LEFT", [DOOR_POCKET_KEY]: true }))).toEqual([]);
  });

  it("says Pocket in the door schedule's swing column", () => {
    expect(swing(door({ [DOOR_OPERATION_KEY]: "SLIDING_TO_LEFT", [DOOR_POCKET_KEY]: true }))).toBe("Pocket, sliding to left");
    expect(swing(door({ [DOOR_OPERATION_KEY]: "SLIDING_TO_LEFT" }))).toBe("Sliding to left");
  });
});
