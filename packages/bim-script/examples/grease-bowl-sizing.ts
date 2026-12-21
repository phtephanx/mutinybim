// SPDX-License-Identifier: Apache-2.0
// Synthetic equipment study. One drain load covers all three equal compartments.
// Check the real bowl dimensions and drain-down time before selecting equipment.
import { building, defineScript, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  parameters: {},
  reads: { levels: true, kinds: ["part", "part_type"], calc: ["plumbing.grease_interceptor"] },
  notes: { publicNote: "Check a synthetic three-compartment sink against a 100 gpm interceptor." },
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const sinkType = parts.part("Study sink", { type: "Three bowls", category: "plumbing_fixture" });
    sinkType.box({ length: units.in(90), width: units.in(24), height: units.in(16) });
    sinkType.connector("bottom", { id: "w", label: "Waste", domain: "pipe", systemKind: "sanitary", shape: "round", diameter: units.in(2), flowDirection: "out" });
    // Use the live grease interceptor sheet's input fields. Inches here are numeric
    // parameters, distinct from the outer geometry and the millimetres stored for lengths.
    sinkType.param("bowl_length_in", { label: "Bowl length (in)", value: 28 });
    sinkType.param("bowl_width_in", { label: "Bowl width (in)", value: 20 });
    sinkType.param("bowl_depth_in", { label: "Bowl depth (in)", value: 14 });
    sinkType.param("bowl_count", { label: "Bowls", value: 3 });
    const typeId = ctx.id("study-sink");
    ctx.edit({ type: "save_part_types", label: "Sink sizing study", types: [{ typeId, definition: sinkType.build() }] });
    const sink = equipment.place(ctx, { level, type: typeId, at: { x: units.ft(700), y: units.ft(700) }, height: units.in(20), mark: "SK-STUDY" });
    const gi = equipment.place(ctx, { level, type: "builtin:plumbing-grease-interceptor@1", at: { x: units.ft(712), y: units.ft(700) }, mark: "GI-STUDY" });
    // Name the interceptor before routing. Its starter body is for coordination only.
    ctx.edit({ type: "create_load", loads: [{ id: ctx.id("drain"), mark: "SK-STUDY", anchor: { kind: "part", partId: sink.id, connector: "w" }, values: { dfu: 4 }, servedBy: gi.id }] });
    const result = ctx.calc({ calc: "plumbing.grease_interceptor", plumbingEdition: "2021", inputs: { interceptor_id: gi.id, drain_down_min: 2, rated_gpm: 100 } });
    if (!result.ok) throw new Error(result.reason);
    const flow = result.run.values.find(v => v.key === "required_gpm" && v.unit === "gpm")?.value;
    if (typeof flow !== "number") throw new Error(result.run.issues.map(i => i.message).join(" ") || "No drain flow returned.");
    ctx.report("Grease interceptor sizing", { sink: sink.id, interceptor: gi.id, flowGpm: flow, issues: result.run.issues });
    ctx.label(`Three-bowl sink at two minutes needs ${flow} gpm`);
  },
});
