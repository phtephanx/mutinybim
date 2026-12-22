// SPDX-License-Identifier: Apache-2.0
import { formSupport, type FormScheduleDef, type FormTemplate } from "@permitzip/bim-kernel";
import { fanProof, reviewRtu } from "./review";
import { controlEquipment } from "./controls";
import { sequenceProgramOf, type SequenceProgram } from "../sequence/program";
import { NOT_SIMULATED } from "../sequence/simulate";

const binding: Pick<FormScheduleDef, "boundTo" | "subjects"> = {
  boundTo: "rooftop unit",
  subjects: model => controlEquipment(model.elements).map(p => ({ id: p.id, name: p.mark || p.id })),
};

const columns = [
  ["tag", "POINT", 36], ["name", "FUNCTION", 60], ["source", "SOURCE", 40], ["io", "I/O", 22],
  ["channel", "TERMINAL", 35], ["unit", "UNITS", 26], ["trend", "TREND", 33], ["check", "FIELD CHECK", 65],
] as const;
const template: FormTemplate = {
  name: "Rooftop unit controls", title: "HVAC CONTROLS   /   POINTS AND TERMINATIONS",
  header: { columns: 1, fields: [] },
  body: { layout: "rows", columns: columns.map(([key, heading, widthMm]) => ({ heading, widthMm, value: "{" + key + "}", align: "left" })) },
  notes: [],
};
const quantity = (n: number | null) => n === null ? "unknown" : Math.round(n).toLocaleString("en-US") + " CFM";

export const RTU_FORM: FormScheduleDef = {
  kind: "mechanical.rtu_points", label: "HVAC control points", template, ...binding,
  readOnlyHint: "Edit terminals in Building Automation under Points.",
  evaluate(model, def) {
    const r = reviewRtu(model.elements, def.elementId ?? "");
    if (!r) return formSupport.empty(def, template.title, "Choose a unit with a supply air outlet.");
    const rows = r.points.map(p => {
      const source = p.sourceId ? model.elements[p.sourceId] : null;
      const cells: Record<string, string> = { tag: p.tag, name: p.name, io: p.io, unit: p.unit, trend: p.trend, check: p.check,
        source: source?.kind === "part" ? source.mark || source.id : "REVIEW", channel: p.channel || "OPEN" };
      return { ids: [r.equipmentId, ...(r.controllerId ? [r.controllerId] : []), ...(p.sourceId ? [p.sourceId] : [])],
        value: (path: string) => cells[path] ?? "" };
    });
    const form = formSupport.listForm(model, def, rows);
    const { ratedCfm, outdoorCfm, connectedCfm, differenceCfm } = r.airflow;
    const sensor = r.sensors.find(s => s.id === r.sensorId);
    return {
      ...form, title: r.mark + "   /   " + form.title,
      notes: [
        "01   CONTROLLER     " + (r.controllerMark || "OPEN") + "     /     " + (r.network || "Network unspecified") + "     /     " +
          (r.confirmed && sensor ? sensor.mark + " in " + sensor.space : "Confirm a room sensor"),
        "02   DESIGN AIR     " + quantity(ratedCfm) + " rated     /     " + quantity(connectedCfm) + " connected     /     " + quantity(outdoorCfm) + " outdoor",
        "03   BALANCE     Rated less connected = " + quantity(differenceCfm) + "     /     " + quantity(r.airflow.returnCfm) + " return via " + r.airflow.grilles.length + " grilles. Verify exhaust and relief.",
        "04   SEQUENCE     " + (r.sequence ? "See the sequence of operation and BACnet schedule." : "Missing operating sequence.") + "     /     " + (r.schedule || "Schedule open"),
        "05   PROOF     Compare the fan command with its independent proof after the approved delay. Missing proof is inconclusive.",
        "06   DESIGN ONLY     Verify I/O and sensor ranges. A damper command does not establish outdoor airflow.",
        ...r.issues.map(issue => "OPEN     " + issue), ...form.notes,
      ],
    };
  },
};

function checklist(title: string, fields: [string, string, number][]): FormTemplate {
  return {
    name: title, title, header: template.header, notes: [],
    body: { layout: "rows", columns: fields.map(([key, heading, widthMm]) => ({ heading, widthMm, value: "{" + key + "}", align: "left" })) },
  };
}

export const RTU_SPACES_FORM: FormScheduleDef = {
  kind: "mechanical.rtu_spaces", label: "Supply by space", ...binding,
  readOnlyHint: "Review supply outlets and estimated shares in Building Automation under System.",
  template: checklist("SUPPLY AIR   /   SERVED SPACES", [
    ["room", "SPACE", 78], ["terminals", "SUPPLY OUTLETS", 56], ["flow", "AIRFLOW", 47], ["basis", "BASIS", 80], ["sensor", "ROOM SENSOR", 59],
  ]),
  evaluate(model, def) {
    const r = reviewRtu(model.elements, def.elementId ?? "");
    if (!r) return formSupport.empty(def, def.template.title, "Choose a unit with a supply air outlet.");
    const assumptions = new Map(r.airflow.assumed.map(a => [a.spaceId, a.cfm]));
    const sensor = r.sensors.find(s => s.id === r.sensorId);
    const rows = r.spaces.map(space => {
      const outlets = r.airflow.outlets.filter(o => o.spaceId === space.id);
      const share = assumptions.get(space.id);
      const total = outlets.length && outlets.every(o => o.cfm !== null) ? outlets.reduce((sum, o) => sum + (o.cfm ?? 0), 0) : null;
      const values: Record<string, string> = {
        room: space.name, terminals: outlets.map(o => o.mark).join(", ") || "-",
        flow: quantity(total ?? share ?? null),
        basis: total !== null ? "Connected outlets" : share !== undefined ? "Assumed by area" : "Review",
        sensor: r.confirmed && space.id === sensor?.spaceId ? sensor.mark : "-",
      };
      return { ids: [space.id, ...outlets.map(o => o.id)], value: (path: string) => values[path] ?? "" };
    });
    const form = formSupport.listForm(model, def, rows);
    return { ...form, title: r.mark + "   /   " + form.title,
      notes: [assumptions.size ? "Area shares distribute remaining flow for simulation. Confirm each outlet before acceptance."
        : "Connected design flows only. Verify each room against the air balance report.", ...form.notes] };
  },
};

export const RTU_PROOF_FORM: FormScheduleDef = {
  kind: "mechanical.rtu_proof", label: "Fan proof checks", ...binding,
  readOnlyHint: "Simulate feedback in Building Automation under Proof.",
  template: checklist("FUNCTIONAL TEST   /   SUPPLY FAN PROOF", [
    ["mode", "TEST CONDITION", 75], ["cmd", "FAN COMMAND", 52], ["sts", "FAN PROOF", 52], ["delay", "DELAY ELAPSED", 61], ["result", "EXPECTED RESULT", 80],
  ]),
  evaluate(model, def) {
    const r = reviewRtu(model.elements, def.elementId ?? "");
    if (!r) return formSupport.empty(def, def.template.title, "Choose a unit with a supply air outlet.");
    const cmd = r.fan.command;
    const sts = r.fan.proof;
    const cases = [
      ["Start requested", true, "off", false], ["Fan proven", true, "on", true], ["Failed to start", true, "off", true],
      ["Signal unavailable", true, "unknown", true], ["Fan stopped", false, "off", true], ["Failed to stop", false, "on", true],
    ] as const;
    const rows = cases.map(([mode, request, feedback, delayElapsed]) => {
      const values: Record<string, string> = { mode, cmd: request ? "On" : "Off", sts: feedback, delay: delayElapsed ? "Yes" : "No",
        result: fanProof(!!cmd?.mapped && !!sts?.mapped, { request, feedback, delayElapsed }).toUpperCase() };
      return { ids: [r.equipmentId], value: (path: string) => values[path] ?? "" };
    });
    const form = formSupport.listForm(model, def, rows);
    return { ...form, title: r.mark + "   /   " + form.title,
      notes: [
        "Simulated conditions only. Confirm the delay, alarm routing and reset with the approved sequence.",
        (cmd?.tag ?? "Fan command") + " " + (cmd?.channel || "OPEN") + "     /     " + (sts?.tag ?? "Independent proof") + " " + (sts?.channel || "OPEN") + "     /     Treat stale feedback as unknown.",
        ...form.notes,
      ] };
  },
};

type Review = NonNullable<ReturnType<typeof reviewRtu>> & { readonly program: SequenceProgram | null };
type ControlSchedule = {
  key: string; label: string; section: string; title: string;
  columns: [string, number][];
  rows: (r: Review) => string[][];
  notes: (r: Review) => string[];
};

function programForm(spec: ControlSchedule): FormScheduleDef {
  const template = checklist(spec.title, spec.columns.map(([heading, width], i) => ["c" + i, heading, width]));
  return {
    kind: "mechanical.rtu_" + spec.key, label: spec.label, ...binding, template,
    readOnlyHint: "Review this schedule in Building Automation under " + spec.section + ".",
    evaluate(model, def) {
      const review = reviewRtu(model.elements, def.elementId ?? "");
      if (!review) return formSupport.empty(def, template.title, "Choose a unit with a supply air outlet.");
      const r: Review = { ...review, program: sequenceProgramOf(model.elements, review.equipmentId) };
      const rows = spec.rows(r).map(cells => ({
        ids: [r.equipmentId, ...(r.controllerId ? [r.controllerId] : [])],
        value: (path: string) => cells[Number(path.slice(1))] ?? "",
      }));
      const form = formSupport.listForm(model, def, rows);
      return {
        ...form, title: r.mark + "   /   " + form.title,
        notes: [...spec.notes(r), ...r.issues.map(i => "OPEN     " + i), ...form.notes],
      };
    },
  };
}

export const RTU_PROGRAM_FORMS = [
  programForm({
    key: "sequence", label: "RTU sequence of operation", section: "Sequence", title: "SEQUENCE OF OPERATION",
    columns: [["STEP", 14], ["FUNCTION", 45], ["CONTROL INTENT", 150]],
    rows: r => (r.program?.steps ?? []).map((s, i) => [String(i + 1).padStart(2, "0"), s.step.title, s.text]),
    notes: r => [
      "01   DESIGN BASIS     " + quantity(r.airflow.ratedCfm) + " supply     /     " + quantity(r.airflow.outdoorCfm) + " design outdoor air",
      "02   REVIEW     Verify all thresholds, timings, interlocks, required ventilation and equipment capabilities before use. Maintain independent equipment and life safety protections.",
      ...(r.program?.steps ?? []).flatMap(s => s.problems.map(p => "OPEN     " + p.message)),
    ],
  }),
  programForm({
    key: "bacnet", label: "BACnet points and trends", section: "BACnet", title: "BACNET POINT MAP   /   PRESENT_VALUE AND TREND LOGS",
    columns: [["TAG", 39], ["FUNCTION", 80], ["DEVICE", 80], ["OBJECT TYPE", 56], ["INSTANCE", 37], ["TERMINAL", 37], ["UNITS", 60], ["SETPOINT", 60], ["BAS ACCESS", 45],
      ["SAMPLING", 50], ["ALARM", 60], ["MAPPING", 40]],
    rows: r => r.bacnet.points.map(p => [p.tag, p.name, p.device, p.objectType, p.instance === null ? p.object || "OPEN" : String(p.instance), p.wired ? p.channel || "OPEN" : "-", p.unit || "-",
      p.setpoint || "-", p.access, p.trend || "-", p.alarm || "-", p.mapped ? "Assigned" : "OPEN"]),
    notes: r => [
      "01   DEVICE     " + (r.controllerMark || "OPEN") + "     /     " + (r.network || "Network open") + "     /     Device " + (r.bacnet.deviceId ?? "OPEN") + "     /     Object names use the equipment mark followed by a dash and the point tag.",
      "02   VERIFY     Check the controller submittal, unique device and object identifiers, access, states and scaling. Release every override after testing.",
      "03   LOGS     Retain timestamps and quality. Verify change events, interval samples and storage at turnover. See the alarms and commissioning drawing.",
    ],
  }),
  programForm({
    key: "alarms", label: "RTU alarms", section: "Alarms", title: "ALARM MATRIX   /   DIAGNOSTICS AND RESPONSE",
    columns: [["POINT", 47], ["PRIORITY", 49], ["CONDITION", 150], ["RESPONSE", 150]],
    rows: r => (r.program?.alarms ?? []).map(a => [a.tag, a.priority, a.trigger, a.response]),
    notes: () => [
      "01   ROUTING     Critical to the duty operator immediately. High to the operator queue. Service to maintenance. Confirm recipients and escalation paths at turnover.",
      "02   RECORD     Log onset, acknowledgement, return to normal and reset. Acknowledgement alone must never release a safety trip.",
    ],
  }),
  programForm({
    key: "commissioning", label: "RTU commissioning", section: "Commissioning", title: "COMMISSIONING   /   FUNCTIONAL PERFORMANCE TESTS",
    columns: [["TEST", 85], ["PROCEDURE", 150], ["EXPECTED RESPONSE", 150], ["SIMULATION", 47], ["FIELD", 49], ["LAST RECORD", 79]],
    rows: r => (r.program?.tests ?? []).filter(t => t.category === "Functional").map(t =>
      [t.title, t.procedure, t.expected, t.simulated?.toUpperCase() ?? NOT_SIMULATED, t.status.toUpperCase(), t.history.at(-1)?.date ?? "-"]),
    notes: r => [
      "01   PREREQUISITES     Approved sequence and device list, safe test plan, completed startup, sensor calibration and air balance. Do not bypass independent safeties.",
      "02   RECORD     " + (r.program?.tests ?? []).filter(t => t.status === "pass").length + " of " + (r.program?.tests.length ?? 0) + " field checks passing across readiness, point checks, functional tests and turnover. See the commissioning log for observations and retests.",
      "03   RESTORE     Release overrides, confirm automatic operation, review trends and alarm delivery, document deficiencies and retest after corrections.",
    ],
  }),
];
