// SPDX-License-Identifier: Apache-2.0
import { lengthText, unitSystemOf, wallEndAttachmentContact, type UnitSystem, type WallEndAttachmentContact } from "@permitzip/bim-kernel";
import { feet } from "../format";
import type { RuleDef } from "../registry";
import { finePositiveLength, ROUND_OFF_MM } from "./junction-measurements";

/** What keeps the end from its named part, in words that follow "does not join the … of its intended wall". */
function cause(contact: Exclude<WallEndAttachmentContact, { readonly met: true }>, units: UnitSystem): string {
  switch (contact.why) {
    case "apart": {
      if (contact.gapMm <= ROUND_OFF_MM) return "";
      const rounded = lengthText(contact.gapMm, units);
      return `: it is ${rounded === lengthText(0, units) ? finePositiveLength(contact.gapMm, units) : rounded} away`;
    }
    case "other_part": return contact.joinDisabled
      ? `: it is within reach of that wall's ${contact.meets}, but joining is disabled`
      : `: it meets that wall's ${contact.meets} instead`;
    case "elevation": return ": the walls do not overlap in height";
    case "level": return ": that wall is on another level";
    case "own_end_disallowed": return ": this end is set not to join";
    case "target_end_disallowed": return ": that end is set not to join";
    default: return "";
  }
}

export const wallEndJunctionRule: RuleDef = {
  id: "wall-end-junction", title: "A wall end no longer joins its intended wall", version: 1,
  pack: "coordination", severity: "warning", scope: "element", kinds: ["wall"], reads: ["level"],
  readersOf: (index, changedIds) => index.wallsAttachedTo(changedIds),
  run(ctx, wall) {
    if (wall.kind !== "wall" || !wall.endAttachments) return;
    for (const end of ["start", "end"] as const) {
      const target = wall.endAttachments[end];
      const contact = target ? wallEndAttachmentContact(ctx.model.elements, wall, end, target) : null;
      if (!target || !contact || contact.met) continue;
      const level = ctx.levelNameOf(wall);
      const point = wall[end];
      const offset = wall.placement?.kind === "line" ? wall.placement[end === "start" ? "startOffsetMm" : "endOffsetMm"] : 0;
      const message = contact.why === "target"
        ? `The ${end} of this wall refers to a missing target wall. Choose its intended wall.`
        : `The ${end} of this wall does not join the ${target.part} of its intended wall${cause(contact, unitSystemOf(ctx.model))}.`;
      ctx.emit({
        rule: "wall-end-junction", severity: "warning", elementIds: [wall.id, target.wallId], message,
        subject: `${wall.id}/${end}/${target.part}`,
        at: { level, x_ft: feet(point.x, 5), y_ft: feet(point.y, 5), z_ft: feet((ctx.elevationOfLevel(level) ?? 0) + (offset ?? 0), 5) },
      });
    }
  },
};
