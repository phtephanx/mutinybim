/**
 * @jest-environment node
 *
 * Showcase M-101: the Level 1 mechanical plan prints the East Studio's
 * ductwork under the insulation between the studio's roof beams. The
 * insulation stands on Level 2 with its underside at 11 ft 2 in, over
 * ductwork at or below 3,200 mm, and the plan cuts Level 1 at 4 ft: the insulation
 * lies wholly above the cut plane, so it hides nothing the plan shows.
 *
 * Fails on the previous code: the insulation reached into the plan's height
 * range and took part in hidden-line removal whole. It draws nothing on a
 * Level 1 plan, so the studio's ducts, fittings and air terminals under it
 * lost their outlines to a body nobody could see, and only their white masks
 * printed.
 */
import { asElementId, buildViewScene, executeCommand, paperToModel, withUpgradePolicy, type BimElement, type ModelState, type Primitive, type Vec2 } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";

type Line = Extract<Primitive, { kind: "line" }>;

const PLAN = "view-mech-l1";
const OVERHEAD = "east-bay-insulation";

describe("Showcase M-101: ductwork under a building body above the plan's cut plane", () => {
  let m: ModelState;
  let overhead: { readonly min: Vec2; readonly max: Vec2 };
  beforeAll(() => {
    installFirstPartyAddOns();
    m = createShowcaseDemoModel();
    const outline: unknown = Reflect.get(m.elements[OVERHEAD] as BimElement, "outline");
    if (!Array.isArray(outline)) throw new Error("the East Studio roof insulation has no outline");
    const pts = outline as Vec2[];
    overhead = { min: { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)) }, max: { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) } };
  });

  it("prints the plan the same with the insulation shown as with it hidden in the view", () => {
    const plan = m.elements[PLAN];
    const already = plan?.kind === "view" ? (plan.props?.hiddenElementIds ?? []) : [];
    const hidden = withUpgradePolicy(() => true, () => executeCommand(m, { type: "set_view_properties", viewId: asElementId(PLAN), props: { hiddenElementIds: [...already, OVERHEAD] } }));
    if (!hidden.ok) throw new Error(hidden.error.message);
    expect(buildViewScene(m, PLAN).scene.primitives).toEqual(buildViewScene(hidden.model, PLAN).scene.primitives);
  });

  it("prints both long edges of the studio ducts under the insulation as solid ink", () => {
    const { scene, frame } = buildViewScene(m, PLAN);
    const solid = scene.primitives.flatMap((p): Array<{ a: Vec2; b: Vec2 }> => (p.kind === "line" && !(p as Line).dash?.length && (p.tone ?? "ink") === "ink" ? [{ a: paperToModel(frame, p.a), b: paperToModel(frame, p.b) }] : []));
    const under = (p: Vec2) => p.x > overhead.min.x && p.x < overhead.max.x && p.y > overhead.min.y && p.y < overhead.max.y;
    const ducts = Object.values(m.elements).flatMap((el) =>
      el.kind === "run_segment" && el.domain === "duct" && el.size.shape === "rect" && !el.flex && el.partition?.level === "Level 1" && under(el.start) && under(el.end) && Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) > 1200 ? [el] : [],
    );
    expect(ducts.map((d) => d.id).sort()).toEqual(["sa-main-s3", "sa-studio-n-s1"]);
    for (const d of ducts) {
      const len = Math.hypot(d.end.x - d.start.x, d.end.y - d.start.y);
      const u = { x: (d.end.x - d.start.x) / len, y: (d.end.y - d.start.y) / len };
      const half = (d.size.shape === "rect" ? d.size.width : 0) / 2;
      for (const side of [-1, 1]) {
        const origin = { x: d.start.x - u.y * half * side, y: d.start.y + u.x * half * side };
        // Solid ink lying along this edge, as stretches of its length. Elbows shorten an edge and taps break it, so a third of it is the floor; hidden, it has none.
        const spans = solid
          .flatMap(({ a, b }): Array<[number, number]> => {
            const off = (p: Vec2) => Math.abs(-(p.x - origin.x) * u.y + (p.y - origin.y) * u.x);
            if (off(a) > 2 || off(b) > 2) return [];
            const t = (p: Vec2) => (p.x - origin.x) * u.x + (p.y - origin.y) * u.y;
            const s = Math.max(0, Math.min(t(a), t(b)));
            const e = Math.min(len, Math.max(t(a), t(b)));
            return e > s ? [[s, e]] : [];
          })
          .sort((x, y) => x[0] - y[0]);
        let total = 0;
        let reach = 0;
        for (const [s, e] of spans) {
          if (e <= reach) continue;
          total += e - Math.max(s, reach);
          reach = e;
        }
        expect({ duct: d.id, side, printed: total / len > 1 / 3 }).toEqual({ duct: d.id, side, printed: true });
      }
    }
  });
});
