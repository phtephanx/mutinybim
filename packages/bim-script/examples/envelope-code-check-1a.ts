// SPDX-License-Identifier: Apache-2.0
/**
 * Envelope code check for one multifamily unit in climate zone 1A (a hot,
 * humid site), against IECC 2021 C402 in the Group R column.
 *
 * The walls are the stucco R-20 layer set and the roof the standing-seam
 * R-30 set: the check reads their U-factor from the layers (each layer's
 * conductivity, density and specific heat), not from one material filling the
 * whole thickness. The windows carry an authored U-factor and SHGC. A layer
 * with no conductivity would make the assembly's R "not known" rather than a
 * partial sum; `building.inspectAssembly` names the layer.
 *
 * `thermal.envelopeCodeLimits` lists the limits the check uses (Table C402.1.4
 * walls and roofs by class, Table C402.4 fenestration, C402.4.1 window-to-wall
 * ratio). `mechanical.envelopeSchedule` compares each assembly with them; every
 * row also keeps its ASHRAE 90.1-2019 limit. The zone is passed for this check
 * (`climateZone: "1A"`): without it the site's own zone is used, estimated from
 * its latitude/longitude with a warning when the site does not set one.
 *
 * The IECC values are for review by a licensed professional against the
 * edition and amendments the authority having jurisdiction adopted.
 *
 * Run it: `npm run example -- envelope-code-check-1a`.
 */
import { building, defineScript, mechanical, thermal, units } from "@permitzip/bim-script";

const { mm } = units;
// Clear of the building in the Showcase demo.
const at = (x: number, y: number) => ({ x: mm(240000 + x), y: mm(240000 + y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "space", "architecture.roof", "element_type"], calc: ["mech.building_envelope_summary"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Check one synthetic climate zone 1A multifamily unit's walls, roof and windows against IECC 2021 C402 (Group R)." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const outline = [at(0, 0), at(9000, 0), at(9000, 7000), at(0, 7000)];
    const walls = building.walls(ctx, {
      level, points: outline, closed: true, thickness: mm(278), height: mm(3000),
      values: { "material.layer_set": "architecture.ext_wall_stucco_r20", "architecture.is_external": true },
    });
    building.roof(ctx, { level, form: "flat", baseOffset: mm(3000), points: outline, values: { "material.layer_set": "architecture.roof_standing_seam_r30" } });
    // Two windows on the south wall: U 2.0 W/(m²·K) (0.35 Btu/(h·ft²·°F)) and SHGC 0.22.
    const glazing = { "architecture.thermal_transmittance": 2.0, "architecture.shgc": 0.22 };
    for (const along of [2000, 6000]) {
      building.window(ctx, { wall: walls.element(1), along: mm(along), width: mm(1800), height: mm(1500), sill: mm(900), values: glazing });
    }
    // The unit's thermal space, traced from the walls around it.
    const unit = building.spaceInWalls(ctx, { level, inside: at(4500, 3500), number: "1A-101", name: "Unit 101" });

    const limits = thermal.envelopeCodeLimits({ codeBasis: "iecc_2021", climateZone: "1A", occupancy: "group_r" });
    const wall = building.inspectAssembly(ctx, walls.element(2));
    const schedule = mechanical.envelopeSchedule(ctx, { codeBasis: "iecc_2021", occupancy: "group_r", climateZone: "1A", spaceIds: [unit] });
    if (!schedule.ok) throw new Error(schedule.issues.map((i) => i.message).join("; "));

    const rows = schedule.assemblies.map((r) => ({
      category: r.category,
      assembly: r.assemblyName,
      uIp: r.uValueIp,
      shgc: r.shgc ?? null,
      from: r.thermalSource,
      limit: r.codeLimit,
      verdict: r.compliance,
      ashrae901: r.ashrae901Limit,
    }));
    const totals = schedule.totals as { readonly overallWwrPct: number; readonly maxWwrPct: number; readonly wwrCompliant: boolean };
    const basis = schedule.simulationBasis as { readonly climateZone: string; readonly climateZoneSource: string };
    ctx.report("IECC 2021 CZ 1A Group R envelope check", {
      basis: limits.label,
      climate: `${basis.climateZone} (${basis.climateZoneSource})`,
      limits: { massWall: limits.wallMaxUIp.mass, woodFramedWall: limits.wallMaxUIp.wood_framed_and_other, roofAboveDeck: limits.roofMaxUIp.insulation_above_deck, windowU: limits.windowMaxUIp, windowShgc: limits.windowMaxShgc, maxWwrPct: limits.maxWwrPct },
      wallLayers: { layerSet: wall.materialLayerSetId ?? null, complete: wall.layerSetThermal?.complete ?? false, rSi: wall.layerSetThermal?.rSiM2KPerW ?? null, effective: wall.effective?.source ?? null, incomplete: wall.incompleteFields },
      rows,
      wwr: `${totals.overallWwrPct.toFixed(1)}% of ${totals.maxWwrPct}% (${totals.wwrCompliant ? "PASS" : "EXCEEDS"})`,
      issues: schedule.issues.map((i) => i.message),
    });
    const fails = rows.filter((r) => r.verdict === "EXCEEDS").length;
    ctx.label(`IECC 2021 CZ 1A Group R: ${rows.length} assembly rows, ${fails} exceed; WWR ${totals.overallWwrPct.toFixed(1)}%`);
  },
});
