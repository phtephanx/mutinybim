// SPDX-License-Identifier: Apache-2.0
/**
 * Electrical outage: what loses power when a breaker opens.
 *
 * The script builds a small plant: a distribution panel MDP feeding panel
 * HP-1 on breaker 1,3,5; HP-1 feeds a rooftop unit RTU-1 in room 101
 * Mechanical, and a lighting circuit of two troffers in room 102 Office, one
 * of them on its own battery pack. Then it opens MDP-1,3,5 with
 * ctx.read("electrical.outage", { breaker }) and reports the panels and loads
 * that go dark, room by room, and what stays on and why.
 *
 * A part stays on only for a reason the model records: another power input
 * served by a link the outage does not reach (a transfer switch's second
 * source), or electrical.emergency_mode set to battery_pack. Nothing is
 * guessed.
 *
 * Set `showcase` to true to read the Showcase instead (opening MDP-1,3,5, the
 * feeder to HP-1, on sheet E-201); it changes nothing.
 *
 * Run it: `npm run example -- electrical-outage`.
 */
import { building, defineScript, electrical, equipment, units, type ScriptContext } from "@permitzip/bim-script";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const box = (x0: number, x1: number) => [at(x0, 0), at(x1, 0), at(x1, 20), at(x0, 20)];

interface OutagePart { readonly name: string; readonly category: string; readonly via: string; readonly room: string | null; readonly note?: string }
interface Outage {
  readonly opened: { readonly name: string };
  readonly linksDown: readonly { readonly name: string }[];
  readonly equipmentDown: readonly OutagePart[];
  readonly lost: readonly OutagePart[];
  readonly held: readonly OutagePart[];
  readonly rooms: readonly { readonly room: string; readonly lost: readonly string[]; readonly categories: readonly string[] }[];
  readonly outsideRooms: readonly string[];
  readonly basis: string;
}

export default defineScript({
  kind: "layout",
  // The outage follows every circuit down to the rooms its loads stand in.
  reads: { levels: true, kinds: ["level", "part", "part_type", "service_link", "room", "space"] },
  parameters: { showcase: { type: "boolean", label: "Read the Showcase (open MDP-1,3,5, the feeder to HP-1) instead of building a plant", default: false } },
  run(ctx, { showcase }) {
    if (!showcase) buildPlant(ctx);

    const out = ctx.read<Outage>("electrical.outage", { breaker: "MDP-1,3,5" });
    ctx.report("Opened", out.opened.name);
    ctx.report("Equipment that loses supply", out.equipmentDown.map((p) => ({ name: p.name, via: p.via, room: p.room })));
    ctx.report("Loads that go dark", out.lost.map((p) => ({ name: p.name, category: p.category, via: p.via, room: p.room, ...(p.note ? { note: p.note } : {}) })));
    ctx.report("Rooms that lose service", out.rooms);
    ctx.report("Stays on", out.held.map((p) => ({ name: p.name, why: p.note })));
    ctx.report("Outside any room", out.outsideRooms);
    if (showcase) return;
    ctx.label(`${out.opened.name} open: ${out.equipmentDown.length} panel and ${out.lost.length} loads dark in ${out.rooms.length} rooms, ${out.held.length} on battery`);
  },
});

/** MDP → HP-1 → RTU-1 (room 101) and two troffers (room 102), one on a battery pack. */
function buildPlant(ctx: ScriptContext): void {
  const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
  building.walls(ctx, { level, points: box(0, 40), closed: true, thickness: units.in(8), height: ft(12) });
  building.walls(ctx, { level, points: [at(16, 0), at(16, 20)], thickness: units.in(5), height: ft(12) });
  building.room(ctx, { level, number: "101", name: "Mechanical", outline: box(0, 16) });
  building.room(ctx, { level, number: "102", name: "Office", outline: box(16, 40) });

  const mdp = equipment.place(ctx, { level, type: "builtin:panelboard-225-480@1", at: at(2, 19), mark: "MDP", values: { panel_name: "MDP" } });
  const hp = equipment.place(ctx, { level, type: "builtin:panelboard-225-480@1", at: at(5, 19), mark: "HP-1", values: { panel_name: "HP-1" } });
  const rtu = equipment.place(ctx, { level, type: "builtin:rtu-5-ton@1", at: at(8, 8), mark: "RTU-1" });
  const f1 = equipment.place(ctx, { level, type: "builtin:troffer-2x4-led-em@1", at: at(24, 10), height: ft(9), mark: "F-1" });
  const f2 = equipment.place(ctx, { level, type: "builtin:troffer-2x4-led-em@1", at: at(32, 10), height: ft(9), mark: "F-2" });
  electrical.setLuminaireIes(ctx, f2, { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, egressFixture: true });

  ctx.note({ publicNote: "Model a small panel tree so the outage of one breaker can be traced." });
  ctx.edit({ type: "create_service_link", linkId: "fdr-hp1", sourceId: mdp.id, positions: [1, 3, 5], members: [{ elementId: hp.id }], electrical: { ratingA: 100 }, description: "Feeder to HP-1" });
  ctx.edit({ type: "create_service_link", linkId: "ckt-rtu1", sourceId: hp.id, positions: [1, 3, 5], members: [{ elementId: rtu.id }], electrical: { ratingA: 40 }, description: "RTU-1" });
  ctx.edit({ type: "create_service_link", linkId: "ckt-ltg", sourceId: hp.id, positions: [7], members: [{ elementId: f1.id }, { elementId: f2.id }], electrical: { ratingA: 20 }, description: "Office lighting" });
}
