import { clip, type RuleContext, type RuleDef } from "@permitzip/bim-lint";
import { isPlaced, serviceHasMember, serviceIssues, type BimElement, type PartInstance, type ServiceLink, type ValidationIssue } from "@permitzip/bim-kernel";
import { atOf } from "../lint/electrical";
import {
  FIRE_ALARM_CIRCUIT_TYPES,
  acceptedCircuitTypes,
  circuitDesign,
  fireAlarmRoleOf,
  isFireAlarmCircuit,
  panelOutputIssue,
} from "./model";

/**
 * Fire-alarm model integrity: is each device on a circuit, and does each
 * circuit have a panel. It reads the stored circuit links, never a drawn
 * line, and it says nothing about whether the design is correct: spacing,
 * capacity, listings and code compliance are not checked here.
 */

const RULE = "fire-alarm-connectivity";
const FIX = "bim_run_script";
const TYPES = FIRE_ALARM_CIRCUIT_TYPES.join(", ");

const name = (el: BimElement): string => (el.kind === "part" && el.mark.trim() !== "" ? el.mark.trim() : el.id);

function emit(ctx: RuleContext, subject: string, severity: "error" | "warning", ids: readonly string[], at: string, message: string, hint: string): void {
  ctx.emit({ rule: RULE, severity, subject, elementIds: [...ids], at: atOf(ctx, at), message: clip(message), fix: { tool: FIX, hint: clip(hint, 120) } });
}

function checkDevice(ctx: RuleContext, part: PartInstance): void {
  const els = ctx.model.elements;
  const role = fireAlarmRoleOf(els, part);
  if (role === null) return;
  if (role === "panel") {
    // A panel can also receive power. Only inspect its outgoing links here.
    let assigned = false;
    for (const id of part.feeds ?? []) {
      const link = els[id];
      if (!link || isFireAlarmCircuit(link)) assigned = true;
      if (!link || (isFireAlarmCircuit(link) && link.source.elementId !== part.id)) {
        emit(ctx, `invalid_feed:${id}`, "error", [part.id], part.id, `${name(part)} lists a missing or incorrectly assigned circuit ${id}`, "restore the circuit or correct its source");
      }
    }
    if (!assigned && isPlaced(part)) {
      emit(ctx, "no_outgoing_circuit", "warning", [part.id], part.id, `${name(part)} has no fire-alarm circuits yet`, "add a circuit with fireAlarm.addCircuit or verify this panel is a spare");
    }
    return;
  }
  const circuits: ServiceLink[] = [];
  let broken = false;
  for (const [connector, id] of Object.entries(part.served ?? {})) {
    const link = els[id];
    if (!link) {
      broken = true;
      emit(ctx, `unknown_circuit:${id}`, "error", [part.id], part.id, `${name(part)} refers to circuit ${id}, which is not in the model`, "assign it to an existing circuit, or restore the circuit");
    } else if (isFireAlarmCircuit(link)) {
      if (serviceHasMember(link, part.id, connector)) circuits.push(link);
      else {
        broken = true;
        emit(ctx, `unlisted_device:${id}`, "error", [part.id, id], part.id, `${name(part)} refers to circuit ${circuitDesign(link).name} but that circuit does not list this device on ${connector}`, "restore the circuit membership or correct the device assignment");
      }
    }
  }
  if (circuits.length === 0 && !broken && isPlaced(part)) {
    emit(ctx, "no_circuit", "warning", [part.id], part.id, `${name(part)} is not on a fire-alarm circuit`, "add it to a circuit with fireAlarm.addDevices");
    return;
  }
  const accepted = acceptedCircuitTypes(els, part);
  if (accepted === null) return;
  for (const link of circuits) {
    const { circuitType, name: circuitName } = circuitDesign(link);
    if (circuitType === null || accepted.includes(circuitType)) continue;
    emit(
      ctx, `type_mismatch:${link.id}`, "error", [part.id, link.id], part.id,
      `${name(part)} accepts ${accepted.join(" or ")} circuits (its type says so) but is on ${circuitType} circuit ${circuitName}`,
      "move it to a circuit of an accepted type, or correct the type's accepted circuit types",
    );
  }
}

function checkCircuit(ctx: RuleContext, link: ServiceLink): void {
  const els = ctx.model.elements;
  const { name: circuitName, circuitType } = circuitDesign(link);
  const panel = els[link.source.elementId];
  const at = panel?.kind === "part" ? panel.id : (link.members[0]?.elementId ?? link.id);
  if (circuitType === null) {
    emit(ctx, "no_type", "error", [link.id], at, `Circuit ${circuitName} has no valid type; it must be one of ${TYPES}`, "set the circuit type to SLC, NAC or IDC");
  }
  if (panel === undefined) {
    emit(ctx, "unknown_panel", "error", [link.id], at, `Circuit ${circuitName} refers to panel ${link.source.elementId}, which is not in the model`, "assign the circuit to an existing fire-alarm panel");
  } else if (panel.kind !== "part" || fireAlarmRoleOf(els, panel) !== "panel") {
    emit(ctx, "not_a_panel", "error", [link.id, panel.id], at, `Circuit ${circuitName} is assigned to ${name(panel)}, which is not a fire-alarm panel`, "assign the circuit to a fire-alarm control panel");
  } else {
    const outputIssue = circuitType && panelOutputIssue(els, panel, link.source.port, circuitType);
    if (outputIssue) emit(ctx, "panel_output", "error", [link.id, panel.id], at, `${circuitName}: ${outputIssue}`, "select a compatible panel connector");
    if (!isPlaced(panel)) {
      emit(ctx, "unplaced_panel", "warning", [link.id, panel.id], at, `Circuit ${circuitName} is assigned to a panel that has not been placed`, "place the panel or select an existing panel");
    }
    if (link.members.length === 0) {
      emit(ctx, "empty_circuit", "warning", [link.id, panel.id], at, `Circuit ${circuitName} has no devices yet`, "add devices with fireAlarm.addDevices or verify this is a spare circuit");
    }
    // Use the same structural checks as the editor, including the reverse
    // pointers from both the panel and every device on the loop.
    const issues: ValidationIssue[] = [];
    serviceIssues(els, link, issues);
    for (const issue of issues) {
      emit(ctx, `circuit_integrity:${link.id}:${issue.code}`, "error", issue.elementIds, at, `${circuitName}: ${issue.message}`, "restore both ends of the circuit or correct its membership");
    }
    for (const end of link.members) {
      const device = els[end.elementId];
      if (device?.kind !== "part") continue;
      const role = fireAlarmRoleOf(els, device);
      if (role === null || role === "panel") {
        emit(ctx, `check_role:${link.id}`, "warning", [device.id, link.id], at, `${name(device)} on ${circuitName} has no declared fire-alarm device role`, "verify this circuit member and the role in its part type");
      }
      if (!isPlaced(device) || !ctx.coexists(panel.id, device.id)) {
        emit(ctx, `check_placement:${link.id}`, "warning", [device.id, link.id], at, `${name(device)} and panel ${name(panel)} are not placed together in any phase`, "check placement and construction phases before relying on this circuit");
      }
    }
  }
}

export const fireAlarmRules: readonly RuleDef[] = [
  {
    id: RULE,
    version: 1,
    pack: "electrical",
    severity: "warning",
    title: "A fire-alarm device with no circuit, an empty or broken circuit, a missing panel or type, or a device on a circuit type it does not accept. Model integrity only: no spacing, capacity or code check",
    scope: "element",
    kinds: ["part", "service_link"],
    reads: ["service_link", "part", "part_type"],
    run: (ctx, el) => {
      if (el.kind === "part") checkDevice(ctx, el);
      else if (isFireAlarmCircuit(el)) checkCircuit(ctx, el);
    },
  },
];
