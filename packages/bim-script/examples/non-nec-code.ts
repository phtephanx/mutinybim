/**
 * A recorded electrical code MutinyBIM has no tables for.
 *
 * MutinyBIM's electrical tables are the NEC's. When a project records another
 * code (here CSA C22.1, the Canadian Electrical Code), the default is connected
 * loads. A saved panel profile with a reason is an advisory comparison.
 * A recorded UPC does not select IPC tables. This script draws a panel
 * with three receptacles, records the code, then shows what each answer says:
 *
 * 1. `ctx.calc` refuses, names the code as recorded and says there are no
 *    tables for it;
 * 2. `electrical.loads` keeps the connected loads, with no demand factor, and
 *    its rules and notes say why;
 * 3. the printed panel schedule says the same under its totals;
 * 4. asking for an NEC edition still runs it, and a note says it isn't the
 *    recorded code.
 *
 * The same happens for I.S. 10101, BS 7671, IEC 60364 and other wiring codes
 * that clearly aren't the NEC. A project that already records its electrical
 * code keeps that record, and the answers below are for it.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- non-nec-code`.
 */
import { defineScript, units, building, documents, equipment } from "@permitzip/bim-script";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const KEY = "code_of_record.electrical";

interface Loads {
  readonly connectedVa: number;
  readonly demand: { readonly demandVa: number; readonly notes: readonly string[] };
  readonly rules: { readonly id: string; readonly label: string };
  readonly codeNote?: string;
}

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const panel = equipment.place(ctx, { level, type: "builtin:panelboard-125-208-1ph@2", at: at(2, 0), mark: "LP-1" });
    const receptacles = [8, 14, 20].map((x) => equipment.place(ctx, { level, type: "builtin:duplex-receptacle@1", at: at(x, 0) }));
    ctx.edit({ type: "create_service_link", linkId: ctx.id("ckt"), sourceId: panel.id, positions: [1], members: receptacles.map((r) => ({ elementId: r.id, connector: "power" })), electrical: { ratingA: 20 } });

    ctx.note({ publicNote: "Panel LP-1 and its schedule, read under the project's recorded electrical code" });

    // The project's code, in its own words: the name and edition as adopted, and the standard it comes from.
    if (ctx.decisions.query({ subjectId: "model", key: KEY }).length === 0) {
      ctx.decisions.record({
        subject: { kind: "model" },
        key: KEY,
        value: "CSA C22.1:24",
        edition: "24",
        inputs: [{ key: "instrument", value: "CSA C22.1" }],
        reasoning: "Example: the electrical code this project is designed to",
        publicNote: "Example code of record",
        decidedBy: "Example engineer",
      });
    }

    // No edition is named below, so each answer follows the recorded code.
    const feeder = { circuit: "feeder", system: "1ph_3w", voltage_v: 208, continuous_load_a: 40, length_ft: 60 };
    const calc = ctx.calc({ calc: "nec.size_circuit", inputs: feeder });
    const loads = ctx.read<Loads>("electrical.loads", { panel: "LP-1" });

    // Naming an NEC edition is the script's own choice: it runs, and says it isn't the recorded code.
    const asked = ctx.read<Loads>("electrical.loads", { panel: "LP-1", nec_edition: "2023" });

    // The schedule keeps the same rules, so its footer says the same thing.
    const schedule = documents.formSchedule(ctx, { kind: "panel", name: "Panel LP-1", element: panel.id, rules: loads.rules.id });
    const sheet = documents.sheet(ctx, { number: "E-601", name: "Panel schedule" });
    documents.place(ctx, sheet, schedule, { x: units.mm(230), y: units.mm(200) });

    ctx.report("Feeder calc", calc.ok ? `NEC ${calc.run.code?.edition ?? ""} ran` : calc.reason);
    ctx.report("LP-1 loads", { rules: loads.rules.label, connectedVa: Math.round(loads.connectedVa), demandVa: Math.round(loads.demand.demandVa), notes: loads.demand.notes });
    ctx.report("LP-1 under an edition asked for", { rules: asked.rules.label, note: asked.codeNote ?? "none" });
    ctx.label(`LP-1: ${Math.round(loads.connectedVa)} VA connected. ${loads.rules.label}`);
  },
});
