// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { asElementId, paramValue, spaceAt, type ModelState } from "@permitzip/bim-kernel";
import type { PackReadDef } from "@permitzip/bim-kernel/packs";
import { controlContext, controlsVersion, missingRtuReads } from "./controls";
import { csvRows, pointKey, rtuMap } from "./bacnet";
import { FAN_PROOF_SIGNAL } from "../controls/older-record";
import { unitControlsOf, wiredPointsOf, type UnitControls, type UnitPoint } from "../controls/unit-controls";
import { exhaustCfmOf } from "../sequence/unit";
import { rtuOperation, simulateRtu } from "./sequence";
import { supportsRtuDrawings } from "./drawing-set";
import { exhaustIssue, exhaustPathOf, supplyReview, traceAirflow } from "./airflow";

const FAN_PROOFS = ["differential-pressure", "airflow-switch"] as const;
const proofSchema = z.object({
  request: z.boolean(), feedback: z.enum(["on", "off", "unknown"]), delayElapsed: z.boolean(),
}).strict();
export type FanProofInput = z.input<typeof proofSchema>;

export function fanProof(mapped: boolean, test?: FanProofInput) {
  if (!mapped || !test || test.feedback === "unknown") return "inconclusive";
  if (test.request === (test.feedback === "on")) return "pass";
  return test.delayElapsed ? "mismatch" : "pending";
}

export function reviewRtu(elements: ModelState["elements"], equipmentId: string, proof?: FanProofInput) {
  const context = controlContext(elements, equipmentId);
  return context ? reviewContext(elements, context, proof) : null;
}

/** Airflow of the exhaust fans whose control points run with this unit. Null: none, or a fan with no airflow. */
function exhaustWithUnit(controls: UnitControls | null): number | null {
  const fans = controls?.exhaust ?? [];
  return fans.length === 0 ? null : fans.reduce((sum: number | null, f) => sum === null || f.cfm === null ? null : sum + f.cfm, 0);
}

function reviewContext(elements: ModelState["elements"], context: NonNullable<ReturnType<typeof controlContext>>,
  proof?: FanProofInput) {
  const { unit, controller, sensors, config, spaces, onboard } = context;
  const equipmentId = unit.part.id;
  const active = controller && config?.controllerId === controller.part.id ? config : null;
  const controls = unitControlsOf(elements, equipmentId);
  const wired = controls ? wiredPointsOf(controls) : [];
  const recorded = wired.some(p => p.id !== null && !p.older);
  // The unit's own room temperature point says which sensor it has; an older record names one.
  const placed = wired.find(p => p.purpose === "space.temperature" && !p.older && p.hostId !== equipmentId);
  const roomPart = placed ? elements[placed.hostId] : undefined;
  const at = roomPart?.kind === "part" ? spaceAt(elements, roomPart.levelId, roomPart.position)?.id : undefined;
  const room = placed && at && spaces.has(at) ? { sensorId: placed.hostId, spaceId: at as string } : null;
  const confirmed = room !== null || (!!active && context.confirmed);
  const sensorId = active?.sensorId || room?.sensorId || null;
  const spaceId = active?.spaceId || room?.spaceId || null;
  const spaceName = (id: string) => {
    const s = elements[id];
    return s?.kind === "space" ? [s.number, s.name].filter(Boolean).join(" ") : id;
  };
  const networkTrace = traceAirflow(elements, unit.part, unit.def);
  const airflow = supplyReview(elements, unit.part, unit.def, networkTrace);
  const issues: string[] = [];
  if (!supportsRtuDrawings(unit.def)) issues.push("List this unit's DX cooling coil in its sections.");
  if (!controller) issues.push("Connect exactly one DDC to the unit controls port.");
  else if (!active && !recorded) issues.push("Configure this controller.");
  if (!confirmed) issues.push("Confirm a linked sensor in a served space.");
  const fanId = unit.def.sections?.find(s => s.role === "fan")?.id ?? "supply_fan";
  const proofPoint = wired.find(p => p.purpose === fanId + ".proof" && p.hostId === equipmentId);
  const said = FAN_PROOFS.find(m => FAN_PROOF_SIGNAL[m] === proofPoint?.signal);
  const exhaust = context.exhaust && exhaustPathOf(elements, context.exhaust.part.id);
  const integration = {
    fanProof: (!proofPoint || proofPoint.older || !proofPoint.id ? active?.fanProof : said) ?? "unassigned" as const,
    exhaustId: active?.exhaustId || context.exhaust?.part.id || "",
    exhaustMark: context.exhaust?.part.mark || context.exhaust?.part.id || "UNASSIGNED",
    exhaustCfm: exhaust?.connectedCfm ?? null,
    authority: "DDC requests / OEM outputs" as const,
  };
  const exhaustCfm = onboard ? exhaustWithUnit(controls) : integration.exhaustCfm;
  const fanIssues = onboard
    ? controls?.exhaust.map(({ part }) => exhaustIssue(exhaustPathOf(elements, part.id), exhaustCfmOf(elements, part), spaces))
    : context.exhaust && exhaust ? [exhaustIssue(exhaust, context.exhaust.cfm, spaces)] : [];
  const problem = fanIssues?.find(issue => issue !== null);
  if (problem) issues.push(problem);
  else if (exhaustCfm === null) issues.push("Assign an exhaust fan with design airflow and independent proof.");
  else if (airflow.returnCfm == null || airflow.connectedCfm == null || Math.abs(airflow.connectedCfm - airflow.returnCfm - exhaustCfm) > 0.01) {
    issues.push("Supply, less return and exhaust, is not zero. Reconcile the three airflows.");
  }
  // An older record's sensor points count only while its sensor is still linked, in the space it was confirmed for.
  const assigned = (p: UnitPoint) => p.terminal !== "" && p.controllerId !== null && (p.older !== "ZT" && p.older !== "ZCO2" || (context.confirmed && !!(p.older === "ZT" ? context.sensor?.measuresTemperature : context.sensor?.measuresCO2)))
    && (p !== proofPoint || integration.fanProof !== "unassigned");
  const points = wired.map(p => ({
    id: p.older ? equipmentId + "/" + p.older : p.id ?? equipmentId + "/" + p.purpose, key: pointKey(p), tag: p.tag, name: p.name, io: p.type, device: p.device, unit: p.units || p.range, trend: p.trend, check: p.fieldCheck,
    channel: p.terminal, sourceId: p.hostId, mapped: assigned(p),
  }));
  const onFan = (end: string) => points[wired.findIndex(p => p.hostId === equipmentId && p.purpose === fanId + end)] ?? null;
  const fan = { command: onFan(".start"), proof: onFan(".proof") };
  if (integration.fanProof === "unassigned" && !onboard) issues.push("Select independent supply fan proof. A command or output echo cannot prove airflow.");
  // A factory controller's own terminals are its maker's; a project controller's are this design's to assign.
  const open = points.filter((p, i) => wired[i]?.controllerId !== equipmentId && (p.channel ? !p.mapped && wired[i] !== proofPoint : true)).map(p => p.tag);
  if (open.length) issues.push("No terminal assigned: " + open.join(", ") + ".");
  const label = unit.part.mark || equipmentId;
  const controllerMark = controller?.part.mark || controller?.part.id || "";
  const network = active?.network || "";
  const csv = csvRows([
    ["Point ID", "Equipment", "Controller", "Network", "Tag", "Function", "I/O", "Channel", "Source ID", "Space", "Unit", "Trend", "Check", "Status"],
    ...points.map(p => [p.id, label, controllerMark, network, p.tag, p.name, p.io, p.channel, p.sourceId,
      p.sourceId === sensorId && spaceId ? spaceName(spaceId) : "", p.unit, p.trend, p.check, p.mapped ? "Assigned" : "Review"]),
  ]);
  const operation = rtuOperation();
  if (unit.def.sections?.some(s => s.role === "reheat") && !wired.some(p => p.type === "AI" && /RH/.test(p.units))) issues.push("Add a humidity sensor and its point before enabling dehumidification.");
  const bacnet = rtuMap(label, controllerMark, network, active?.bacnet?.deviceId ?? null, controls);
  if (active && bacnet.deviceId === null) issues.push("Assign a BACnet device ID and verify the object list.");
  if (airflow.differenceCfm == null || Math.abs(airflow.differenceCfm) > 0.01) issues.push("Reconcile connected supply airflow with the unit rating.");
  if (unit.def.connectors.some(c => c.systemKind === "return_air" && c.flowDirection === "in")) {
    if (airflow.returnCfm == null) issues.push("Trace the return grilles and verify their design airflow.");
    else if (airflow.connectedCfm !== null && airflow.returnCfm > airflow.connectedCfm + 0.01) issues.push("Return airflow exceeds connected supply. Verify transfer air.");
  }
  const supplied = new Set(airflow.outlets.filter(o => o.cfm != null && o.cfm > 0).map(o => o.spaceId));
  if (!spaces.size || [...spaces].some(id => !supplied.has(id)) || [...supplied].some(id => !id || !spaces.has(id))) {
    issues.push("Confirm connected supply outlets for each served space.");
  }
  const sequence = String(paramValue(unit.def, unit.part.values, "sequence_of_operation") ?? "");
  return {
    version: controlsVersion(elements, equipmentId), bacnet, operation, integration,
    equipmentId: unit.part.id, mark: label, controllerId: controller?.part.id ?? null, controllerMark, network,
    sensorId, spaceId, confirmed,
    sensors: sensors.map(s => ({ id: s.part.id, mark: s.part.mark || s.part.id, spaceId: s.spaceId ?? null,
      space: s.spaceId ? spaceName(s.spaceId) : "", eligible: !!s.spaceId && spaces.has(s.spaceId) })),
    spaces: [...spaces].map(id => ({ id, name: spaceName(id) })),
    schedule: unit.def.scheduleKey || "", sequence, points, airflow, issues, csv,
    fan, proof: fanProof(!!fan.command?.mapped && !!fan.proof?.mapped, proof),
  };
}

const query = z.object({ equipmentId: z.string().min(1), proof: proofSchema.optional() }).strict();
export const RTU_READ: PackReadDef = {
  id: "mechanical.rtu_controls", label: "Rooftop unit controls, points, airflow and fan proof",
  run(model, input, scope) {
    const args = query.safeParse(input);
    if (!args.success) return { refused: "Choose a rooftop unit ID and valid fan feedback." };
    const missing = missingRtuReads(scope, "review");
    if (missing.length) return { refused: "Add " + missing.join(", ") + " to reads.kinds before reviewing the controls." };
    return reviewRtu(model.elements, asElementId(args.data.equipmentId), args.data.proof)
      ?? { refused: "Select a live unit with a supply outlet." };
  },
};

const scenario = z.object({ equipmentId: z.string().min(1), scenarioId: z.string().min(1) }).strict();
export const RTU_SIMULATION: PackReadDef = {
  id: "mechanical.rtu_simulation", label: "Offline rooftop sequence, alarm events and trend samples",
  run(model, input, scope) {
    const args = scenario.safeParse(input);
    const missing = missingRtuReads(scope, "simulation");
    if (missing.length) return { refused: "Add " + missing.join(", ") + " to reads.kinds before simulating the controls." };
    if (!args.success || !controlContext(model.elements, args.data.equipmentId)) return { refused: "Choose a live supply unit and a test scenario." };
    if (!rtuOperation().tests.some(t => t.id === args.data.scenarioId)) return { refused: "Select a scenario from the sequence test list." };
    return simulateRtu(args.data.scenarioId);
  },
};
