// SPDX-License-Identifier: Apache-2.0
/**
 * Read the Showcase rooftop unit's base mass in lb. Curb, accessories and
 * net concrete fill below are synthetic alternatives for a what-if study.
 * Run: npm run example -- structural-equipment-weight --showcase
 */
import { defineScript, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["part", "part_type"] },
  parameters: {},
  run(ctx) {
    const part = ctx.model.find("rtu-1");
    const type = part?.kind === "part" && typeof part.typeId === "string" ? ctx.model.find(part.typeId) : null;
    if (type?.kind !== "part_type" || type.id !== "showcase:rtu-carrier-50fc06@1") {
      ctx.report("Equipment weight", "Open Showcase to read its synthetic RTU-1 base weight.");
      return;
    }
    // Use the same effective value as the structural frame. Verify which
    // extras it includes before adding any masses on a real project.
    const base = structural.equipmentMass(ctx, "rtu-1");
    const lb = (v: number) => units.of("mass", v, "lb");
    const masses = { base, curb: lb(100), accessories: lb(68) };
    const pending = structural.equipmentWeight({ ...masses, fill: null });
    ctx.report("Unconfirmed fill", pending);
    const result = structural.equipmentWeight({
      ...masses,
      fill: { netArea: units.of("area", 12, "ft2"), depth: units.in(3), density: units.of("density", 144, "lb/ft3") },
    });
    ctx.report("Synthetic fill scenario only. No reactions or capacity check.", {
      status: result.status, missing: result.missing,
      baseLb: base && units.in_(base, "lb"), curbLb: units.in_(masses.curb, "lb"), accessoriesLb: units.in_(masses.accessories, "lb"),
      fillLb: result.fillMass && units.in_(result.fillMass, "lb"),
      totalLbf: result.gravityForce && units.in_(result.gravityForce, "lbf"),
    });
  },
});
