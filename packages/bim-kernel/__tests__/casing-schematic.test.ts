// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { casingPathOf, composeCasingSchematic, type PartSection, type PartSectionLink } from "../src";

/** `a > b` is a flow link and `a ~ b` a return link; `@x` is a connector. Sections are listed in reverse, so only the links can give the order. */
function part(ids: string, ...links: string[]) {
  const sections: PartSection[] = ids.split(" ").reverse().map((id, order) => ({ id, name: id, role: "component", order }));
  const end = (id: string) => (id.startsWith("@") ? ({ kind: "connector", connectorId: id.slice(1) } as const) : ({ kind: "section", sectionId: id } as const));
  const sectionLinks: PartSectionLink[] = links.flatMap((chain, c) => {
    const kind = chain.includes("~") ? "return" : "flow";
    const at = chain.split(/ [>~] /);
    return at.slice(1).map((to, i) => ({ id: `l${c}-${i}`, from: end(at[i] ?? ""), to: end(to), kind }));
  });
  return { sections, sectionLinks };
}
const frame = { left: 0, right: 480, upperY: 200, lowerY: 100, casingMm: 30 };
const ids = (list: readonly PartSection[]) => list.map((s) => s.id).join(" ");
const path = (def: ReturnType<typeof part>) => {
  const p = casingPathOf(def);
  if ("refused" in p) throw new Error(p.refused);
  return p;
};
const drawn = (def: ReturnType<typeof part>, over = {}) => {
  const d = composeCasingSchematic(def, { frame: { ...frame, ...over }, nodeId: "n" });
  if ("refused" in d) throw new Error(d.refused);
  return d;
};

const relief = part("hood oad mix coil fan ret sd rad rlf", "@oa > hood > oad > mix > coil > fan > @sa", "@ra ~ ret ~ sd ~ rad ~ mix", "ret ~ rlf ~ @rl");

describe("a unit drawn as one casing from its links", () => {
  it("reads the flow, the return and the relief from the links, not the listed order", () => {
    const p = path(relief);
    expect([ids(p.main), ids(p.upper), ids(p.throat), ids(p.spur), p.joinAt]).toEqual(["hood oad mix coil fan", "ret", "sd rad", "rlf", 2]);
    expect(p.connectors).toEqual({ mainIn: "oa", mainOut: "sa", upperIn: "ra", spurOut: "rl" });
    expect(p.unlinked).toEqual([]);
  });

  it("places the main path left to right and the return right to left into the throat", () => {
    const d = drawn(relief);
    const x = (id: string) => d.sections.get(id)?.box.center.x ?? NaN;
    const main = ["hood", "oad", "mix", "coil", "fan"].map(x);
    expect(main).toEqual([...main].sort((a, b) => a - b));
    expect(x("ret")).toBeGreaterThan(x("mix"));
    expect(x("rad")).toBe(x("mix"));
    expect(x("rlf")).toBeLessThan(x("mix"));
    expect(d.openings.map((o) => `${o.connectorId} ${o.direction} ${o.row}`).sort()).toEqual(["oa in main", "ra in upper", "rl out spur", "sa out main"]);
    // Every numbered point sits the same distance past its section.
    const gaps = ["coil", "fan"].map((id) => Math.round(((d.sections.get(id)?.after.x ?? NaN) - x(id)) * 10));
    expect(gaps[0]).toBe(gaps[1]);
  });

  it("closes the casing where there is no relief, and can stop the upper row short", () => {
    const none = part("hood mix fan ret rad", "hood > mix > fan > @sa", "@ra ~ ret ~ rad ~ mix");
    expect(path(none).spur).toEqual([]);
    expect(drawn(none).openings.map((o) => o.row).sort()).toEqual(["main", "main", "upper"]);
    expect(drawn(none, { upperRight: 400 }).openings.find((o) => o.row === "upper")?.at.x).toBe(400);
  });

  it("draws one straight casing when nothing else comes in", () => {
    const p = path(part("ret coil fan", "@ra ~ ret ~ coil", "coil > fan > @sa"));
    expect([ids(p.main), p.joinAt, p.connectors.mainIn]).toEqual(["ret coil fan", -1, "ra"]);
  });

  it("names what it can't place and never guesses an order", () => {
    expect(ids(path(part("a b loose", "a > b > @sa")).unlinked)).toBe("loose");
    const refused = (def: Parameters<typeof casingPathOf>[0]) => {
      const p = casingPathOf(def);
      return "refused" in p ? p.refused : null;
    };
    expect(refused({ sections: [], sectionLinks: [] })).toBe("This type lists no sections.");
    expect(refused(part("a b"))).toMatch(/not linked/);
    expect(refused(part("a b c", "a > c > @sa", "b > c"))).toMatch(/Two paths meet at c/);
    expect(refused(part("a b", "a > b > a", "b > @sa"))).toMatch(/loop back/);
    expect(refused(part("a b c", "a ~ c", "b ~ c", "c > @sa"))).toMatch(/more than one place/);
  });
});
