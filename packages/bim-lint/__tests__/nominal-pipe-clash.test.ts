/** @jest-environment node */
import { withUpgradePolicy } from "@permitzip/bim-kernel";
import { config, engineFor, FT, IN, Model, SUPPLY } from "./fixtures";

// A 20 in wide duct runs along Y. Drop a wrapped pipe past its east face.
// The catalogue has 1 in copper (1.125 in OD), but no 1 in DWV PVC.
function findings(material: "pvc" | "copper", centreIn: number, first: boolean) {
  const m = new Model();
  const duct = () => m.duct("supply", SUPPLY, [[0, 0], [0, 15]], 6);
  if (first) duct();
  const xy = { x: centreIn * IN, y: 5 * FT };
  withUpgradePolicy(() => true, () => m.ok({
    type: "route_run", idPrefix: "drop", levelId: "lvl-1", domain: "pipe",
    system: { id: "sys-drain", kind: "condensate", name: "Drain" },
    size: { shape: "pipe", nominalMm: IN, material },
    insulation: { kind: "wrap", thicknessMm: 0.5 * IN },
    elevationMm: 9 * FT, points: [xy, { ...xy, elevationMm: 2 * FT }],
  }));
  if (!first) duct();
  return engineFor(m.head, []).check({ config: config() }).filter(f => f.rule.startsWith("clash-"));
}

it.each([false, true])("labels a nominal pipe diameter on either side of a wrapped clash (duct first %s)", first => {
  expect(findings("pvc", 11.5, first)).toMatchObject([{
    rule: "clash-soft", severity: "warning", elementIds: expect.arrayContaining(["drop-s1", "supply-s1"]),
    message: expect.stringMatching(/^Approximate \(nominal pipe diameter\).*0\.5"/),
  }]);
  expect(findings("pvc", 10.5, first)).toMatchObject([{
    rule: "clash-hard", severity: "error", message: expect.stringMatching(/^Approximate \(nominal pipe diameter\)/),
  }]);
});

it("keeps the actual jacket clearance for a listed pipe without the fallback label", () => {
  const [f] = findings("copper", 11.5, true);
  expect(f?.message).toContain('0.438"');
  expect(f?.message).not.toContain("Approximate");
});
