// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import type { ModelState } from "@permitzip/bim-kernel";
import type { PackReadScope } from "@permitzip/bim-pack/runtime";
import type { MechanicalPackRead } from "../agent-tools";
import { CONTROL_POINTS_LIST } from "../schedules/control-points";
import { CONTROL_POINT_KIND } from "./points";
import { controlName, controlsIndexOf, deviceText, interlockText, NO_CONTROLLER } from "./resolve";
import { starterPointsOf } from "./starter";

/** The reads the `controls` script functions run: the same index the schematic, the points list and the checks use. */

const KINDS = ["part", "part_type", "service_link", CONTROL_POINT_KIND] as const;

/** A script that brought part of the model would read a device or a link as gone. */
function partial(scope: PackReadScope | undefined): { refused: string } | null {
  const missing = scope ? KINDS.filter((k) => !scope.holdsAll(k)) : [];
  return missing.length > 0 ? { refused: `include ${missing.map((k) => `"${k}"`).join(", ")} in reads.kinds, or set reads.all to true, so a device or link the script left out isn't read as missing` } : null;
}

export const CONTROL_POINTS_READ: MechanicalPackRead = {
  id: "mechanical.control_points",
  label: "Control points",
  run: (model: ModelState, _input: unknown, scope?: PackReadScope) => {
    const short = partial(scope);
    if (short) return short;
    const { elements } = model;
    const index = controlsIndexOf(elements);
    return {
      points: index.points.map((r) => ({
        ...r.point,
        system: r.system,
        systemId: r.systemId,
        device: deviceText(elements, r),
        ...(r.section ? { section: r.section.name } : {}),
        controller: r.controller ? controlName(elements, r.controller.id) : NO_CONTROLLER,
        ...(r.controller ? { controllerId: r.controller.id } : {}),
        onboard: r.onboard,
        ...(r.link ? { linkId: r.link.id } : {}),
        interlock: interlockText(elements, index, r),
        problems: r.problems.map((p) => ({ kind: p.kind, message: p.message })),
      })),
      devicesWithoutPoints: index.bareDevices.map((d) => ({ id: d.part.id, mark: controlName(elements, d.part.id), sections: d.sections.map((s) => s.id) })),
    };
  },
};

const starterInput = z.object({ partId: z.string().min(1) });
export const CONTROL_STARTER_READ: MechanicalPackRead = {
  id: "mechanical.control_starter_points",
  label: "Starter control points",
  run: (model, input) => {
    const parsed = starterInput.safeParse(input);
    const part = parsed.success ? model.elements[parsed.data.partId] : undefined;
    if (part?.kind !== "part") return { refused: "name a placed unit, fan or sensor" };
    if (model.elements[part.typeId]?.kind !== "part_type") return { refused: 'include "part_type" in reads.kinds, so the unit\'s sections can be read' };
    return starterPointsOf(model.elements, part);
  },
};

export const CONTROL_POINTS_LIST_READ: MechanicalPackRead = {
  id: "mechanical.control_points_list",
  label: "Points list schedule",
  run: () => CONTROL_POINTS_LIST,
};

export const CONTROL_READS: readonly MechanicalPackRead[] = [CONTROL_POINTS_READ, CONTROL_STARTER_READ, CONTROL_POINTS_LIST_READ];
