// SPDX-License-Identifier: Apache-2.0

import { defineCalc, loadProvisionSet, recordedProvisionSet, type CalcIssue, type CalcValue, type Citation, type CompiledProvisionSet, type ProvisionResult } from "@permitzip/bim-calc";
import type { ModelState } from "@permitzip/bim-kernel";
import { ENERGY_CODE_INPUT_DEFS, energyCodeValueIssue } from "@permitzip/bim-pack-thermal";
import { z } from "zod";
import { declaredFacts, energyCodeProject, energyCodeUnits, evaluateEnergyCode, selectEnergyCodeUnits } from "./read-units";
import { comcheckTable, ENERGY_CODE_REVIEW_NOTE, energyCodeStatus, energyCodeStatusText, openItemsTable, overallStatusText, requirementsTable, type CheckedUnit, type EnergyCodeTable } from "./tables";
import { ENERGY_CODE_SCOPE } from "./vocabulary";

const value = z.union([z.number(), z.string().max(400), z.boolean()]);
const energyCodeInput = z
  .object({
    units: z.array(z.string().min(1).max(128)).min(1).max(50).optional().describe("Placed units by id or mark, or part type ids. Default: every placed fan cooling unit."),
    code_basis: z.string().min(1).max(80).optional().describe('The code to check against, by id, such as "iecc_2021" or one saved with mechanical.saveEnergyCode. Default: the project\'s energy code of record (code_of_record.energy). With neither, the check doesn\'t run.'),
    climate_zone: z.string().min(1).max(20).optional().describe('Climate zone such as "4A", as the code names it. Default: the site\'s stated zone. An estimated zone is never used.'),
    occupancy: z.enum(["all_other", "group_r"]).optional().describe("Group R, or any other occupancy. When left out, all other is used and the result says so."),
    stories_above_grade: z.number().int().min(1).max(200).optional().describe("Stories above grade plane."),
    ventilation_hours_per_year: z.number().min(0).max(8784).optional().describe("Hours a year the ventilation runs."),
    project: z.record(z.string().min(1).max(64), value).optional().describe("Values for the project facts the code declares itself, by name."),
    given: z.record(z.string().min(1).max(128), z.record(z.string().min(1).max(64), value)).optional().describe("Values for a unit the model doesn't hold yet, by the unit's id or mark, then parameter name."),
  })
  .strict();

export interface EnergyCodeCheckDetail {
  /** The code used. `notes` says what a reviewer should know about the choice. */
  readonly code: { readonly id: string; readonly label: string; readonly jurisdiction: string | null; readonly source: string | null; readonly chosen: "named" | "code_of_record"; readonly notes: readonly string[]; /** Every local change to the edition it is based on. */ readonly amendments: readonly string[] };
  readonly climateZone: string | null;
  readonly climateZoneNote: string;
  readonly occupancy: "all_other" | "group_r";
  readonly occupancyAssumed: boolean;
  readonly units: readonly Omit<CheckedUnit, "data">[];
  /** Provisions over all the units together. */
  readonly overall: readonly ProvisionResult[];
  /** Cooling parts left out, with why. */
  readonly skipped: readonly string[];
  readonly notChecked: readonly string[];
  readonly tables: { readonly requirements: EnergyCodeTable; readonly openItems: EnergyCodeTable; readonly comcheck: EnergyCodeTable };
}

interface ChosenCode { readonly set: CompiledProvisionSet; readonly chosen: "named" | "code_of_record"; readonly notes: readonly string[] }

/** The code named, else the project's own. Never a default edition: words when there is neither. */
function chooseCode(model: ModelState, id: string | undefined): ChosenCode | string {
  if (id !== undefined) {
    const made = loadProvisionSet(model, ENERGY_CODE_SCOPE, id);
    return made.ok ? { set: made.set, chosen: "named", notes: [] } : made.problem;
  }
  const own = recordedProvisionSet(model, ENERGY_CODE_SCOPE);
  return own.ok ? { set: own.set, chosen: "code_of_record", notes: own.notes } : `${own.problem} ${own.recorded ? "Save one with mechanical.saveEnergyCode, or name another" : "Record it on Codes of Record, or name a code"} with code_basis.`;
}

/** A value given for a fact the code declares, in words when it can't be used. */
function declaredIssue(set: CompiledProvisionSet, of: "item" | "project", name: string, v: string | number | boolean): string | null {
  const fact = declaredFacts(set, of).find((f) => f.name === name);
  if (!fact) return `"${name}" isn't a value this check reads`;
  const want = fact.type === "quantity" ? "number" : fact.type === "text" ? "string" : "boolean";
  return typeof v === want ? null : `${name} is ${fact.type === "quantity" ? `a number${fact.unit ? `, ${fact.unit}` : ""}` : fact.type === "text" ? "text" : "true or false"}`;
}

const sentence = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;

export const energyCodeCheckCalc = defineCalc({
  id: "mech.energy_code_check",
  version: "1.0.0",
  domain: "mechanical",
  title: "HVAC equipment energy code check",
  summary:
    "Checks each fan cooling unit's published capacity, efficiency, airflows, fans, dampers and controls against the project's energy code of record, or a code you name. Codes are data: IECC 2021 C403 is supplied, and a script saves another edition or a place's amendments. Each answer is required, not required or unknown, with the section, the input used, whether the product provides it, and any local change it rests on. A missing input is unknown, never a pass. Also gives the values to type into COMcheck; nothing is sent there. Needs licensed review against the locally adopted, amended code.",
  codeFamily: null,
  needsModel: true,
  input: energyCodeInput,
  example: { units: ["RTU-1"], code_basis: "iecc_2021", climate_zone: "4A" },
  run: (args, ctx) => {
    const refuse = (message: string) => ({ values: [], steps: [], issues: [{ severity: "error" as const, message, cite: [] }], detail: null });
    if (!ctx.model) return refuse("The energy code check needs a model.");
    const model = ctx.model;
    const code = chooseCode(model, args.code_basis);
    if (typeof code === "string") return refuse(code);
    const { set } = code;
    const { label } = set.set;
    const cite = (section: string): readonly Citation[] => [{ source: "code", code: set.set.instrument, edition: set.set.edition, clause: section, text: `${label}: ${section}` }];
    for (const [ref, values] of Object.entries(args.given ?? {})) {
      for (const [name, v] of Object.entries(values)) {
        const def = ENERGY_CODE_INPUT_DEFS.find((d) => d.name === name);
        const issue = def ? energyCodeValueIssue(def, v) : declaredIssue(set, "item", name, v);
        if (issue) return refuse(`${ref}: ${issue}.`);
      }
    }
    for (const [name, v] of Object.entries(args.project ?? {})) {
      const issue = declaredIssue(set, "project", name, v);
      if (issue) return refuse(`project: ${issue}.`);
    }
    const found = energyCodeUnits(model);
    const selection = selectEnergyCodeUnits(model, found, args.units, args.given);
    if (typeof selection === "string") return refuse(selection);
    const { units } = selection;
    if (units.length === 0) return refuse(`No fan cooling unit to check: a part that states cooling and supply airflow.${found.skipped.length > 0 ? ` Left out: ${found.skipped.slice(0, 5).join("; ")}.` : ""}`);

    const project = energyCodeProject(model, {
      ...(args.occupancy ? { occupancy: args.occupancy } : {}),
      ...(args.climate_zone !== undefined ? { climateZone: args.climate_zone } : {}),
      ...(args.stories_above_grade !== undefined ? { storiesAboveGrade: args.stories_above_grade } : {}),
      ...(args.ventilation_hours_per_year !== undefined ? { ventilationHoursPerYear: args.ventilation_hours_per_year } : {}),
      ...(args.project ? { extra: args.project } : {}),
    });
    const report = evaluateEnergyCode(set, units, project);
    // A selected subtotal can be useful, but omitted units can change both
    // sides of a building-wide comparison, including its percentage limit.
    const overall: readonly ProvisionResult[] = selection.complete ? report.overall : report.overall.map((c) => ({
      ...c, requirement: "unknown", provided: "unknown",
      reason: `Building total unverified. Check all placed fan cooling units and resolve exclusions. Selected units only: ${c.reason}`,
    }));
    const checked: CheckedUnit[] = units.map((u, i) => ({ id: u.id, label: u.label, typeName: u.typeName, data: u.data, checks: report.items[i]?.results ?? [] }));
    const all = checked.flatMap((u) => u.checks.map((c) => ({ u, c, status: energyCodeStatus(c) })));
    const count = (status: ReturnType<typeof energyCodeStatus>): number => all.filter((r) => r.status === status).length;
    const total = (key: string, name: string, n: number): CalcValue => ({ key, label: name, value: n, unit: "1", cite: cite("every provision held") });
    const short = (who: string, c: ProvisionResult): string => `${who}: ${c.label.toLowerCase()} is required (${c.section}) and the product data ${energyCodeStatus(c) === "missing" ? "doesn't provide it" : "doesn't state it"}. ${c.reason}`;
    const issues: CalcIssue[] = [
      ...code.notes.map((message) => ({ severity: "info" as const, message, cite: [] })),
      ...(project.climateZone ? [] : [{ severity: "warning" as const, message: `${sentence(project.zoneNote)} Answers that depend on it are unknown.`, cite: [] }]),
      ...(args.occupancy ? [] : [{ severity: "info" as const, message: "Occupancy not given: checked as other than Group R.", cite: [] }]),
      ...all.filter((r) => r.status === "missing" || r.status === "not_confirmed").map(({ u, c }) => ({ severity: "warning" as const, message: short(u.label, c), cite: cite(c.section), elementIds: [u.id] })),
      ...overall.filter((c) => energyCodeStatus(c) === "missing").map((c) => ({ severity: "warning" as const, message: `${c.label}: not met (${c.section}). ${c.reason}`, cite: cite(c.section) })),
      ...units.flatMap((u, i) => [
        ...u.data.issues.map((m) => `${u.label}: ${m}. It counts as not stated.`),
        ...(report.items[i]?.strayClaims ?? []).map((id) => `${u.label}: claims the exception ${id}, which ${label} doesn't have. It isn't used.${set.set.exceptions.length > 0 ? ` It has ${set.set.exceptions.map((e) => e.id).join(", ")}.` : ""}`),
      ].map((message) => ({ severity: "warning" as const, message, cite: [], elementIds: [u.id] }))),
      ...(args.units ? [] : found.skipped.map((m) => ({ severity: "info" as const, message: `${m}.`, cite: [] }))),
    ];
    const printed = { label, notes: code.notes };
    const detail: EnergyCodeCheckDetail = {
      code: { id: set.set.id, label, jurisdiction: set.set.jurisdiction ?? null, source: set.set.source ?? null, chosen: code.chosen, notes: code.notes, amendments: set.amendments.map((a) => a.text) },
      climateZone: project.climateZone,
      climateZoneNote: project.zoneNote,
      occupancy: project.occupancy,
      occupancyAssumed: args.occupancy === undefined,
      units: checked.map(({ data: _data, ...u }) => u),
      overall,
      skipped: args.units ? [] : found.skipped,
      notChecked: set.set.not_checked,
      tables: { requirements: requirementsTable(checked, printed), openItems: openItemsTable(checked, overall, printed), comcheck: comcheckTable(checked) },
    };
    return {
      values: [
        total("units", "Units checked", checked.length),
        total("provided", "Required and stated on the product", count("stated")),
        total("missing", "Required and not provided", count("missing")),
        total("not_confirmed", "Required, not confirmed by the product data", count("not_confirmed")),
        total("unknown", "Unknown", count("unknown")),
      ],
      steps: [
        { label: "Code", detail: `${label}, ${code.chosen === "named" ? "named for this check" : "the project's energy code of record"}.${set.set.source ? ` Read from: ${set.set.source}.` : ""}${set.amendments.map((a) => ` Local change: ${a.text}.`).join("")}`, cite: [] },
        ...all.map(({ u, c }) => ({ label: `${u.label}: ${c.label}`, detail: `${energyCodeStatusText(c)}. ${c.reason} Input: ${c.input}.${c.amendments.map((a) => ` Local change: ${a}.`).join("")}`, cite: cite(c.section) })),
        ...overall.map((c) => ({ label: c.label, detail: `${overallStatusText(c)}. ${c.reason}`, cite: cite(c.section) })),
        ...(set.set.not_checked.length > 0 ? [{ label: "Not checked", detail: `${set.set.not_checked.join("; ")}.`, cite: [] }] : []),
        { label: "Review", detail: ENERGY_CODE_REVIEW_NOTE, cite: [] },
      ],
      issues,
      detail,
    };
  },
});

export const ENERGY_CODE_CALCS = [energyCodeCheckCalc] as const;
