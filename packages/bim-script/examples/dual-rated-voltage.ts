/**
 * Dual-rated voltage: a 208/230 V air handler on a 120/208 V unit panel.
 *
 * Most residential split systems, air handlers and heat pumps are rated
 * 208/230 V: they run on a 208 V or a 240 V system. Their power connector
 * lists both ratings, `voltage: [208, 230]`, so a 120/208 V single-phase
 * panel can serve them (a 230 V-only unit is refused there). The load is
 * read at the voltage the panel supplies: the nameplate MCA of 20 A is
 * 20 A x 208 V = 4,160 VA on this panel, so the circuit carries 20 A, not
 * 20 x 230 / 208. Tags and schedules print "208/230 V 1PH".
 *
 * The MCA and MOCP are made up for the example, not taken from a catalog.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- dual-rated-voltage`.
 */
import { defineScript, units, building, equipment, parts } from "@permitzip/bim-script";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const NEC = "2023";

interface Loads {
  readonly connectedVa: number;
  readonly links: readonly { readonly linkId: string; readonly members: readonly { readonly name: string; readonly va: number; readonly from: string }[] }[];
}

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // A dwelling unit's 120/208 V single-phase, 3-wire panel (fed from a 208Y/120 V building service).
    const panel = equipment.place(ctx, { level, type: "builtin:panelboard-125-208-1ph@3", at: at(2, 0), mark: "LP-1A" });

    // The air handler's part type: one 2-pole power connector rated at both voltages.
    const ah = parts.part("Air handler", { type: "2 ton, 208/230 V", category: "mechanical_equipment" });
    ah.box({ length: units.in(21), width: units.in(21), height: units.in(45) });
    ah.param("mca", { label: "MCA", value: 20, unit: "a" });
    ah.param("mocp", { label: "MOCP", value: 30, unit: "a" });
    ah.connector("top", { id: "power", label: "Power", domain: "electrical", systemKind: "power", shape: "none", voltage: [208, 230], poles: 2, role: "load" });
    ctx.edit({ type: "save_part_types", label: "Air handler, 208/230 V", types: [{ typeId: "example.air-handler.208-230", definition: ah.build() }] });
    const unit = equipment.place(ctx, { level, type: "example.air-handler.208-230", at: at(10, 4), mark: "1A-AH" });

    // Circuit it from the 120/208 V panel: two poles, breaker at the nameplate MOCP.
    ctx.edit({ type: "create_service_link", linkId: "ckt-1a-ah", sourceId: panel.id, members: [{ elementId: unit.id, connector: "power" }], electrical: { ratingA: 30 } });

    // Its load on the panel: MCA x the 208 V the panel supplies.
    const loads = ctx.read<Loads>("electrical.loads", { panel: "LP-1A", nec_edition: NEC });
    const member = loads.links.find((l) => l.linkId === "ckt-1a-ah")?.members[0];
    const va = member?.va ?? 0;
    ctx.report("1A-AH on LP-1A", { va: Math.round(va), amps: Math.round((va / 208) * 10) / 10, from: member?.from ?? "none" });
    ctx.label(`1A-AH (208/230 V) on LP-1A (120/208 V): ${Math.round(va)} VA, ${Math.round((va / 208) * 10) / 10} A`);
  },
});
