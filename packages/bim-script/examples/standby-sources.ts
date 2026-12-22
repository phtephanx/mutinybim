// SPDX-License-Identifier: Apache-2.0
/**
 * Standby sources: what the generator backs up, and whether every emergency
 * load is traced to a standby source.
 *
 * The script builds a small one-line tree: switchboard MDP feeds panel H1 and
 * the normal side of transfer switch ATS-1; generator GEN-1 feeds the ATS's
 * emergency side; the ATS feeds emergency panel EM-1, which feeds two
 * emergency troffers in the corridor. One exit sign hangs in the corridor on
 * no circuit, and one emergency troffer in the office sits on H1. Then
 * ctx.read("electrical.standby", { source: "GEN-1" }) reports what GEN-1
 * backs up (through the ATS's emergency side) and the emergency loads that
 * nothing standby reaches, in words.
 *
 * A load is traced when one of the parts its links lead up to is a
 * generator, UPS or inverter. A switch alone is insufficient. A load whose
 * electrical.emergency_mode is battery_pack carries its own source. Nothing
 * else counts: a type named "battery" with no recorded mode is a finding.
 *
 * Set `showcase` to true to check the Showcase instead: what its data hall's
 * UPS-A1 backs up, and which emergency lights and exit signs have their
 * own battery packs. It changes nothing.
 *
 * Set declareInverter to true on a disposable model to add a generic inverter
 * and declare it as a standby source. It has no circuits, so it backs up no load.
 * Run it: `npm run example -- standby-sources`.
 */
import { building, defineScript, electrical, equipment, parts, units, type ScriptContext } from "@permitzip/bim-script";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const box = (x0: number, x1: number, y0: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

interface Part { readonly name: string; readonly room: string | null; readonly note?: string }
interface Standby {
  readonly sources: readonly { readonly name: string; readonly kind: string }[];
  readonly backedUp: { readonly source: { readonly name: string }; readonly equipment: readonly Part[]; readonly loads: readonly Part[]; readonly alsoServed: readonly Part[] } | null;
  readonly lifeSafety: { readonly traced: number; readonly onOwnBattery: number; readonly findings: readonly { readonly name: string; readonly room: string | null; readonly says: string }[] };
  readonly basis: string;
}

export default defineScript({
  kind: "layout",
  // The check follows every circuit up from each emergency load and down from the source.
  reads: { levels: true, kinds: ["level", "part", "part_type", "service_link", "room", "space"] },
  parameters: {
    showcase: { type: "boolean", label: "Check Showcase UPS-A1 instead of building a one-line tree", default: false },
    declareInverter: { type: "boolean", label: "Add a standalone inverter instead (disposable model only)", default: false },
  },
  run(ctx, { showcase, declareInverter }) {
    if (declareInverter && !showcase) {
      ctx.note({ publicNote: "Show how a declared source enters the inventory without supplying any loads." });
      ctx.label("Declare an unconnected inverter");
      const unit = parts.part("Inverter", { type: "Example", category: "electrical_equipment" });
      unit.box({ length: units.in(24), width: units.in(12), height: units.in(36) });
      ctx.edit({ type: "save_part_types", types: [{ typeId: "example.inverter", definition: unit.build() }] });
      const source = equipment.place(ctx, { type: "example.inverter", level: "L1", at: at(4, 4), mark: "INV-1" });
      electrical.setStandbyRole(ctx, source, "inverter");
      ctx.report("Declared inverter", ctx.read<Standby>("electrical.standby", { source: source.id }).backedUp);
      return;
    }
    if (!showcase) buildTree(ctx);

    const r = ctx.read<Standby>("electrical.standby", { source: showcase ? "UPS-A1" : "GEN-1" });
    ctx.report("Standby sources", r.sources);
    if (r.backedUp) {
      ctx.report(`${r.backedUp.source.name} backs up`, {
        equipment: r.backedUp.equipment.map((p) => p.name),
        loads: r.backedUp.loads.map((p) => ({ name: p.name, room: p.room })),
        alsoServed: r.backedUp.alsoServed.map((p) => ({ name: p.name, why: p.note })),
      });
    }
    ctx.report("Emergency loads", { traced: r.lifeSafety.traced, onOwnBattery: r.lifeSafety.onOwnBattery, untraced: r.lifeSafety.findings.length });
    // Bound the detailed sample so a large model retains its full totals.
    const sample = r.lifeSafety.findings.slice(0, 5);
    ctx.report("Not traced to a standby source", { sample, omitted: r.lifeSafety.findings.length - sample.length });
    if (showcase) return;
    ctx.label(`GEN-1 backs up ${r.backedUp?.loads.length ?? 0} loads; ${r.lifeSafety.findings.length} emergency loads reach no standby source`);
  },
});

/** MDP → H1 and ATS-1 (normal); GEN-1 → ATS-1 (emergency) → EM-1 → two corridor troffers; an unfed exit sign; an office emergency troffer on H1. */
function buildTree(ctx: ScriptContext): void {
  const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
  building.walls(ctx, { level, points: box(0, 40, 0, 24), closed: true, thickness: units.in(8), height: ft(12) });
  building.walls(ctx, { level, points: [at(0, 8), at(40, 8)], thickness: units.in(5), height: ft(12) });
  building.room(ctx, { level, number: "100", name: "Corridor", outline: box(0, 40, 0, 8) });
  building.room(ctx, { level, number: "101", name: "Office", outline: box(0, 40, 8, 24) });

  const named = (type: string, x: number, y: number, name: string) => equipment.place(ctx, { level, type, at: at(x, y), mark: name, values: { panel_name: name } });
  const mdp = named("builtin:switchboard-800-480@1", 4, 23, "MDP");
  const h1 = named("builtin:panelboard-225-480@1", 9, 23, "H1");
  const em1 = named("builtin:panelboard-225-480@1", 12, 23, "EM-1");
  const ats = named("builtin:ats-400-480@1", 16, 23, "ATS-1");
  const gen = named("builtin:generator-150kw-480@1", 30, 20, "GEN-1");
  const light = (x: number, y: number, mark: string) => equipment.place(ctx, { level, type: "builtin:troffer-2x4-led-em@1", at: at(x, y), height: ft(9), mark });
  const c1 = light(10, 4, "EM-A");
  const c2 = light(30, 4, "EM-B");
  const office = light(20, 16, "F-9");
  equipment.place(ctx, { level, type: "builtin:exit-sign-led@1", at: at(38, 4), height: ft(8), mark: "EX-1" });

  ctx.note({ publicNote: "Model a small panel tree with a generator so emergency loads can be traced to a standby source." });
  ctx.edit({ type: "create_service_link", linkId: "fdr-h1", sourceId: mdp.id, positions: [1, 3, 5], members: [{ elementId: h1.id }], electrical: { ratingA: 100 }, description: "Feeder to H1" });
  ctx.edit({ type: "create_service_link", linkId: "fdr-ats-n", sourceId: mdp.id, positions: [2, 4, 6], members: [{ elementId: ats.id, connector: "normal" }], electrical: { ratingA: 100 }, description: "ATS-1 normal" });
  ctx.edit({ type: "create_service_link", linkId: "fdr-ats-e", sourceId: gen.id, members: [{ elementId: ats.id, connector: "emergency" }], electrical: { ratingA: 100 }, description: "ATS-1 emergency" });
  ctx.edit({ type: "create_service_link", linkId: "fdr-em1", sourceId: ats.id, members: [{ elementId: em1.id }], electrical: { ratingA: 100 }, description: "Feeder to EM-1" });
  ctx.edit({ type: "create_service_link", linkId: "ckt-em", sourceId: em1.id, positions: [1], members: [{ elementId: c1.id }, { elementId: c2.id }], electrical: { ratingA: 20 }, description: "Corridor emergency lighting" });
  ctx.edit({ type: "create_service_link", linkId: "ckt-office", sourceId: h1.id, positions: [1], members: [{ elementId: office.id }], electrical: { ratingA: 20 }, description: "Office lighting" });
}
