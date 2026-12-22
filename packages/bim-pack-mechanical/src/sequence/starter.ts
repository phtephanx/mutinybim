// SPDX-License-Identifier: Apache-2.0
import type { BimElement } from "@permitzip/bim-kernel";
import { economizerLimitText } from "@permitzip/bim-pack-thermal";
import { isSetting, namesIn, SETTINGS, unitNames, type Setting } from "./aliases";
import { UNIT_REF, type SequenceGroup } from "./steps";
import { unitFactsOf, unitPointsOf, type UnitFacts } from "./unit";

/**
 * A starting sequence for a unit, from what it has: a step for something the
 * unit lacks isn't made. The words come from the gas and DX sequence of
 * #1957; every number in them is now read from the model. They are a start
 * for the engineer to edit, not an approved sequence.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface StarterStep {
  readonly key: string;
  readonly title: string;
  readonly text: string;
  readonly group: SequenceGroup;
  readonly order: number;
  readonly sectionIds: readonly string[];
  /** Every name in the text, with what it is for ("supply_fan.proof_delay") when it is a setting. */
  readonly uses: readonly string[];
}

export interface StarterSequence {
  readonly unitId: string;
  readonly mark: string;
  readonly steps: readonly StarterStep[];
  /** Adjustable values the steps read that this unit has no point for yet, by the name the text uses. */
  readonly settings: readonly (Setting & { readonly name_in_text: string })[];
  /** Element id by name, for the points the unit already has. */
  readonly refs: Readonly<Record<string, string>>;
  /** Names in the text with no point: a device to add, or the step to edit. */
  readonly missing: readonly string[];
}

const CONDITIONING: SequenceGroup = "Enable and conditioning";
const AIR: SequenceGroup = "Ventilation and humidity";
const FAULTS: SequenceGroup = "Faults and recovery";

/**
 * Words of the starter text that say what outdoor air does. The control flow
 * strip draws a part only while the step still says it, so a step someone
 * rewrote never prints beside a drawing that says otherwise.
 */
export const SAYS = {
  fan: "Request the fan ({sf.tag})",
  proof: "Prove airflow at {sfp.tag} for {proof.setpoint} before heating or cooling, and drop both at once when proof is lost.",
  occupied: "Occupied {occ.setpoint}.",
  hold: "While occupied with fan proof, hold {unit.outdoor_air} of outdoor air in {unit.supply_air} of supply air ({oad.tag}).",
  trim: "Trim the damper to the flow measured at {oaf.tag}",
  closed: "Close the damper when unoccupied.",
  co2: "Raise outdoor air to {boost.setpoint} when {zco2.tag} reaches {co2sp.setpoint}.",
  /** The unit states its limit, which its energy model reads too. */
  freeCooling: "On a cooling call with outdoor air ({oat.tag}) at or below {unit.economizer_limit}, open the outdoor damper toward {unit.supply_air}",
  /** The unit states none, so the limit is a setpoint someone fills in. */
  freeCoolingSet: "On a cooling call with outdoor air ({oat.tag}) at or below {ehi.setpoint}, open the outdoor damper toward {unit.supply_air}",
  freeCoolingFirst: "Free cooling takes priority over CO2 control.",
} as const;

interface Draft {
  readonly key: string;
  readonly title: string;
  readonly group: SequenceGroup;
  readonly text: readonly (string | false | null | undefined)[];
  readonly roles?: readonly string[];
}

function drafts(f: UnitFacts, names: ReadonlySet<string>, exhaust: number): readonly Draft[] {
  const heats = f.heat !== null;
  const cools = f.cooling !== null;
  const both = heats && cools;
  const twoStage = (f.coolingStages ?? 1) > 1;
  const co2 = names.has("zco2");
  const out: (Draft | false)[] = [
    {
      key: "schedule", title: "Schedule", group: CONDITIONING,
      text: [`${SAYS.occupied} A local request adds {ovr.setpoint}.`, (heats || cools) && `Occupied limits are ${[heats && "{hsp.setpoint} heating", cools && "{csp.setpoint} cooling"].filter(Boolean).join(" and ")}.`],
    },
    (heats || cools) && {
      key: "setback", title: "Setback", group: CONDITIONING,
      text: [`Outside the schedule, ${[heats && "heat below {uhsp.setpoint}", cools && "cool above {ucsp.setpoint}"].filter(Boolean).join(" or ")}.`, "Start up to {lead.setpoint} before occupancy when needed.", f.outdoorDamper && "Keep the outdoor air damper closed until occupancy, except for free cooling."],
    },
    f.fan !== null && {
      key: "supply_fan", title: "Supply fan", group: CONDITIONING, roles: ["fan"],
      text: [`${SAYS.fan} for occupancy, heating or cooling. ${SAYS.proof}`, "Alarm after {sfon.setpoint} starting or {sfoff.setpoint} stopping without the matching proof.", f.airflow.stages.length > 1 && `Fan airflow is ${f.airflow.stages.slice(0, 4).map((_, i) => `{unit.stage_${i + 1}_air} in stage ${i + 1}`).join(" and ")}.`],
    },
    f.heat === "gas" && {
      key: "gas_heat", title: "Gas heat", group: CONDITIONING, roles: ["heating_coil"],
      text: ["Below setpoint, request the unit's gas heat ({heat.tag}). Release it {hdif.setpoint} above setpoint.", both && "Leave {chg.setpoint} between heating and cooling.", "The unit's own burner controls and safeties stay in charge."],
    },
    f.heat === "electric" && {
      key: "electric_heat", title: "Electric heat", group: CONDITIONING, roles: ["heating_coil"],
      text: ["Below setpoint, energize electric heat ({heat.tag})", (f.heatStages ?? 0) > 1 ? "in {unit.heating_stages}, only with supply fan proof." : "only with supply fan proof.", "Release it {hdif.setpoint} above setpoint and run the fan {hoff.setpoint} longer.", both && "Leave {chg.setpoint} between heating and cooling."],
    },
    f.heat === "other" && {
      key: "heat", title: "Heating", group: CONDITIONING, roles: ["heating_coil"],
      text: ["Below setpoint, request heating ({heat.tag}). Release it {hdif.setpoint} above setpoint.", both && "Leave {chg.setpoint} between heating and cooling."],
    },
    f.cooling === "dx" && {
      key: "dx_cooling", title: "DX cooling", group: CONDITIONING, roles: ["cooling_coil", "compressor"],
      text: ["Above setpoint, request compressor cooling ({cool.tag}). Release it {cdif.setpoint} below setpoint.", twoStage && "Add stage 2 after {cs2t.setpoint} of stage 1 if the space is {cs2d.setpoint} above setpoint.", "Hold a compressor on for {con.setpoint} and off for {coff.setpoint} unless a protection stops it."],
    },
    f.cooling === "other" && {
      key: "cooling", title: "Cooling", group: CONDITIONING, roles: ["cooling_coil"],
      text: ["Above setpoint, open the cooling valve ({cool.tag}). Close it {cdif.setpoint} below setpoint."],
    },
    f.outdoorDamper !== null && {
      key: "outdoor_air", title: "Outdoor air", group: AIR, roles: ["damper"],
      text: [SAYS.hold, names.has("oaf") && `${SAYS.trim}, within {oaband.setpoint}.`, SAYS.closed],
    },
    f.outdoorDamper !== null && co2 && {
      key: "co2_control", title: "CO2 control", group: AIR, roles: ["damper"],
      text: [`${SAYS.co2} Release at {co2rel.setpoint} or on a bad reading. Never go below the occupied minimum of {unit.outdoor_air}.`],
    },
    f.economizer && {
      key: "economizer", title: "Economizer", group: AIR, roles: ["damper", "mixing_box"],
      text: [`${economizerLimitText(f.economizerLimit) ? SAYS.freeCooling : SAYS.freeCoolingSet} and close the return damper. Allow {edly.setpoint} of free cooling before compressors.`, "Keep supply air above {satlo.setpoint}. Return to minimum above the high limit.", co2 && SAYS.freeCoolingFirst],
    },
    f.reheat !== null && {
      key: "dehumidification", title: f.reheat === "hot_gas" ? "Hot gas reheat" : f.reheat === "electric" ? "Electric reheat" : "Reheat", group: AIR, roles: ["reheat"],
      text: [`With {zrh.tag} at {rhsp.setpoint} and fan proof, request dehumidification with ${f.reheat === "hot_gas" ? "hot gas " : f.reheat === "electric" ? "electric " : ""}reheat ({dry.tag}).`, `Release at {rhrel.setpoint}, on a bad reading${heats ? ", on a heating call" : ""}${twoStage ? ", in stage 2 cooling" : ""}${f.economizer ? ", or in free cooling" : ""}.`],
    },
    f.relief === "barometric" && {
      key: "barometric_relief", title: "Barometric relief", group: AIR, roles: ["relief"],
      text: ["The relief damper opens on pressure in the return and closes by its own weight. It has no motor and no control point. Balance it with the outdoor damper at full free cooling."],
    },
    f.relief === "powered" && {
      key: "powered_relief", title: "Powered relief", group: AIR, roles: ["powered_exhaust"],
      text: ["Start the relief fan ({rf.tag}) when the outdoor damper passes {rpos.setpoint}. Stop it with the supply fan. Prove it at {rfp.tag}."],
    },
    exhaust > 0 && {
      key: "exhaust_interlock", title: "Exhaust interlock", group: AIR,
      text: [...Array.from({ length: Math.min(exhaust, 4) }, (_, i) => `{ef${i + 1}.control.device} ({ef${i + 1}.tag}) runs with {ef${i + 1}.control.interlock}.`), names.has("ef1p") && "Alarm after {efdly.setpoint} without its proof.", "Keep outdoor air at or above exhaust whenever a fan runs."],
    },
    f.smoke.length > 0 && {
      key: "smoke_shutdown", title: "Smoke shutdown", group: FAULTS, roles: ["smoke_detector", "sensor"],
      text: [`On an alarm at {smoke.tag}, stop the supply fan, heating and cooling at once${f.outdoorDamper ? " and close the outdoor damper" : ""}.`, "The stop is hardwired and does not depend on the controller. Reset the detector, then the unit, by hand."],
    },
    {
      key: "protection", title: "Protection", group: FAULTS,
      text: ["The unit's own controls own its motors, staging, run times and safeties. A trip or an open safety contact drops every request and stays locked out through a restart. Restore the cause, acknowledge and reset at the unit."],
    },
    {
      key: "sensor_loss", title: "Sensor loss", group: FAULTS,
      text: ["On a lost space ({zt.tag}) or supply air ({sat.tag}) temperature, stop heating and cooling.", heats && "Stop heating at {sathi.setpoint} supply air.", cools && "Stop cooling at {satlo.setpoint} supply air.", f.economizer && "A lost outdoor temperature stops free cooling."],
    },
    {
      key: "normal_stop", title: "Normal stop", group: FAULTS,
      text: ["When occupancy or the local request ends, go to setback. With no call, release every request and confirm the fan has stopped within {sfoff.setpoint}."],
    },
    {
      key: "local_operation", title: "Local operation", group: FAULTS,
      text: ["If the network is lost, run on the unit's own schedule and setpoints. A restart cancels the local request and proves the fan again.", f.cooling === "dx" && "Compressors stay off for {coff.setpoint} after a restart."],
    },
  ];
  return out.filter((d): d is Draft => d !== false);
}

const joined = (text: Draft["text"]): string => text.filter((t): t is string => typeof t === "string" && t !== "").join(" ").replace(/ \./g, ".");

export function starterSequenceOf(elements: Elements, unitId: string): StarterSequence | null {
  const facts = unitFactsOf(elements, unitId);
  if (!facts || facts.sections.length === 0) return null;
  const points = unitPointsOf(elements, unitId);
  const found = unitNames(facts, points);
  const steps = drafts(facts, new Set(Object.keys(found)), points.exhaust.length).map((d, i): StarterStep => {
    const text = joined(d.text);
    return {
      key: d.key, title: d.title, group: d.group, order: (i + 1) * 10, text, uses: namesIn(text),
      sectionIds: (d.key === "outdoor_air" || d.key === "co2_control") && facts.outdoorDamper ? [facts.outdoorDamper.id]
        : d.key === "smoke_shutdown" ? facts.smoke.map((s) => s.id)
          : facts.sections.filter((s) => d.roles?.includes(s.role)).map((s) => s.id),
    };
  });
  const used = [...new Set(steps.flatMap((s) => s.uses))];
  const absent = used.filter((n) => found[n] === undefined);
  return {
    unitId, mark: facts.mark, steps,
    settings: absent.filter(isSetting).map((n) => ({ ...SETTINGS[n], name_in_text: n })),
    refs: { [UNIT_REF]: unitId, ...Object.fromEntries(used.flatMap((n) => (found[n] ? [[n, found[n].point.id as string]] : []))) },
    missing: absent.filter((n) => !isSetting(n)),
  };
}
