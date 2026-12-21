import { requireStructuralRule, resolveStructuralEdition, STRUCTURAL_CODE_EDITIONS } from "../src/packs/structural/editions";

describe("Structural edition resolution", () => {
  it("catalogues independently selected editions", () => {
    expect(STRUCTURAL_CODE_EDITIONS.ibc).toEqual(["2018", "2021", "2024"]);
    expect(STRUCTURAL_CODE_EDITIONS.asce7).toEqual(["2016", "2022"]);
    expect(STRUCTURAL_CODE_EDITIONS.aisc360).toEqual(["2016", "2022"]);
  });
  it("resolves only a confirmed sourced exact edition", () => {
    expect(resolveStructuralEdition("asce7", { instrument: "ASCE 7", edition: "2016", confirmed: true, sourceReference: "Synthetic project adoption" })).toEqual({ ok: true, family: "asce7", edition: "2016", instrument: "ASCE 7", source: "Synthetic project adoption" });
    expect(resolveStructuralEdition("asce7", { instrument: "ASCE 7", edition: "2022", confirmed: false, sourceReference: "draft" }).ok).toBe(false);
    expect(resolveStructuralEdition("asce7", { instrument: "ASCE 7", edition: "2028", confirmed: true, sourceReference: "test" }).ok).toBe(false);
    expect(resolveStructuralEdition("aisc360", { instrument: "ASCE 7", edition: "2022", confirmed: true, sourceReference: "test" }).ok).toBe(false);
    expect(resolveStructuralEdition("ibc", null).ok).toBe(false);
  });
  it("does not confuse edition recording with a verified rule implementation", () => {
    const edition = resolveStructuralEdition("asce7", { instrument: "ASCE 7", edition: "2022", confirmed: true, sourceReference: "Synthetic record" });
    expect(requireStructuralRule(edition, "snow_load").ok).toBe(false);
    expect(requireStructuralRule(edition, "snow_load", [{ family: "asce7", edition: "2016", rule: "snow_load" }]).ok).toBe(false);
    expect(requireStructuralRule(edition, "snow_load", [{ family: "asce7", edition: "2022", rule: "snow_load" }]).ok).toBe(true);
  });
});
