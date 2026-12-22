// SPDX-License-Identifier: Apache-2.0
import type { BimElement, PackParameterSet, PartInstance, PartTypeDefinition } from "@permitzip/bim-kernel";
import { distributionKindOf, distributionOf } from "./systems";

type Elements = Readonly<Record<string, BimElement>>;
export type StandbyKind = "generator" | "transfer_switch" | "ups" | "inverter";
export type DeclaredStandbyRole = "none" | "ups" | "inverter";
const ROLE = "electrical.standby_role";

export const STANDBY_ROLE_PARAMETERS: PackParameterSet = {
  id: "electrical.standby_source",
  label: "Standby supply",
  parameters: [{
    key: ROLE, label: "Standby source role", group: "Electrical", classes: ["mep.electrical_equipment"],
    valueType: "choice", choices: ["auto", "none", "ups", "inverter"],
    description: "Auto uses the equipment type. None excludes this source. Declare a UPS or standby inverter only for equipment with that function. This records neither capacity nor runtime.",
  }],
};

export const LIGHTING_INVERTER_TYPE = /\b(?:emergency[- ]+lighting|lighting|emergency)[- ]+inverter\b/gi;
const NOT_BACKUP = /\b(?:pv|photovoltaic|grid[- ]?(?:tied?|following)|battery\s+(?:cabinet|rack))\b/i;

/** The legacy type heuristic, independent of any instance declaration. */
export function isLightingInverterType(definition: PartTypeDefinition): boolean {
  const words = `${definition.familyName} ${definition.typeName}`;
  return definition.category === "electrical_equipment" && !NOT_BACKUP.test(words) && words.search(LIGHTING_INVERTER_TYPE) !== -1;
}

/** A missing choice preserves legacy behavior. A malformed stored choice cannot establish a source. */
export function declaredStandbyRole(part: PartInstance): DeclaredStandbyRole | undefined {
  const value = part.values[ROLE];
  if (value == null || value === "auto") return undefined;
  return value === "inverter" || value === "ups" ? value : "none";
}

/** Shared supply classification. This is independent of a light's own emergency designation and ratings. */
export function standbyKindOf(elements: Elements, part: PartInstance): StandbyKind | null {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type" || type.definition.category !== "electrical_equipment") return null;
  const role = declaredStandbyRole(part);
  if (role === "none") return null;
  // Keep the existing voltage check for generators and switches. Never classify a switch as a source.
  // Other types need no connector resolution, even on a branch serving many fixtures.
  const kind = distributionKindOf(type, part);
  if (kind === "generator" || kind === "transfer_switch") return distributionOf(elements, part)?.kind === kind ? kind : null;
  if (role) return role;
  const words = `${type.definition.familyName} ${type.definition.typeName}`;
  if (NOT_BACKUP.test(words)) return null;
  if (/\bups\b|uninterruptible/i.test(words)) return "ups";
  return isLightingInverterType(type.definition) ? "inverter" : null;
}
