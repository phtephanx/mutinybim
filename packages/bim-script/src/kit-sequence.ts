// SPDX-License-Identifier: Apache-2.0
import { parseCommand, type ParamValue } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import type { ControlDevice } from "./kit-controls";
import { editElementValues } from "./output";

/**
 * A unit's sequence of operation: one record per step, whose text reads the
 * unit and its control points, so a setpoint, an airflow or a tag is never
 * typed twice. Sheets BA-102 and BA-103 print the same steps, and the
 * Mechanical add-on works out what is missing (its `mechanical.sequence` read).
 */

const idOf = (device: ControlDevice): string => (typeof device === "string" ? device : device.id).trim();

export type SequenceStepGroup = "Enable and conditioning" | "Ventilation and humidity" | "Faults and recovery";

export interface SequenceStepSpec {
  readonly unit: ControlDevice;
  readonly title: string;
  /**
   * What happens, at most 400 characters. `{name.setpoint}`, `{name.tag}`, `{name.name}` and `{name.limits}` read the
   * point `refs` calls `name`; `{unit.supply_air}`, `{unit.outdoor_air}`, `{unit.stage_1_air}`, `{unit.heating_stages}`,
   * `{unit.cooling_stages}`, `{unit.economizer_limit}` and `{unit.param.<parameter>}` read the unit. A value the model doesn't have prints MISSING.
   */
  readonly text: string;
  /** Element id by the name the text uses, small letters: { csp: "<point id>" }. `unit` is always the unit. */
  readonly refs?: Readonly<Record<string, string>>;
  /** Sections of the unit's type the step uses ("supply_fan"). */
  readonly sections?: readonly string[];
  /** Its place in the sequence, lowest first. Absent: after the unit's last step. */
  readonly order?: number;
  readonly group?: SequenceStepGroup;
}

export interface SetSequenceStepSpec {
  readonly title?: string;
  readonly text?: string;
  readonly order?: number;
  readonly group?: SequenceStepGroup;
  /** Names to give another element, or `null` to take away. Names left out keep theirs. */
  readonly refs?: Readonly<Record<string, string | null>>;
  readonly sections?: readonly string[] | null;
}

/** An adjustable value the starter's text reads and the unit has no point for. */
export interface SequenceSetting {
  /** The name the text uses ("csp"). */
  readonly name_in_text: string;
  readonly purpose: string;
  readonly name: string;
  readonly tag: string;
  readonly units?: string;
  readonly type: "AV";
}

export interface StarterSequencePlan {
  readonly unitId: string;
  readonly mark: string;
  readonly steps: readonly {
    readonly key: string; readonly title: string; readonly text: string; readonly group: SequenceStepGroup; readonly order: number;
    readonly sectionIds: readonly string[]; readonly uses: readonly string[];
  }[];
  readonly settings: readonly SequenceSetting[];
  /** Names the unit already has a point for. */
  readonly refs: Readonly<Record<string, string>>;
  /** Names with no point: add the device's point with `controls.addPoints` and its `purpose`, or edit the step. */
  readonly missing: readonly string[];
}

export interface StarterSequenceOptions {
  /** Steps to leave out, by key ("co2_control"). */
  readonly skip?: readonly string[];
  /** Setpoints and times for the settings the starter adds, by the name the text uses: { proof: "10", rhsp: "60" }. One left out prints MISSING. */
  readonly setpoints?: Readonly<Record<string, string>>;
  /** Another title or text for a step, by key. */
  readonly set?: Readonly<Record<string, { readonly title?: string; readonly text?: string }>>;
}

export interface AddedSequence {
  /** Step id by key ("supply_fan"). */
  readonly steps: Readonly<Record<string, string>>;
  /** Id of each setting point it added, by the name the text uses. */
  readonly settings: Readonly<Record<string, string>>;
  /** Names that still have no point. */
  readonly missing: readonly string[];
}

export interface SequenceReview {
  readonly unitId: string;
  readonly unit: string;
  readonly steps: readonly {
    readonly id: string; readonly title: string; readonly template: string;
    /** As it prints. */
    readonly text: string;
    readonly order: number; readonly group: string; readonly sectionIds: readonly string[]; readonly refs: Readonly<Record<string, string>>; readonly starter?: string;
    readonly problems: readonly { readonly kind: "no_unit" | "no_section" | "no_point" | "no_device" | "no_value"; readonly message: string }[];
  }[];
  /** CFM by operating case. Units that share an exhaust fan are balanced together. Null is a missing value, never zero. */
  readonly airBalance: {
    readonly units: readonly string[];
    readonly fans: readonly { readonly id: string; readonly mark: string; readonly cfm: number | null; readonly logic: "any" | "all" }[];
    readonly rows: readonly {
      readonly case: string; readonly supply: number | null; readonly outdoor: number | null; readonly exhaust: number | null; readonly relief: number | null; readonly recirculated: number | null;
      /** Exhaust above outdoor air: the building is pulled negative by this much. */
      readonly short: number;
    }[];
    readonly notes: readonly string[];
  } | null;
  readonly alarms: readonly { readonly key: string; readonly pointId: string; readonly tag: string; readonly priority: "Critical" | "High" | "Service"; readonly trigger: string; readonly response: string }[];
  readonly tests: readonly {
    readonly key: string; readonly category: "Readiness" | "Point check" | "Functional" | "Turnover"; readonly title: string; readonly procedure: string; readonly expected: string;
    readonly pointIds: readonly string[]; readonly basis: string;
    /** `retest`: the design it was witnessed against has changed. */
    readonly status: "pending" | "pass" | "fail" | "retest";
    /** What stops it passing. */
    readonly open: readonly string[];
    /** The offline simulation's result, never a field result. Null: this unit is not simulated. */
    readonly simulated: "pass" | "fail" | null;
    readonly history: readonly { readonly attempt: number; readonly date: string; readonly witness: string; readonly result: "pass" | "fail"; readonly observation: string; readonly current: boolean }[];
  }[];
  readonly simulation: { readonly covered: boolean; readonly reasons: readonly string[] };
}

export interface SequenceTestSpec {
  readonly unit: ControlDevice;
  /** The test's key from `sequence.review` ("fan_failure"). */
  readonly test: string;
  /** Its `basis` from the same review: refused when the design changed since. */
  readonly basis: string;
  readonly witness: string;
  /** "2026-12-22". */
  readonly date: string;
  readonly result: "pass" | "fail";
  /** What was seen or measured in the field. */
  readonly observation: string;
}

const KEY = (name: string): string => `mechanical.step_${name}`;

function send(ctx: ScriptContext, call: string, command: object): void {
  const parsed = parseCommand(command);
  if (!parsed.success) throw new ScriptRunError(`${call}: ${parsed.error.issues[0]?.message ?? "the values can't be read"}.`);
  ctx.edit(parsed.data);
}

export const sequence = {
  /**
   * What a starting sequence for the unit would be, from the sections its type has and the points it already has.
   * Nothing is added: read it, then call `sequence.addStarter`.
   */
  starter(ctx: ScriptContext, unit: ControlDevice): StarterSequencePlan {
    return ctx.read<StarterSequencePlan>("mechanical.sequence_starter", { unitId: idOf(unit) });
  },

  /**
   * Adds the starting sequence and the setpoint and timer points it reads. A step for something the unit lacks (gas
   * heat, an economizer, hot gas reheat) isn't made. Add the unit's own points first with `controls.addPoints`. The
   * words are a start for the engineer to edit, and no setpoint is supplied for you.
   */
  addStarter(ctx: ScriptContext, unit: ControlDevice, options: StarterSequenceOptions = {}): AddedSequence {
    const plan = sequence.starter(ctx, unit);
    const keys = new Set(plan.steps.map((s) => s.key));
    for (const k of [...(options.skip ?? []), ...Object.keys(options.set ?? {})]) {
      if (!keys.has(k)) throw new ScriptRunError(`sequence.addStarter: ${plan.mark} has no starter step "${k}"; it has ${[...keys].join(", ")}.`);
    }
    if (sequence.review(ctx, unit).steps.some((s) => s.starter !== undefined)) throw new ScriptRunError(`sequence.addStarter: ${plan.mark} already has a starting sequence. Change its steps with sequence.setStep.`);
    const skip = new Set(options.skip ?? []);
    const steps = plan.steps.filter((s) => !skip.has(s.key));
    const text = (s: (typeof steps)[number]): string => options.set?.[s.key]?.text ?? s.text;
    const used = new Set(steps.flatMap((s) => [...text(s).matchAll(/\{([a-z][a-z0-9_]*)/g)].map((m) => m[1] ?? "")));
    const wanted = plan.settings.filter((s) => used.has(s.name_in_text));
    for (const k of Object.keys(options.setpoints ?? {})) {
      if (!wanted.some((s) => s.name_in_text === k)) throw new ScriptRunError(`sequence.addStarter: no new setting "${k}" on ${plan.mark}; it adds ${wanted.map((s) => `${s.name_in_text} (${s.name})`).join(", ") || "none"}. Change a point it already has with controls.setPoint.`);
    }
    const settings: Record<string, string> = {};
    if (wanted.length > 0) {
      send(ctx, "sequence.addStarter", {
        type: "mechanical.create_control_points",
        points: wanted.map(({ name_in_text, purpose, name, tag, type, units }) => {
          const id = (settings[name_in_text] = ctx.id("cpt"));
          const setpoint = options.setpoints?.[name_in_text]?.trim();
          return { id, hostId: plan.unitId, purpose, name, tag, type, ...(units ? { units } : {}), access: "Read/write", group: "settings", onSchematic: false, ...(setpoint ? { setpoint } : {}) };
        }),
      });
    }
    const refs: Readonly<Record<string, string>> = { ...plan.refs, ...settings };
    const ids: Record<string, string> = {};
    send(ctx, "sequence.addStarter", {
      type: "mechanical.create_sequence_steps",
      steps: steps.map((s) => {
        const names = new Set([...text(s).matchAll(/\{([a-z][a-z0-9_]*)/g)].map((m) => m[1] ?? ""));
        return {
          id: (ids[s.key] = ctx.id("seq")), unitId: plan.unitId, starter: s.key, title: options.set?.[s.key]?.title ?? s.title, text: text(s), group: s.group, order: s.order, sectionIds: [...s.sectionIds],
          refs: Object.fromEntries(Object.entries(refs).filter(([n]) => n !== "unit" && names.has(n))),
        };
      }),
    });
    return { steps: ids, settings, missing: plan.missing.filter((n) => used.has(n)) };
  },

  /** Adds one step in your own words; returns its id. */
  addStep(ctx: ScriptContext, spec: SequenceStepSpec): string {
    const unitId = idOf(spec.unit);
    const id = ctx.id("seq");
    const last = spec.order === undefined ? sequence.review(ctx, unitId).steps.at(-1)?.order ?? 0 : 0;
    send(ctx, "sequence.addStep", {
      type: "mechanical.create_sequence_steps",
      steps: [{ id, unitId, title: spec.title, text: spec.text, order: spec.order ?? last + 10, ...(spec.group ? { group: spec.group } : {}), ...(spec.sections ? { sectionIds: [...spec.sections] } : {}), ...(spec.refs ? { refs: { ...spec.refs } } : {}) }],
    });
    return id;
  },

  /** Changes a step: its words, its order, or what a name in its text stands for. */
  setStep(ctx: ScriptContext, stepId: string, change: SetSequenceStepSpec): void {
    const values: Record<string, ParamValue | null> = {};
    if (change.title !== undefined) values[KEY("title")] = change.title;
    if (change.text !== undefined) values[KEY("text")] = change.text;
    if (change.order !== undefined) values[KEY("order")] = change.order;
    if (change.group !== undefined) values[KEY("group")] = change.group;
    if (change.sections !== undefined) values[KEY("sections")] = change.sections && change.sections.length > 0 ? change.sections.join(" ") : null;
    for (const [name, target] of Object.entries(change.refs ?? {})) values[KEY(`ref_${name}`)] = target;
    if (Object.keys(values).length === 0) throw new ScriptRunError("sequence.setStep: say what to change.");
    editElementValues(ctx, [stepId], values);
  },

  /** Deletes steps. The control points they used stay. */
  removeSteps(ctx: ScriptContext, steps: string | readonly string[]): void {
    ctx.edit({ type: "delete_elements", ids: typeof steps === "string" ? [steps] : [...steps], policy: "disconnect" });
  },

  /** The unit's steps as they print, what they are missing, its air balance, alarms, test plan with field results, and whether the offline simulation covers it. */
  review(ctx: ScriptContext, unit: ControlDevice): SequenceReview {
    return ctx.read<SequenceReview>("mechanical.sequence", { unitId: idOf(unit) });
  },

  /**
   * Records one witnessed field test; returns its id. A second try is a second record. A pass is refused while the test
   * has something open, and a later design change marks the test `retest`. Never record a simulated result here.
   */
  recordTest(ctx: ScriptContext, spec: SequenceTestSpec): string {
    const id = ctx.id("sqt");
    send(ctx, "sequence.recordTest", { type: "mechanical.record_sequence_test", id, unitId: idOf(spec.unit), testKey: spec.test, basis: spec.basis, witness: spec.witness, date: spec.date, result: spec.result, observation: spec.observation });
    return id;
  },
};
