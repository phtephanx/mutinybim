/**
 * Record an electrical code edition that calculations resolve, and one code
 * that they don't.
 *
 * MutinyBIM bundles calculation tables for NFPA 70 (NEC) 2020 and 2023,
 * IPC 2021 and IFGC 2021. The Codes of Record form (Project › Codes &
 * Sign-off › Edit Codes of Record) lists exactly those for Electrical,
 * Plumbing and Fuel gas, and saves a pick in the words below: the value is
 * "<instrument> <edition>", with `instrument` and `edition` inputs. A script
 * records a code the same way, with `ctx.decisions.record` on the model key
 * `code_of_record.<discipline>`.
 *
 * Existing decisions are left alone. On a new model:
 * 1. The electrical code is recorded as NFPA 70 (NEC) 2023. `ctx.calc` names
 *    no edition, so it reads that record, runs under NEC 2023, and its
 *    "Code edition" step says where the edition came from.
 * 2. The plumbing code is recorded as the UPC, a code MutinyBIM has no
 *    tables for. It is still recorded, and a plumbing calculation that names
 *    no edition stops and says why. The form says so before it is saved.
 *
 * Run it: `npm run example -- code-of-record-edition`.
 */
import { defineScript, type ScriptContext } from "@permitzip/bim-script";

/** What the Codes of Record form saves for a code, so the record reads back the same way. */
function recordCode(ctx: ScriptContext, discipline: string, instrument: string, edition: string) {
  const key = `code_of_record.${discipline}`;
  if (ctx.decisions.query({ subjectId: "model", key }).length > 0) return;
  ctx.decisions.record({
    subject: { kind: "model" },
    key,
    value: `${instrument} ${edition}`,
    edition,
    inputs: [{ key: "instrument", value: instrument }, { key: "edition", value: edition }],
    reasoning: `Example: the project's ${discipline.replace(/_/g, " ")} code of record`,
    publicNote: "Example code of record",
    decidedBy: "Example engineer",
  });
}

export default defineScript({
  kind: "layout",
  reads: { kinds: ["determination"] },
  parameters: {},
  run(ctx) {
    recordCode(ctx, "electrical", "NFPA 70 (NEC)", "2023");
    recordCode(ctx, "plumbing", "UPC", "2021");

    // No edition named: each calculation follows the recorded code.
    const feeder = ctx.calc({ calc: "nec.size_circuit", inputs: { circuit: "feeder", system: "3ph_4w", voltage_v: 480, continuous_load_a: 100, length_ft: 250 } });
    const drain = ctx.calc({ calc: "plumbing.size_drain", inputs: { role: "building_drain", dfu: 88, slope_in_per_ft: 0.125, serves_water_closet: true } });

    ctx.report("Electrical", feeder.ok
      ? { ran: `NEC ${feeder.run.code?.edition ?? ""}`, codeEdition: feeder.run.steps.find((s) => s.label === "Code edition")?.detail ?? null }
      : { refused: feeder.reason });
    ctx.report("Plumbing", drain.ok ? { ran: `IPC ${drain.run.code?.edition ?? ""}` } : { refused: drain.reason });
    ctx.label(feeder.ok ? `Feeder calculation used NEC ${feeder.run.code?.edition ?? ""}` : "Feeder calculation refused");
  },
});
