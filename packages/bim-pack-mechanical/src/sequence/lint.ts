// SPDX-License-Identifier: Apache-2.0
import type { PartInstance } from "@permitzip/bim-kernel";
import { clip, feet, type RuleContext, type RuleDef } from "@permitzip/bim-lint";
import { CONTROL_POINT_KIND } from "../controls/points";
import { airBalanceOf } from "./balance";
import { sequenceProgramOf } from "./program";
import { sequenceIndexOf, type SequenceProblemKind } from "./resolve";
import { SEQUENCE_STEP_KIND } from "./steps";
import { MISSING } from "./text";
import { energyHumidityOf, unitFactsOf } from "./unit";

/**
 * Sequence checks. They read the index the sheets print, so a finding names
 * exactly what prints MISSING.
 *
 *   sequence-step-reference-gone   its unit, a section, a point or that point's device is gone
 *   sequence-step-no-value         a live value in its text has nothing to read
 *   sequence-alarm-no-value        an alarm on BA-103 has no limit or delay
 *   sequence-energy-humidity       the sequence and the unit's EnergyPlus run hold different humidity
 *   sequence-energy-economizer     the sequence and the unit's EnergyPlus run close free cooling at different limits
 *   sequence-exhaust-over-outdoor  the design balance pulls the building negative in some case
 */

const READS = ["part", "part_type", "service_link", CONTROL_POINT_KIND, SEQUENCE_STEP_KIND] as const;

function at(ctx: RuleContext, id: string | undefined) {
  const el = id === undefined ? undefined : ctx.model.elements[id];
  const body = el ? ctx.body(el.id) : null;
  const c = body ? { x: (body.box.min.x + body.box.max.x) / 2, y: (body.box.min.y + body.box.max.y) / 2, z: body.box.min.z } : { x: 0, y: 0, z: 0 };
  return { level: el ? ctx.levelNameOf(el) : "", x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(c.z) };
}

/** A script that brought only some of the model would see points as gone. */
const partialModelReadIssue: RuleDef["partialModelReadIssue"] = (_model, scope) => {
  const missing = READS.filter((kind) => !scope.holdsAll(kind));
  return missing.length > 0 ? `To check a sequence of operation, include ${missing.join(", ")} in reads.kinds or set reads.all to true.` : null;
};

const stepRule = (id: string, title: string, severity: "error" | "warning", kinds: readonly SequenceProblemKind[], hint: string): RuleDef => ({
  id, version: 1, pack: "systems", severity, title, scope: "element", kinds: [SEQUENCE_STEP_KIND], reads: READS, partialModelReadIssue,
  run: (ctx, el) => {
    const s = sequenceIndexOf(ctx.model.elements).byId.get(el.id);
    for (const p of s?.problems ?? []) {
      if (kinds.includes(p.kind)) ctx.emit({ rule: id, severity, elementIds: [el.id, ...(s?.unit ? [s.unit.id] : [])], at: at(ctx, s?.unit?.id), message: clip(p.message), fix: { tool: "bim_run_script", hint } });
    }
  },
});

const unitRule = (id: string, title: string, check: (ctx: RuleContext, el: PartInstance, emit: (others: readonly string[], message: string, hint: string) => void) => void): RuleDef => ({
  id, version: 1, pack: "systems", severity: "warning", title, scope: "element", kinds: ["part"], reads: READS, partialModelReadIssue,
  run: (ctx, el) => {
    if (el.kind !== "part" || !sequenceIndexOf(ctx.model.elements).byUnit.has(el.id)) return;
    check(ctx, el, (others, message, hint) => ctx.emit({ rule: id, severity: "warning", elementIds: [el.id, ...others], at: at(ctx, el.id), message: clip(message), fix: { tool: "bim_run_script", hint } }));
  },
});

export const sequenceRules: readonly RuleDef[] = [
  stepRule("sequence-step-reference-gone", "A sequence step whose unit, section, point or device is gone", "error", ["no_unit", "no_section", "no_point", "no_device"], "give the step another point with sequence.setStep, or delete it"),
  stepRule("sequence-step-no-value", "A sequence step with a live value that is missing", "warning", ["no_value"], "set the point's setpoint with controls.setPoint, or the unit's airflow"),
  unitRule("sequence-alarm-no-value", "An alarm with no limit or delay", (ctx, el, emit) => {
    for (const a of sequenceProgramOf(ctx.model.elements, el.id)?.alarms ?? []) {
      if (a.unresolved.length > 0 || a.trigger === MISSING) emit([a.pointId], `${el.mark || el.id} alarm on ${a.tag} prints "${a.trigger}"`, "give the point alarmLimits, or its delay a setpoint, with controls.setPoint");
    }
  }),
  unitRule("sequence-energy-humidity", "Dehumidification setpoint that differs from the unit's EnergyPlus run", (ctx, el, emit) => {
    const energy = energyHumidityOf(ctx.model.elements, el);
    const point = sequenceProgramOf(ctx.model.elements, el.id)?.names.rhsp?.point;
    const sequence = Number(point?.setpoint || Number.NaN);
    if (energy !== null && point && Number.isFinite(sequence) && sequence !== energy) emit([point.id], `${el.mark || el.id} dehumidifies at ${sequence}% RH in its sequence and at ${energy}% RH in its EnergyPlus run`, "make the point's setpoint and the unit's dehumidification_setpoint_rh_pct the same");
  }),
  unitRule("sequence-energy-economizer", "Economizer limit that differs from the unit's EnergyPlus run", (ctx, el, emit) => {
    const facts = unitFactsOf(ctx.model.elements, el.id);
    const point = sequenceProgramOf(ctx.model.elements, el.id)?.names.ehi?.point;
    if (!facts?.economizer || !point?.setpoint) return;
    const stated = facts.economizerLimit.dryBulbF;
    if (stated !== undefined && Number(point.setpoint) === stated) return;
    emit([point.id], `${el.mark || el.id} closes free cooling above ${point.setpoint} °F in its sequence, and ${stated === undefined ? "the unit states no dry bulb limit for its EnergyPlus run" : `at ${stated} °F in its EnergyPlus run`}`, "set economizer_high_limit_f on the unit's outdoor air damper section to the sequence's value, or write {unit.economizer_limit} in the step");
  }),
  {
    id: "sequence-exhaust-over-outdoor", version: 1, pack: "systems", severity: "warning", scope: "element", kinds: ["part"], reads: READS, partialModelReadIssue,
    title: "Exhaust above outdoor air in a unit's design balance",
    run: (ctx, el) => {
      const { elements } = ctx.model;
      if (!sequenceIndexOf(elements).byUnit.has(el.id)) return;
      const balance = airBalanceOf(elements, el.id);
      // Units balanced together are reported once.
      if (!balance || [...balance.unitIds].sort()[0] !== el.id) return;
      const short = balance.rows.filter((r) => r.short > 0);
      if (short.length === 0) return;
      const cases = short.map((r) => `${r.case.charAt(0).toLowerCase()}${r.case.slice(1)} ${Math.round(r.short).toLocaleString("en-US")} CFM`);
      ctx.emit({
        rule: "sequence-exhaust-over-outdoor", severity: "warning", elementIds: [...balance.unitIds, ...balance.fans.map((f) => f.id)], at: at(ctx, el.id),
        message: clip(`${balance.units.join(", ")}: exhaust is more than outdoor air, so the building is pulled negative (${cases.join("; ")})`),
        fix: { tool: "bim_run_script", hint: "raise the unit's outdoor airflow, or stop part of the exhaust in that case" },
      });
    },
  },
];
