/**
 * Demand profile: one panel's load worked three ways.
 *
 * A demand profile is the set of rules that turns everything connected
 * below a panel into its calculated load, written as data. This script
 * draws a small tenant space with a panel and its receptacles, then reads
 * the panel's load:
 *
 * 1. under the code's standard method for the edition;
 * 2. under a profile derived for this project: the standard method with one
 *    line changed, and the engineer's reason printed on that line;
 * 3. under a whole profile written for this project, with a formula rule
 *    that reads the floor area as a fact.
 *
 * Then it saves the derived profile in the project (a `demand_profile`
 * catalog record) and prints the panel schedule under it: the record's name
 * is what the schedule stores, and a read can ask for it by that name.
 * Last, the panel itself names the saved profile with a reason, so every
 * schedule, tag and read of that panel uses it and prints the reason.
 * It also lists the load classes a profile line can name (an open list:
 * add-ons register more).
 *
 * The figures in the two project profiles are made up for the example.
 * They are firm decisions, not code values, and each says so in its
 * citation.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- demand-profile`.
 */
import { defineScript, units, building, documents, electrical, equipment } from "@permitzip/bim-script";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const box = (x0: number, x1: number) => [at(x0, 0), at(x1, 0), at(x1, 20), at(x0, 20)];
const NEC = "2023";

interface Loads {
  readonly connectedVa: number;
  readonly demand: { readonly demandVa: number; readonly lines: readonly { readonly key: string; readonly demandVa: number; readonly basis: string; readonly cite: readonly string[] }[]; readonly notes: readonly string[] };
  readonly rules: { readonly id: string; readonly label: string };
}

const decided = (detail: string) => [{ source: "design_criteria", code: "Example project criteria", edition: null, clause: "made-up figure for this example", detail }];

/** The standard method with the receptacle line changed, and why. */
const LAB_BENCHES = {
  id: "example.lab-benches",
  label: "Lab bench demand",
  version: "1",
  base: `nec-${NEC}`,
  overrides: [{ line: "receptacle", rule: { kind: "factor", factor: 0.8 }, reason: "Metered diversity on comparable bench circuits", by: "Example engineer" }],
};

/** A whole profile: every class pooled, half of it plus an allowance per square metre of floor. */
const BY_AREA = {
  schema: 2,
  id: "example.by-area",
  label: "Demand by floor area",
  version: "1",
  verification: { status: "firm", note: "Made up for the example script. Not a code value." },
  loadUnit: { kind: "power_apparent", unit: "VA" },
  continuous: { factor: 1.25, classes: ["lighting"] },
  facts: [{ name: "floor_area", label: "Floor area served", kind: "area", unit: "m2" }],
  lines: [
    {
      key: "all",
      label: "All loads",
      classes: ["lighting", "receptacle", "kitchen", "motor", "hvac", "heating", "cooling", "other"],
      rule: { kind: "formula", expression: "{total} * 0.5 + {fact.floor_area} * 10 VA/m2" },
      cite: decided("half the connected load plus 10 VA per square metre"),
    },
  ],
  unlisted: { rule: "refuse", key: "unlisted", label: "Unlisted", cite: decided("every class is on a line") },
};

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // A 40 ft x 20 ft tenant space split into a lab and an office.
    building.walls(ctx, { level, points: box(0, 40), closed: true, thickness: units.in(6), height: ft(10) });
    building.walls(ctx, { level, points: [at(24, 0), at(24, 20)], thickness: units.in(4), height: ft(10) });
    const lab = building.room(ctx, { level, number: "101", name: "Lab", outline: box(0, 24) });
    const office = building.room(ctx, { level, number: "102", name: "Office", outline: box(24, 40) });
    const panel = equipment.place(ctx, { level, type: "builtin:panelboard-125-208-1ph@3", at: at(2, 19.5), onWall: "nearest", height: units.in(48), mark: "LP-1" });

    // Receptacles along the walls, each room on its own circuit.
    const proposal = ctx.propose("electrical.receptacles", { typeId: "builtin:duplex-receptacle@1", roomIds: [lab, office], options: { mode: "dwelling", edition: NEC } });
    ctx.acceptGhosts(proposal.ghosts, proposal.summary);
    ctx.edit({ type: "save_catalog_entry", entry: { type: "circuit_template", name: "Tenant space", description: "Each room's receptacles on their own circuit", rules: [{ room: "lab", devices: "receptacles" }, { room: "office", devices: "receptacles" }] } });
    const circuits = ctx.read<{ command: unknown }>("electrical.circuit_template_plan", { template: "Tenant space", units: [{ panel: "LP-1", rooms: ["101", "102"] }] });
    ctx.editSteps(circuits.command);

    // The same panel, three sets of rules. Nothing is saved by a read.
    const standard = ctx.read<Loads>("electrical.loads", { panel: "LP-1", nec_edition: NEC });
    const derived = ctx.read<Loads>("electrical.loads", { panel: "LP-1", nec_edition: NEC, profile: LAB_BENCHES });
    const floorAreaM2 = 40 * 20 * 0.092903;
    const byArea = ctx.read<Loads>("electrical.loads", { panel: "LP-1", nec_edition: NEC, profile: BY_AREA, facts: { floor_area: floorAreaM2 } });

    // Keep the derived profile with the project. The record's name is the profile's id; the edition is the code
    // whose conductor and device tables go with it. Saving it again changes every schedule that names it.
    electrical.saveDemandProfile(ctx, { profile: LAB_BENCHES, edition: NEC, description: "Bench circuits, by metered diversity (example figure)" });
    const saved = ctx.read<Loads>("electrical.loads", { panel: "LP-1", profile: LAB_BENCHES.id });
    documents.formSchedule(ctx, { kind: "panel", element: panel.id, name: "Panel LP-1: lab bench demand", rules: LAB_BENCHES.id });

    // The panel names the profile as its own, with the reason. A read that asks for no method now follows the panel,
    // and the schedule prints "Set on LP-1: <reason>". Without a reason the profile is not used and the schedule says so.
    electrical.setDemandProfile(ctx, panel, { profile: LAB_BENCHES.id, reason: "Bench circuits are metered together" });
    // Review the same subtotal without selecting a device or feeder.
    const inventory = ctx.read<{ sizingA: number | null; demand: { demandVa: number; minimumDeviceA: number | null; sizingHold?: { code: string } } }>(
      "electrical.loads", { panel: "LP-1", nec_edition: NEC, profile: { ...LAB_BENCHES, id: "example.review", inventoryOnly: true } },
    );
    ctx.report("Inventory only", { subtotalVa: inventory.demand.demandVa, sizingA: inventory.sizingA, deviceA: inventory.demand.minimumDeviceA, hold: inventory.demand.sizingHold });
    const onPanel = ctx.read<Loads>("electrical.loads", { panel: "LP-1", nec_edition: NEC });

    // The load classes a profile line can name: the eight the standard method has a row for, and any an add-on
    // registers (a range, a dryer, EV charging). The standard method counts a class it has no row for at 100% on
    // its "unlisted" line and says so in the notes; a reduced factor for it is a line in a profile like the two above.
    const classes = ctx.read<{ load_classes: readonly { id: string; label: string }[] }>("electrical.catalog", { kind: "load_classes" }).load_classes;

    const row = (r: Loads) => ({ rules: r.rules.label, connectedVa: Math.round(r.connectedVa), demandVa: Math.round(r.demand.demandVa), lines: r.demand.lines.map((l) => `${l.key}: ${Math.round(l.demandVa)} VA (${l.basis}) [${l.cite[0] ?? "no citation"}]`), notes: r.demand.notes });
    ctx.report("Panel LP-1 under three demand profiles", { standard: row(standard), derived: row(derived), byArea: row(byArea), savedByName: row(saved), setOnPanel: row(onPanel), loadClasses: classes.map((c) => `${c.id}: ${c.label}`) });
    ctx.label(`LP-1 ${Math.round(standard.connectedVa)} VA connected: ${Math.round(standard.demand.demandVa)} VA standard, ${Math.round(derived.demand.demandVa)} VA lab benches, ${Math.round(byArea.demand.demandVa)} VA by area`);
  },
});
