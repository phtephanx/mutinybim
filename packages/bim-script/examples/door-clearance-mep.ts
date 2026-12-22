// SPDX-License-Identifier: Apache-2.0
// Beams, pipes and fixtures in front of a door: the door clearance check.
//
// A hard clash check passes when a drain stack stands 12 in. in front of a door, because the pipe never
// touches the door panel. `architecture.door_clearance` checks the door's clear floor instead: the leaf
// swing the plan draws and a landing on each side of the doorway (the door's width plus 3 in. at each
// jamb, 36 in. deep from the wall face for an exterior door under IRC R311.3 / VRC, 44 in. under
// IBC 1010.1.5 / VCC). The landing screen stops at the lower of the head and 80 in.
// Check the full native swing to the head. Confirm applicable code and exceptions separately.
// An element in the landing of an exterior door is an error (architecture.exterior_door_landing), otherwise a
// warning (architecture.door_clearance): two rule ids, so an accepted warning never hides the error.
//
// `checks.doorClearance` runs the rule alone; `checks.clashes` runs it with every other coordination rule.
// It checks doors in a linked architectural IFC the same way (both landings; a linked door's swing
// isn't in the link). With a linked model attached, the last report lists those findings.
//
// Run with `bim_run_script` or `npm run example -- door-clearance-mep`.
import { building, checks, defineScript, equipment, routes, units } from "@permitzip/bim-script";

const { ft } = units;
const inch = units.in;
// The warning, and the error for an element in an exterior door's landing, each under its own rule id.
const RULES = ["architecture.door_clearance", "architecture.exterior_door_landing"];

export default defineScript({
  kind: "layout",
  reads: { levels: true, linked: true, kinds: ["wall", "opening", "element_type", "beam", "part", "part_type", "run_segment", "run_fitting", "mep_system", "component"] },
  parameters: { stackOffset: { type: "quantity", kind: "length", unit: "in", label: "Drain stack in front of the door's wall face", default: inch(12), min: inch(2), max: inch(120) } },
  run(ctx, { stackOffset }) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    // Well clear of the Showcase building.
    const X = 260000;
    const Y = 200000;
    const at = (xFt: number, yIn: number) => ({ x: units.mm(X + Math.round(xFt * 304.8)), y: units.mm(Y + Math.round(yIn * 25.4)) });

    // A 6 in. exterior wall along +x with a 36 x 80 in. exterior entry door at its middle; the door swings to +y.
    const wall = building.wall(ctx, { level, from: at(0, 0), to: at(12, 0), thickness: inch(6), height: ft(9) });
    const door = building.door(ctx, { wall, along: ft(6), width: inch(36), height: inch(80), mark: "DC-1", swing: "inward", external: true });

    // A 2 in. drain stack in front of the door: wall face (3 in.) plus the offset.
    const system = { id: ctx.id("door-clearance-san"), kind: "sanitary" as const, name: "Laundry drain" };
    const y = 3 + units.in_(stackOffset, "in");
    const stack = routes.along(ctx, { id: "door-clearance-stack", level, domain: "pipe", size: routes.pipe(inch(2), "pvc"), system,
      height: ft(0), points: [{ ...at(6.3, y), height: ft(0) }, { ...at(6.3, y), height: ft(8.5) }] });
    // A pipe above the 80 in. door head, crossing in front of the door: clears the doorway, not flagged.
    const overhead = routes.along(ctx, { id: "door-clearance-overhead", level, domain: "pipe", size: routes.pipe(inch(2), "pvc"), system,
      height: ft(8.5), points: [at(2, 24), at(10, 24)] });
    // A utility sink 4 ft along the wall from the door's edge: outside both landings, not flagged.
    const beside = equipment.place(ctx, { id: "door-clearance-sink", level, type: "builtin:plumbing-mop-sink@1", at: at(11, 18), mark: "DC-MS1" });

    // A low beam in the opposite landing, without any overlap with the panel or its swing.
    const girt = building.beam(ctx, { level, from: at(3, -21), to: at(9, -21), mark: "DC-B1",
      width: inch(4), depth: inch(4), baseOffset: ft(3) });

    // The check on what this script drew, then the same check under the IBC landing depth.
    const found = checks.clashes(ctx, { types: ["door_clearance"], scope: "touched", maxFindings: 50 });
    // checks.doorClearance runs that rule alone; ruleParams on checks.clashes sets the same parameters by rule id.
    const ibc = checks.doorClearance(ctx, { codeBasis: "IBC 1010.1.5", scope: "touched" });
    const deeper = checks.clashes(ctx, { onlyRules: RULES, scope: "touched", ruleParams: Object.fromEntries(RULES.map((id) => [id, { landing_depth_in: 60 }])) });
    const stackIds = new Set([stack.segment(1), stack.segment(2)]);
    const onStack = found.filter((f) => f.elementIds.some((id) => stackIds.has(id)));
    if (onStack.length === 0 || !onStack.every((f) => f.elementIds.includes(door) && f.severity === "error")) {
      throw new Error(`Expected the stack in front of exterior door DC-1 to be an error; got ${JSON.stringify(found.map((f) => f.message))}`);
    }
    if (!found.some((f) => f.elementIds.includes(girt) && f.elementIds.includes(door) && f.severity === "error")) {
      throw new Error("Expected the low beam across the exterior landing to be an error.");
    }
    if (found.some((f) => f.elementIds.includes(overhead.segment(1)) || f.elementIds.includes(beside.id))) {
      throw new Error("The pipe above the head and the sink beside the door clear the doorway.");
    }

    // Doors in a linked architectural model, when one is attached: every element in their landings, model-wide.
    const linkedDoors = ctx.model.linkedOpenings({ levelId: ctx.model.levels().find((l) => l.name === "Level 1")?.id, kind: "door" });
    const linked = linkedDoors.length > 0 ? checks.clashes(ctx, { onlyRules: RULES, scope: "all", maxFindings: 50 }).filter((f) => (f.linked?.length ?? 0) > 0) : [];

    const rules = checks.rules(ctx, { ids: RULES });
    ctx.report("Door clearance", {
      rules: rules.map((r) => ({ id: r.id, severity: r.severity })),
      parameters: rules[0]?.parameters.map((p) => ({ name: p.name, value: p.value, default: p.default })),
      findings: found.map((f) => ({ severity: f.severity, elements: f.elementIds, message: f.message })),
      ibc: ibc.map((f) => f.message),
      landing60in: deeper.map((f) => f.message),
      linkedDoors: linkedDoors.length,
      linkedFindings: linked.map((f) => ({ severity: f.severity, door: f.linked?.[0]?.globalId, elements: f.elementIds, message: f.message })),
    });
    ctx.note({ publicNote: "Check a low beam, a drain stack, an overhead pipe and a sink against a door's swing and landing." });
    ctx.label(`Door DC-1: ${onStack.length} clearance finding(s) on the drain stack and one on the low beam. Overhead pipe and sink clear`);
  },
});
