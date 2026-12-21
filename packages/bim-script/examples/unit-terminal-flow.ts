/**
 * Unit terminal flow: a heat pump's supply checked against its schedule.
 *
 * The script builds a heat pump part whose supply outlet carries its
 * scheduled 2,000 CFM, runs a supply trunk out of it and joins four
 * 500 CFM diffusers to the trunk. Then `mechanical.unitFlows` walks the
 * joined runs out from the outlet, adds up the diffusers' flows and prints
 * the sum beside the scheduled flow. A diffuser with no flow set would be
 * listed as unknown, never counted as zero.
 *
 * On Showcase this reads RTU-1 on M-101 without changing the model.
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- unit-terminal-flow`.
 */
import { defineScript, units, routes, parts, building, equipment, mechanical } from "@permitzip/bim-script";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

/** The unit's scheduled supply airflow, CFM (a synthetic schedule row). */
const SCHEDULED_CFM = 2000;

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system", "service_catalog", "load_point"] },
  parameters: {},
  run(ctx) {
    if (ctx.model.find("rtu-1")?.kind === "part") {
      const report = mechanical.unitFlows(ctx, { units: ["rtu-1"] });
      for (const row of report.units) ctx.report(row.systemKind, row);
      return;
    }
    ctx.note({ publicNote: "Demonstrate a unit's terminal flow summed beside its scheduled flow on a synthetic heat pump." });
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // The heat pump: a box with its supply outlet on one end, rated at the scheduled flow.
    const hp = parts.part("Heat pump", { type: "2,000 CFM", category: "mechanical_equipment" });
    hp.box({ length: units.in(48), width: units.in(30), height: units.in(24) });
    hp.connector("front", { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(16), height: units.in(12), role: "source", flow: SCHEDULED_CFM });
    ctx.edit({ type: "save_part_types", label: "Heat pump, 2,000 CFM", types: [{ typeId: "example.hp.2000", definition: hp.build() }] });
    const unit = equipment.place(ctx, { level, type: "example.hp.2000", at: at(2, 10), height: ft(10), mark: "HP-1" });

    // A supply trunk out of the outlet, and four diffusers below it.
    const trunk = routes.along(ctx, { level, domain: "duct", size: routes.rect(units.in(16), units.in(12)), system: { id: "sa-hp1", kind: "supply_air", name: "HP-1 supply" }, from: unit.connector("supply"), points: [at(44, 10)] });
    const diffusers = [12, 20, 28, 36].map((x, i) =>
      equipment.place(ctx, { level, type: "builtin:supply-diffuser-24@1", at: at(x, 10), height: ft(9), mark: `SD-${i + 1}` }),
    );
    mechanical.connectDiffusers(ctx, { from: diffusers.map((part) => ({ part, cfm: 500 })), into: trunk.segment(1) });

    // The diffusers' flows summed over the joins, beside the unit's scheduled flow.
    const flows = mechanical.unitFlows(ctx, { units: ["HP-1"] });
    for (const row of flows.units) ctx.report(row.unitName, { connected: row.connectedFlow, scheduled: row.scheduledFlow, from: row.scheduledFrom, state: row.state, line: row.line });
    ctx.label(flows.units[0]?.line ?? flows.summary);
  },
});
