// SPDX-License-Identifier: Apache-2.0
/** Read the breaker feeding a panel. Run with npm run example -- disconnect-protection. */
import { building, defineScript, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Show the protective device supplying a panel and compare it with the disconnect rating." });
    const level = building.level(ctx, { name: "Service level", elevation: units.ft(0) });
    const ds = parts.part("Service disconnect", { type: "Enclosed circuit breaker", category: "electrical_equipment" });
    ds.box({ length: units.in(20), width: units.in(8), height: units.in(32) });
    ds.param("voltage", { label: "Voltage", value: 480, unit: "v" });
    ds.param("phases", { label: "Phases", value: 3 });
    ds.param("bus_rating", { label: "Bus rating", value: 300, unit: "a" });
    ds.param("mains", { label: "Mains", value: "225A MCB" });
    ctx.edit({ type: "save_part_types", types: [{ typeId: "example.enclosed-breaker", definition: ds.build() }] });
    const source = equipment.place(ctx, { level, type: "example.enclosed-breaker", at: { x: units.ft(2), y: units.ft(4) }, mark: "DS-1" });
    const panel = equipment.place(ctx, { level, type: "builtin:panelboard-225-480@3", at: { x: units.ft(6), y: units.ft(4) }, mark: "P-1" });
    ctx.edit({ type: "create_service_link", linkId: "example.panel-feed", sourceId: source.id, members: [{ elementId: panel.id }] });
    // An empty panel has incomplete loads. Give it a known lighting circuit.
    const light = equipment.place(ctx, { level, type: "builtin:troffer-2x4-led-em@1", at: { x: units.ft(6), y: units.ft(10) }, height: units.ft(9), mark: "L-1" });
    ctx.edit({ type: "create_service_link", linkId: "example.lighting", sourceId: panel.id, members: [{ elementId: light.id }], electrical: { ratingA: 20 } });
    const loads = ctx.read<{ supplyFrom: { text: string } | null }>("electrical.loads", { panel: panel.id });
    ctx.report("P-1 supply", loads.supplyFrom?.text ?? "No supply");
    ctx.label("Feed P-1 from an enclosed breaker");
  },
});
