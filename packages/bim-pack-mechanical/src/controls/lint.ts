// SPDX-License-Identifier: Apache-2.0
import type { BimElement } from "@permitzip/bim-kernel";
import { clip, feet, type RuleContext, type RuleDef } from "@permitzip/bim-lint";
import { CONTROL_POINT_KIND } from "./points";
import { controlName, controlsIndexOf, type ControlPointProblemKind } from "./resolve";

/**
 * Control point checks. They read the index the schematic and the points list
 * read, so a finding names exactly what those two print as missing.
 *
 *   control-point-no-device            its device, or that device's section, is gone
 *   control-point-no-controller        no control link carries it to a controller
 *   control-terminal-used-twice        two points on one controller terminal
 *   control-object-used-twice          two points naming one network object on a controller (a warning)
 *   control-interlock-source-missing   the point it is interlocked to is gone
 *   control-device-no-point            a sensor or a device on a control link that no point names
 */

const POINT_KINDS = [CONTROL_POINT_KIND] as const;
const READS = ["part", "part_type", "service_link", CONTROL_POINT_KIND] as const;

function at(ctx: RuleContext, el: BimElement | null) {
  const body = el ? ctx.body(el.id) : null;
  const c = body ? { x: (body.box.min.x + body.box.max.x) / 2, y: (body.box.min.y + body.box.max.y) / 2, z: body.box.min.z } : { x: 0, y: 0, z: 0 };
  return { level: el ? ctx.levelNameOf(el) : "", x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(c.z) };
}

/** A script that brought only some of the model would see devices as missing. */
const partialModelReadIssue: RuleDef["partialModelReadIssue"] = (_model, scope) => {
  const missing = READS.filter((kind) => !scope.holdsAll(kind));
  return missing.length > 0 ? `To check control points, include ${missing.join(", ")} in reads.kinds or set reads.all to true.` : null;
};

function pointRule(id: string, title: string, kinds: readonly ControlPointProblemKind[], hint: string, severity: RuleDef["severity"] = "error"): RuleDef {
  return {
    id,
    version: 1,
    pack: "systems",
    severity,
    title,
    scope: "element",
    kinds: POINT_KINDS,
    reads: READS,
    partialModelReadIssue,
    run: (ctx, el) => {
      const r = controlsIndexOf(ctx.model.elements).byId.get(el.id);
      for (const p of r?.problems ?? []) {
        if (!kinds.includes(p.kind)) continue;
        // Both points on a shared terminal or object find each other: say it once, on the first.
        if ((p.kind === "terminal_used_twice" || p.kind === "object_used_twice") && p.withIds.some((other) => other < el.id)) continue;
        ctx.emit({ rule: id, severity, elementIds: [el.id, ...p.withIds, ...(r?.host ? [r.host.id] : [])], at: at(ctx, r?.host ?? null), message: clip(p.message), fix: { tool: "bim_run_script", hint } });
      }
    },
  };
}

export const controlPointRules: readonly RuleDef[] = [
  pointRule("control-point-no-device", "A control point whose device or equipment section is gone", ["no_host", "no_section"], "delete the point, or give it a device with controls.setPoint"),
  pointRule("control-point-no-controller", "A control point with no controller", ["no_controller"], "link its device to a controller with controls.link"),
  pointRule("control-terminal-used-twice", "Two control points on one controller terminal", ["terminal_used_twice"], "give one of them another terminal"),
  pointRule("control-object-used-twice", "Two control points on one network object", ["object_used_twice"], "give one of them another network object", "warning"),
  pointRule("control-interlock-source-missing", "A control point interlocked to a point that is gone", ["interlock_missing"], "set its interlock again with controls.setPoint"),
  {
    id: "control-device-no-point",
    version: 1,
    pack: "systems",
    severity: "warning",
    title: "A sensor or controlled device with no control point",
    scope: "element",
    kinds: ["part"],
    reads: READS,
    partialModelReadIssue,
    run: (ctx, el) => {
      const bare = controlsIndexOf(ctx.model.elements).bareById.get(el.id);
      if (!bare) return;
      const name = controlName(ctx.model.elements, el.id);
      const what = bare.sections.length > 0 && bare.sections.length < 4 ? `${name}: ${bare.sections.map((s) => s.name.toLowerCase()).join(", ")}` : name;
      ctx.emit({ rule: "control-device-no-point", severity: "warning", elementIds: [el.id], at: at(ctx, el), message: clip(`${what} has no control point, so it is not on the points list`), fix: { tool: "bim_run_script", hint: "add one with controls.addPoints, or controls.starterPoints for a unit" } });
    },
  },
];
