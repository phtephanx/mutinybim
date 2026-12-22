/**
 * @jest-environment node
 *
 * The Showcase carries a small fire-alarm set (a panel, devices, an SLC and an
 * NAC) so the connectivity check can be seen working on the demo model. This
 * is model integrity only; it implies no spacing, capacity, coverage or code
 * check.
 */
import { circuitDesign, fireAlarmCircuits, fireAlarmPanelLoads, fireAlarmRules, notificationInventory } from "@permitzip/bim-pack-electrical";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { localBounds, resolveGeometry, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

const findings = (model: ModelState) => {
  const e = new LintEngine(fireAlarmRules);
  e.build(model, []);
  return e.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).map((f) => `${f.subject}|${f.elementIds.join(",")}`);
};

describe("Showcase fire-alarm connectivity", () => {
  const model = createShowcaseDemoModel("showcase-fire-alarm");

  it("has an SLC and an NAC from one panel, and the connectivity check finds them whole", () => {
    const circuits = fireAlarmCircuits(model.elements);
    expect(circuits.map((c) => [circuitDesign(c).name, circuitDesign(c).circuitType, c.source.elementId, c.members.length])).toEqual([
      ["NAC-1", "NAC", "facp-1", 1],
      ["SLC-1", "SLC", "facp-1", 3],
    ]);
    expect(findings(model)).toEqual([]);
  });

  it("uses the specified placement height exactly once", () => {
    for (const [id, z] of [["facp-1", 1219], ["fa-sd-1", 2743], ["fa-ps-1", 1219], ["fa-hs-1", 2134]] as const) {
      const part = model.elements[id];
      const type = part?.kind === "part" ? model.elements[part.typeId] : null;
      if (part?.kind !== "part" || type?.kind !== "part_type") throw new Error(`missing ${id}`);
      const bounds = localBounds(resolveGeometry(type.definition, part.values));
      expect(part.offsetMm + (bounds.min[2] + bounds.max[2]) / 2).toBe(z);
    }
  });

  it("reports a detector taken off its circuit", () => {
    const sd = model.elements["fa-sd-1"];
    if (sd?.kind !== "part") throw new Error("the Showcase detector is missing");
    const { served: _served, ...unassigned } = sd;
    const broken = { ...model, elements: { ...model.elements, "fa-sd-1": unassigned } } as ModelState;
    expect(findings(broken).sort()).toEqual(["circuit_integrity:fa-slc-1:disconnected|fa-sd-1,fa-slc-1", "no_circuit|fa-sd-1"]);
  });

  it("states no device currents, so its loads read as incomplete and never as zero", () => {
    const [panel] = fireAlarmPanelLoads(model.elements);
    expect([panel?.mark, panel?.standbyA, panel?.alarmA, panel?.complete]).toEqual(["FACP-1", null, null, false]);
    expect(panel?.circuits.map((c) => [c.name, c.standbyA, c.missingStandby.length]).sort()).toEqual([["NAC-1", null, 1], ["SLC-1", null, 3]]);
  });

  it("lists its horn/strobe as a notification appliance with no declared output, and verifies no coverage", () => {
    const inv = notificationInventory(model.elements);
    const found = [...inv.outsideAnySpace, ...inv.spaces.flatMap((sp) => sp.appliances)].filter((a) => a.mark === "FA-HS-1");
    expect(found).toEqual([expect.objectContaining({ visualCd: null, audibleDba: null })]);
    expect(inv.withoutRatings).toContain("FA-HS-1");
    expect(inv.spaces.every((sp) => sp.coverage === "unverified")).toBe(true);
  });
});
