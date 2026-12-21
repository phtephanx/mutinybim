/**
 * An analytical stand-in repeats a linked model's wall or floor so loads can
 * read it (`analytical.stand_in`). The linked element is the solid that is
 * built, so a stand-in is in no clash pair: our parts and runs inside it are
 * not a hard clash, a soft clash or a penetration. An ordinary wall or floor
 * at the same place still is.
 *
 * Two walls on Level 1, 30 ft along x and 8 in thick: `w-real` on y = 0 and
 * `w-shell` on y = 10 ft, the second a stand-in. A 1 in pipe crosses each at
 * 3 ft, a part sits in each, and a riser passes a Level 2 floor.
 */
import { ANALYTICAL_STAND_IN_KEY, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { config, engineFor, FT, IN, Model } from "./fixtures";

const CW = { id: "sys-cw", kind: "domestic_cold_water", name: "Cold water" } as const;
const PIPE_1 = { shape: "pipe", nominalMm: 1 * IN, material: "copper" } as const;
const STAND_IN = { [ANALYTICAL_STAND_IN_KEY]: true };

function building(opts: { readonly shellIsStandIn?: boolean; readonly floorIsStandIn?: boolean } = {}): ModelState {
  const shell = opts.shellIsStandIn ?? true;
  return withUpgradePolicy(() => true, () => {
    const m = new Model();
    m.ok({ type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: 12 * FT });
    const wall = (elementId: string, y: number, values?: Record<string, boolean>) =>
      m.ok({ type: "create_element", elementId, kind: "wall", levelId: "lvl-1", size: { thicknessMm: 8 * IN, heightMm: 12 * FT }, placement: { kind: "line", start: { x: 0, y }, end: { x: 30 * FT, y } }, ...(values ? { values } : {}) });
    wall("w-real", 0);
    wall("w-shell", 10 * FT, shell ? STAND_IN : undefined);
    const pipe = (idPrefix: string, y: number) =>
      m.ok({ type: "route_run", idPrefix, levelId: "lvl-1", domain: "pipe", size: PIPE_1 as never, elevationMm: 3 * FT, system: CW, points: [{ x: 10 * FT, y: y - 3 * FT }, { x: 10 * FT, y: y + 3 * FT }] });
    pipe("pipe-real", 0);
    pipe("pipe-shell", 10 * FT);
    m.placeDiffuser("part-real", { x: 20 * FT, y: 0 }, 3 * FT);
    m.placeDiffuser("part-shell", { x: 20 * FT, y: 10 * FT }, 3 * FT);
    const ring = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
    m.ok({ type: "create_element", elementId: "floor-2", kind: "slab", levelId: "lvl-2", size: { thicknessMm: 250 }, placement: { kind: "area", outline: ring(0, -5 * FT, 30 * FT, 20 * FT) }, ...(opts.floorIsStandIn ? { values: STAND_IN } : {}) });
    m.ok({ type: "route_run", idPrefix: "riser", levelId: "lvl-1", domain: "pipe", size: PIPE_1, elevationMm: 4 * FT, system: CW, points: [{ x: 25 * FT, y: 5 * FT, elevationMm: 4 * FT }, { x: 25 * FT, y: 5 * FT, elevationMm: 16 * FT }] });
    return m.head;
  });
}

function rules(model: ModelState, prefix: string): string[] {
  return engineFor(model)
    .check({ config: config({ ruleset: "issue" }) })
    .filter((f) => f.elementIds.some((id) => id.startsWith(prefix)) && (f.rule.startsWith("clash-") || f.rule === "penetration"))
    .map((f) => f.rule)
    .sort();
}

describe("analytical stand-ins and clash pairs", () => {
  it("a run and a part inside a real wall are hard clashes", () => {
    const model = building();
    expect(rules(model, "pipe-real")).toEqual(["clash-hard"]);
    expect(rules(model, "part-real")).toEqual(["clash-hard"]);
  });

  it("the same run and part inside a stand-in wall are no clash and no penetration", () => {
    const model = building();
    expect(rules(model, "pipe-shell")).toEqual([]);
    expect(rules(model, "part-shell")).toEqual([]);
    expect(engineFor(model).check({ config: config({ ruleset: "issue" }) }).filter((f) => f.elementIds.includes("w-shell") && f.rule.startsWith("clash-"))).toEqual([]);
  });

  it("the value decides, not the id: without it the same wall clashes", () => {
    const model = building({ shellIsStandIn: false });
    expect(rules(model, "pipe-shell")).toEqual(["clash-hard"]);
    expect(rules(model, "part-shell")).toEqual(["clash-hard"]);
  });

  it("a riser through a real floor is listed, through a stand-in floor it is not", () => {
    expect(rules(building(), "riser")).toEqual(["penetration"]);
    expect(rules(building({ floorIsStandIn: true }), "riser")).toEqual([]);
  });

  it("clearing the value on a stand-in brings its clashes back", () => {
    const m = new Model(false);
    m.head = building();
    withUpgradePolicy(() => true, () => m.ok({ type: "set_element_values", elementIds: ["w-shell"], values: { [ANALYTICAL_STAND_IN_KEY]: null } }));
    expect(rules(m.head, "pipe-shell")).toEqual(["clash-hard"]);
  });
});
