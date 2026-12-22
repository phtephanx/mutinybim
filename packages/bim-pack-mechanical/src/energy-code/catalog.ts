// SPDX-License-Identifier: Apache-2.0
import { compileStored, loadProvisionSet, parseProvisionSet, provisionSetCatalogRow, provisionSetIds, recordedProvisionSet, type CompiledProvisionSet, type ProvisionSetEntry, type ProvisionSetRow, type ProvisionSetLoad } from "@permitzip/bim-calc";
import type { ModelState } from "@permitzip/bim-kernel";
import type { PackReadScope } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import type { MechanicalPackRead } from "../agent-tools";
import { IECC_2021 } from "./iecc-2021";
import { ENERGY_CODE_SCOPE, HVAC_UNIT_VOCABULARY } from "./vocabulary";

/** Energy codes for cooling units: the ones this add-on supplies, the ones saved in a model, and the read a script writes an amendment from. */

declare module "@permitzip/bim-kernel" {
  interface CatalogEntryTypes {
    energy_code: ProvisionSetEntry & { readonly type: "energy_code" };
  }
}

export const ENERGY_CODE_SETS: readonly ProvisionSetRow[] = [{ vocabulary: HVAC_UNIT_VOCABULARY.id, set: IECC_2021 }];
export const ENERGY_CODE_CATALOG_ROW = provisionSetCatalogRow(ENERGY_CODE_SCOPE, { label: "Energy code", trade: "Mechanical" });

const input = z.strictObject({
  id: z.string().min(1).max(80).optional().describe("A code by id. Default: the project's energy code of record."),
  check: z.unknown().optional().describe("A code to check without saving it."),
});

function load(model: ModelState, args: z.output<typeof input>): ProvisionSetLoad {
  if (args.check !== undefined) {
    const parsed = parseProvisionSet(args.check);
    return parsed.ok ? compileStored(model, ENERGY_CODE_SCOPE, parsed.set) : { ok: false, problem: `${parsed.problems.join(". ")}.` };
  }
  if (args.id !== undefined) return loadProvisionSet(model, ENERGY_CODE_SCOPE, args.id);
  const own = recordedProvisionSet(model, ENERGY_CODE_SCOPE);
  return own.ok ? { ok: true, set: own.set } : { ok: false, problem: own.problem };
}

/** What a formula in a code may read. */
const VOCABULARY = [
  ...HVAC_UNIT_VOCABULARY.facts.map(({ name, label, type, unit }) => ({ name, label, type, ...(unit ? { unit } : {}) })),
  ...(HVAC_UNIT_VOCABULARY.relations ?? []).flatMap((r) => r.fields.map(({ name, label, type, unit }) => ({ name: `${r.row}.${name}`, label: `${label}, in \`any: { in: "${r.name}" }\``, type, ...(unit ? { unit } : {}) }))),
];

export interface EnergyCodeRead {
  /** Every code this model can use. */
  readonly codes: readonly string[];
  /** The code asked for with its amendments applied, or null with the reason in `problem`. */
  readonly code: CompiledProvisionSet["set"] | null;
  /** Local changes to the edition it is based on, each with its reason. */
  readonly amendments: readonly string[];
  readonly problem: string | null;
  readonly vocabulary: typeof VOCABULARY;
}

export const ENERGY_CODE_READ: MechanicalPackRead = {
  id: "mechanical.energy_code",
  label: "Energy code",
  run: (model: ModelState, raw: unknown, scope?: PackReadScope): EnergyCodeRead | { readonly refused: string } => {
    const missing = (["determination", "service_catalog"] as const).filter((k) => !scope?.holdsAll(k));
    if (missing.length > 0) return { refused: `include ${missing.map((k) => `"${k}"`).join(" and ")} in reads.kinds, or set reads.all to true, so a saved code isn't read as missing` };
    const args = input.safeParse(raw ?? {});
    if (!args.success) return { refused: args.error.issues.map((i) => i.message).join("; ") };
    const made = load(model, args.data);
    return {
      codes: provisionSetIds(model, ENERGY_CODE_SCOPE),
      code: made.ok ? made.set.set : null,
      amendments: made.ok ? made.set.amendments.map((a) => a.text) : [],
      problem: made.ok ? null : made.problem,
      vocabulary: VOCABULARY,
    };
  },
};
