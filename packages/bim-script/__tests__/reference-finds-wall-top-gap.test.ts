/**
 * @jest-environment node
 *
 * A wall tied to a level with an offset can stop short of the slab or flat
 * roof over it, and only `checks.clashes` with the junctions type (rule
 * `wall-top-structure-gap`) says so. The ways a person asks for it lead there
 * first, with the worked example close behind, and the rule is in the
 * junctions type and runs alone through `onlyRules`.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { listCheckRules, searchReference } from "../src";

describe("reference finds the wall top short of the structure above", () => {
  beforeAll(() => installFirstPartyAddOns());

  it.each([
    "wall stops short of slab",
    "gap between wall top and ceiling slab",
    "walls don't meet the floor above",
    "wall head gap",
  ])("%s leads to checks.clashes and the worked example", (query) => {
    const hits = searchReference(query, 5).map((h) => `${h.kind}:${h.name}`);
    expect(hits[0]).toBe("function:checks.clashes");
    expect(hits.slice(0, 3)).toContain("example:wall-top-structure-gap");
    const clashes = searchReference(query, 1)[0];
    expect(clashes && "summary" in clashes ? clashes.summary : "").toContain("wall-top-structure-gap");
  });

  it("lists the rule with both limits as parameters", () => {
    const [rule] = listCheckRules({ elements: {} }, { ids: ["wall-top-structure-gap"] });
    expect(rule).toMatchObject({ severity: "warning", pack: "coordination", rulesets: ["default", "coordination", "issue"] });
    expect(rule?.parameters.map((p) => [p.name, p.default, p.unit])).toEqual([["min_gap_in", 0.5, "in"], ["max_gap_in", 24, "in"]]);
  });
});
