/**
 * @jest-environment node
 *
 * Showcase S-509: the compact structural annotation on one framing plan. Every value is a sample entered by hand.
 */
import { buildSheetSceneFor, dimensionLabels, sceneToSvg, sheetProof, type Beam, type DrawingItem } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { STRUCTURAL_ANNOTATION_BEAMS, STRUCTURAL_ANNOTATION_COLUMNS, STRUCTURAL_ANNOTATION_PLAN_VIEW, STRUCTURAL_ANNOTATION_SHEET, STRUCTURAL_ANNOTATION_SPOT_ID } from "../src/seed/showcase-structural-annotation";

const model = createShowcaseDemoModel("showcase-s509");
const svg = (): string => sceneToSvg(buildSheetSceneFor(model, STRUCTURAL_ANNOTATION_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
const count = (s: string, needle: string) => s.split(needle).length - 1;

describe("Showcase S-509: compact structural annotation", () => {
  it("keeps every sample value on its own beam, with a stored zero camber still stored", () => {
    const b = (mark: keyof typeof STRUCTURAL_ANNOTATION_BEAMS) => (model.elements[STRUCTURAL_ANNOTATION_BEAMS[mark]] as Beam).values ?? {};
    expect(b("G-2")["struct.camber"]).toBe(0);
    expect(b("G-1")["struct.stud_count"]).toBe(24);
    expect(b("G-1")["struct.grade_note"]).toBe("65 KSI");
    expect(b("G-4")["struct.reaction_start"]).toBeUndefined();
    expect(b("G-4")["struct.connection_start"]).toBeUndefined();
  });

  it("prints each beam's key: section, studs, camber, reactions, offset and grade note, and nothing more", () => {
    const out = svg();
    expect(out).toContain('W18X35 24 ST C=3/4&quot;');
    expect(out).toContain("[65 KSI]");
    expect(out).toContain("W16X26");
    expect(out).toContain("W14X22");
    // G-2's stored zero camber and G-4's emptiness print no camber, no zero and no empty brackets.
    expect(out).not.toContain("C=0");
    expect(out).not.toContain("[]");
    expect(out).toContain("[-6&quot;]");
    expect(count(out, "[-6&quot;]")).toBe(1);
    // Reactions print as kips, each at its own end.
    for (const k of ["15", "12.5", "8", "9", "11"]) expect(out).toContain(`>${k}<`);
  });

  it("prints the reference TOS marker with Level 2's elevation, and the spot elevation read from G-3", () => {
    const out = svg();
    expect(out).toContain("TOS EL");
    expect(out).toContain("12'-0&quot;");
    const spot = model.elements[STRUCTURAL_ANNOTATION_SPOT_ID] as DrawingItem;
    const label = withModelStatePacks(model, () => dimensionLabels(model, model.elements[STRUCTURAL_ANNOTATION_PLAN_VIEW] as never, spot));
    // The model's own spot-elevation text: Level 2 (12 ft) less G-3's 6 in.
    expect(label.join(" ")).toContain("EL. +11.50'");
  });

  it("draws one triangle per classified moment end: four in all, none on G-4", () => {
    const out = svg();
    // The marker's two filled quarters are not triangles; the moment symbols are the only 3-point black fills on the sheet.
    const polygons = [...out.matchAll(/<polygon points="([^"]*)" fill="#000000" stroke="none"\/>/g)].map((m) => (m[1] ?? "").trim().split(" ").length);
    // G-1 two, G-2 one, G-3 one, G-4 none = four 3-point triangles, plus the north arrow's own.
    expect(polygons.filter((n) => n === 3)).toHaveLength(5);
  });

  it("prints the column annotation: mark, section, base plate, footing size and top of footing", () => {
    const out = svg();
    expect(out).toContain("C-1");
    expect(out).toContain("W8X31");
    expect(out).toContain("BP1");
    expect(out).toContain('PL 14&quot;X14&quot;X1&quot;');
    expect(out).toContain("BP2");
    expect(out).toContain("[65 KSI]");
    expect(out).toContain("F1 5'-0&quot;X5'-0&quot;X1'-6&quot;");
    expect(STRUCTURAL_ANNOTATION_COLUMNS).toHaveLength(8);
  });

  it("keeps the reference marker clear of the base plates and checks sheet units", () => {
    const proof = sheetProof(model, STRUCTURAL_ANNOTATION_SHEET, { projectName: "Showcase" });
    expect(proof.counts).toMatchObject({ unit_leak: 0, tight: 0, collision: 0 });
  });
});
