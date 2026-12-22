// SPDX-License-Identifier: Apache-2.0
import type { KitEntry } from "./reference-entries";

/** Reference entries for the `sequence` namespace, and the types a script's author sees. */

const SETUP = `    const type = "example.sequence.unit";
    const p = parts.part("Rooftop unit", {
      type: "Electric heat", category: "mechanical_equipment",
      assembly: { sections: [
        { id: "oa_damper", name: "Outdoor air damper", role: "damper", params: { control: "modulating" } },
        { id: "cooling_coil", name: "DX cooling coil", role: "cooling_coil", params: { medium: "dx", stages: 2 } },
        { id: "supply_fan", name: "Supply fan", role: "fan" },
        { id: "heating_section", name: "Electric heat", role: "heating_coil", params: { medium: "electric", stages: 2 } },
        { id: "controller", name: "Unit controller", role: "controls" },
      ] },
    });
    p.param("supply_cfm", { label: "Supply airflow", value: 1600, unit: "cfm" });
    p.param("outdoor_cfm", { label: "Outdoor airflow", value: 500, unit: "cfm" });
    p.box({ length: units.in(96), width: units.in(60), height: units.in(42) });
    ctx.edit({ type: "save_part_types", label: "Rooftop unit", types: [{ typeId: type, definition: p.build() }] });
    const level = building.level(ctx, { name: "Sequence level", elevation: units.ft(0) });
    const unit = equipment.place(ctx, { level, type, at: { x: units.ft(10), y: units.ft(10) }, height: units.ft(12), mark: "RTU-1" });
    controls.addPoints(ctx, { device: unit, points: controls.starterPoints(ctx, unit) });
`;
const STARTED = `${SETUP}    const added = sequence.addStarter(ctx, unit, { setpoints: { proof: "10", sfon: "30", sfoff: "15" } });
`;
const script = (body: string): string => `import { building, controls, defineScript, equipment, parts, sequence, units } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n${body}\n  },\n});\n`;

const TOPICS = ["sequence of operation", "sequence of operations", "SOO", "controls", "BAS", "mechanical", "rooftop unit"];

export const SEQUENCE_ENTRIES: readonly KitEntry[] = [
  {
    name: "sequence.starter",
    summary: "What a starting sequence of operation for a unit would be, from the sections its type has: gas or electric heat, compressor stages, economizer, reheat, barometric or powered relief, CO2 control, exhaust interlock and smoke shutdown each give a step only when the unit has them. `settings` lists the setpoints and times the text reads that have no point yet, and `missing` the device points. It adds nothing.",
    topics: [...TOPICS, "starter sequence", "electric heat", "gas heat", "economizer", "hot gas reheat", "demand control ventilation"],
    signature: "starter(ctx: ScriptContext, unit: ControlDevice): StarterSequencePlan",
    example: script(`${SETUP}    const plan = sequence.starter(ctx, unit);\n    ctx.report("Steps", plan.steps.map((s) => [s.key, s.text]));\n    ctx.report("Settings", plan.settings.map((s) => [s.name_in_text, s.name]));\n    ctx.report("No point yet", plan.missing);`),
  },
  {
    name: "sequence.addStarter",
    summary: "Add the starting sequence as one record per step, and a control point for each setpoint and time its text reads. Give their values with `setpoints`, by the name in the text; one left out prints MISSING and is a finding, never a typical value. Leave steps out with `skip` and change their words with `set`, by key. Add the unit's own points first (`controls.starterPoints`, `controls.addPoints`). Refused when the unit already has one. Needs licensed review.",
    topics: [...TOPICS, "add sequence", "setpoints", "BA-102", "write a sequence"],
    signature: "addStarter(ctx: ScriptContext, unit: ControlDevice, options?: StarterSequenceOptions): AddedSequence",
    example: script(`${STARTED}    ctx.report("Added", { steps: Object.keys(added.steps), missing: added.missing });`),
  },
  {
    name: "sequence.addStep",
    summary: "Add one step in your own words. `{name.setpoint}`, `{name.tag}`, `{name.name}` and `{name.limits}` read the control point `refs` calls `name`; `{unit.supply_air}`, `{unit.outdoor_air}`, `{unit.stage_1_air}`, `{unit.heating_stages}`, `{unit.cooling_stages}`, `{unit.economizer_limit}` and `{unit.param.<parameter>}` read the unit. Use `refs` for every number, so the step follows the model. A value the model doesn't have prints MISSING.",
    topics: [...TOPICS, "add step", "live text", "live setpoint", "custom sequence"],
    signature: "addStep(ctx: ScriptContext, spec: SequenceStepSpec): string",
    example: script(`${SETUP}    const purge = controls.addPoints(ctx, { device: unit, points: [{ key: "purge", name: "Purge time", tag: "PRG-T", type: "AV", units: "min", setpoint: "15" }] }).byKey.purge!;\n    const id = sequence.addStep(ctx, { unit, title: "Morning purge", group: "Ventilation and humidity", sections: ["oa_damper"], refs: { purge }, text: "Before occupancy, bring in {unit.outdoor_air} of outdoor air for {purge.setpoint}." });\n    ctx.report("Prints", sequence.review(ctx, unit).steps.find((s) => s.id === id)?.text);`),
  },
  {
    name: "sequence.setStep",
    summary: "Change a step's title, text, order, group, sections or what a name in its text stands for (`refs`). Names you don't list keep theirs; `null` takes one away.",
    topics: [...TOPICS, "edit step", "reword", "reorder steps"],
    signature: "setStep(ctx: ScriptContext, stepId: string, change: SetSequenceStepSpec): void",
    example: script(`${STARTED}    sequence.setStep(ctx, added.steps.supply_fan!, { text: "Start the fan ({sf.tag}) for occupancy. Prove it at {sfp.tag} for {proof.setpoint}." });\n    ctx.report("Prints", sequence.review(ctx, unit).steps.find((s) => s.starter === "supply_fan")?.text);`),
  },
  {
    name: "sequence.removeSteps",
    summary: "Delete steps. The control points they used stay on the points list.",
    topics: [...TOPICS, "delete step", "remove step"],
    signature: "removeSteps(ctx: ScriptContext, steps: string | readonly string[]): void",
    example: script(`${STARTED}    sequence.removeSteps(ctx, added.steps.local_operation!);\n    ctx.report("Left", sequence.review(ctx, unit).steps.length);`),
  },
  {
    name: "sequence.review",
    summary: "The unit's steps as BA-102 and BA-103 print them, with `problems` (a point, device or section that is gone, or a value the model doesn't have). Also its air balance by operating case, with units that share an exhaust fan balanced together, the alarms by point, the test plan with its field results, and whether the offline simulation covers this unit (`simulation.reasons` says what differs). The same problems show in the checks as sequence-step-reference-gone, sequence-step-no-value and sequence-exhaust-over-outdoor.",
    topics: [...TOPICS, "check sequence", "air balance", "negative pressure", "alarms", "commissioning", "not simulated", "sequence-step-reference-gone", "sequence-step-no-value", "sequence-exhaust-over-outdoor"],
    signature: "review(ctx: ScriptContext, unit: ControlDevice): SequenceReview",
    example: script(`${STARTED}    const review = sequence.review(ctx, unit);\n    ctx.report("Missing", review.steps.flatMap((s) => s.problems.map((x) => x.message)));\n    ctx.report("Air balance", review.airBalance?.rows);\n    ctx.report("Simulation", review.simulation);`),
  },
  {
    name: "sequence.recordTest",
    summary: "Record one witnessed field test against a test in `sequence.review`; returns its id. Pass the test's `basis` from the review the witness worked from: it is refused when the design has changed since. A second try is a second record. A pass is refused while the test has something open, a later design change marks the test `retest`, and a simulated result never counts as a field result.",
    topics: [...TOPICS, "commissioning", "functional test", "field test", "witness", "retest", "BA-103"],
    signature: "recordTest(ctx: ScriptContext, spec: SequenceTestSpec): string",
    example: script(`${STARTED}    const test = sequence.review(ctx, unit).tests.find((t) => t.key === "fan_failure")!;\n    sequence.recordTest(ctx, { unit, test: test.key, basis: test.basis, witness: "Field witness", date: "2026-12-22", result: "pass", observation: "Heating and cooling dropped at once" });\n    ctx.report("Status", sequence.review(ctx, unit).tests.find((t) => t.key === "fan_failure")?.status);`),
  },
];

/** The namespace's option and result types, for `kitDeclarations()`. */
export const SEQUENCE_DECLARATIONS = `export type SequenceStepGroup = "Enable and conditioning" | "Ventilation and humidity" | "Faults and recovery";

export interface SequenceStepSpec {
  readonly unit: ControlDevice;
  readonly title: string;
  /**
   * What happens, at most 400 characters. \`{name.setpoint}\`, \`{name.tag}\`, \`{name.name}\` and \`{name.limits}\` read the
   * point \`refs\` calls \`name\`; \`{unit.supply_air}\`, \`{unit.outdoor_air}\`, \`{unit.stage_1_air}\`, \`{unit.heating_stages}\`,
   * \`{unit.cooling_stages}\`, \`{unit.economizer_limit}\` and \`{unit.param.<parameter>}\` read the unit. A value the model doesn't have prints MISSING.
   */
  readonly text: string;
  /** Element id by the name the text uses, small letters: { csp: "<point id>" }. \`unit\` is always the unit. */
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
  /** Names to give another element, or \`null\` to take away. Names left out keep theirs. */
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
  /** Names with no point: add the device's point with \`controls.addPoints\` and its \`purpose\`, or edit the step. */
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
    /** \`retest\`: the design it was witnessed against has changed. */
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
  /** The test's key from \`sequence.review\` ("fan_failure"). */
  readonly test: string;
  /** Its \`basis\` from the same review: refused when the design changed since. */
  readonly basis: string;
  readonly witness: string;
  /** "2026-12-22". */
  readonly date: string;
  readonly result: "pass" | "fail";
  /** What was seen or measured in the field. */
  readonly observation: string;
}
`;
