import type { Command } from "@permitzip/bim-kernel";

type Hosted = Extract<Command, { type: "create_hosted" }>;

/** Shared by BIMScript and the sample model. Door geometry belongs to the
 * type. Keep the operator side and other placement choices on their original
 * record, and never stamp the type's panel count or track onto the instance. */
export function sectionalDoorCommands(door: Hosted): readonly Command[] {
  if (!door.typeId || door.kind !== "opening" || door.openingType !== "door") throw new Error("Select a typed door opening.");
  if (Object.keys(door.values ?? {}).some(key => key.startsWith("architecture.sectional_"))) {
    throw new Error("Set the sections, track, lift and operator with sections, trackRadiusIn, liftType, highLift and operator, not in values.");
  }
  return [
    { ...door, values: { ...door.values, "architecture.door_operation": "ROLLINGUP" } },
    { type: "set_element_class", elementIds: [door.elementId], classId: "arch.sectional_door" },
  ];
}
