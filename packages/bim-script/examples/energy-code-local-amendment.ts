// SPDX-License-Identifier: Apache-2.0
/**
 * Add a place's amendments to an energy code, as data.
 *
 * MutinyBIM supplies IECC 2021 C403 as a set of numbers, tables and formulas.
 * Another edition, a state's changes or a firm's own rule is another set like
 * it, saved from a script. Nothing about it is built in.
 *
 * 1. `mechanical.energyCode` gives a code as data: read its parameter names,
 *    tables, exceptions and what a formula may read before you change one.
 * 2. `mechanical.saveEnergyCode` saves an amended code: the `base` it starts
 *    from, and `changes`, each with its reason. This one lowers the economizer
 *    limit and adds a provision that reads a value MutinyBIM has never heard
 *    of (`refrigerant_leak_alarm`) from the unit's own parameter.
 * 3. `mechanical.energyCodeCheck` runs the same unit under both. Each answer
 *    that rests on a change names it.
 *
 * Without `code`, the check uses the project's energy code of record
 * (`code_of_record.energy`, on Codes of Record), and an amended code whose
 * `jurisdiction` is the project's is used before the plain edition. The check
 * rule `energy-code-option-missing` follows the same record.
 *
 * The city, its amendments and the unit are made up. Transcribe real ones from
 * the adopted text, say where you read them in `source`, and have a licensed
 * professional review the result.
 *
 * Run it: `npm run example -- energy-code-local-amendment`.
 */
import { building, defineScript, documents, equipment, mechanical, parts, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Save a made-up city's energy code amendments and check one synthetic rooftop unit with and without them." },
  reads: { all: true, calc: ["mech.energy_code_check"] },
  parameters: {
    limit_btuh: { type: "number", label: "Local economizer limit, Btu/h", default: 36_000, min: 1_000, max: 54_000 },
  },
  run(ctx, { limit_btuh }) {
    // A 4 ton unit: under the edition's 54,000 Btu/h.
    const rtu = parts.part("Packaged rooftop unit", { type: "4 ton, local code (synthetic)", category: "mechanical_equipment" });
    rtu.box({ length: inch(84), width: inch(48), height: inch(42) });
    rtu.hvacRatings({ heating: "gas", coolingBtuh: 48_000, airflowCfm: 1_600, outdoorAirCfm: 150, seer2: 14 });
    rtu.energyCodeData({ equipmentClass: "packaged_air_conditioner", zoning: "single_zone", economizer: "none" });
    // The code below reads this one by its name.
    rtu.param("refrigerant_leak_alarm", { kind: "boolean", label: "Refrigerant leak alarm", value: false });
    ctx.edit({ type: "save_part_types", label: "RTU-L1 type", types: [{ typeId: "example.energy-code-local", definition: rtu.build() }] });
    const level = building.level(ctx, { name: "Local code roof", elevation: ft(14) });
    equipment.place(ctx, { level, type: "example.energy-code-local", at: { x: ft(2600), y: ft(1560) }, mark: "RTU-L1" });

    const base = mechanical.energyCode(ctx, "iecc_2021");
    const limit = base.code?.parameters.find((p) => p.name === "economizer_from");
    ctx.report("The edition's limit", limit);

    const local = mechanical.saveEnergyCode(ctx, {
      schema: 1,
      id: "example-city-2021",
      label: "Example City energy code (made up)",
      base: "iecc_2021",
      jurisdiction: "Example City (made up)",
      source: "Made up for this example",
      changes: [
        { change: "parameter", name: "economizer_from", value: limit_btuh, unit: "Btu/h", reason: "Example City lowers the economizer limit (made up)", section: "EC-1" },
        { change: "fact", fact: { name: "refrigerant_leak_alarm", of: "item", label: "refrigerant leak alarm", type: "boolean" }, reason: "Read for EC-2" },
        {
          change: "provision",
          reason: "Example City adds a leak alarm (made up)",
          section: "EC-2",
          provision: {
            id: "leak_alarm", label: "Refrigerant leak alarm", section: "EC-2", warn: true,
            cases: [
              { when: `{unit.cooling_capacity_btuh} >= ${limit_btuh} Btu/h`, then: "required", reason: "Units at or above the local limit." },
              { then: "not_required", reason: "Under the local limit." },
            ],
            provided: "{unit.refrigerant_leak_alarm}",
          },
        },
      ],
    });

    const check = (code: string) => mechanical.energyCodeCheck(ctx, { units: ["RTU-L1"], code, climateZone: "4A", occupancy: "all_other", storiesAboveGrade: 1, ventilationHoursPerYear: 4_000 });
    const [edition, amended] = [check("iecc_2021"), check(local)];
    if (!edition.ok || !amended.ok || !amended.tables) throw new Error([...edition.issues, ...amended.issues].map((i) => i.message).join(" "));
    const answers = (r: typeof edition) => new Map(r.units.flatMap((u) => u.checks.map((c) => [c.id, c] as const)));
    const before = answers(edition);
    const changed = [...answers(amended).values()].filter((c) => c.requirement !== before.get(c.id)?.requirement);
    ctx.report("What the local code changes", changed.map((c) => ({ provision: c.label, was: before.get(c.id)?.requirement ?? "not in the edition", now: c.requirement, provided: c.provided, because: c.amendments })));

    const sheet = documents.sheet(ctx, { number: "M-EC2", name: "LOCAL ENERGY CODE CHECK" });
    const view = documents.staticTable(ctx, { ...amended.tables.requirements, name: "Local energy code check, RTU-L1" });
    const size = documents.printedSize(ctx, view);
    documents.place(ctx, sheet, view, { x: units.mm(40 + size.widthMm / 2), y: units.mm(30 + size.heightMm / 2) });
    ctx.label(`${changed.length} answers change under ${amended.code?.label ?? local}`);
  },
});
