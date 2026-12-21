// SPDX-License-Identifier: Apache-2.0
import { convert, unitAllowed, type Kind, type UnitCode } from "@permitzip/bim-units";
import type { BimElement, ParamValue } from "../types";
import { elementValueSource } from "./types";

/** For quantities with ambiguous legacy storage, write or clear the dimension with its number. */
export function quantityValues<T extends number | null>(key: string, value: T, unit: UnitCode): Record<string, T | UnitCode> {
  return { [key]: value, [`${key}_unit`]: value === null ? value : unit };
}

/**
 * Never borrow an inherited unit for an instance override or vice versa.
 * A bare historical alias has always used the library's declared unit.
 * An unstamped canonical number is ambiguous unless it is zero.
 */
export function readElementQuantityValue(
  elements: Readonly<Record<string, BimElement>>, el: BimElement, key: string, kind: Kind, unit: UnitCode,
  aliases: readonly string[] = [],
): number | "unverified" | null {
  const source = elementValueSource(elements, el, key);
  if (source.value === undefined) {
    for (const alias of aliases) {
      const legacy = elementValueSource(elements, el, alias).value;
      if (legacy !== undefined) return typeof legacy === "number" && Number.isFinite(legacy) ? legacy : null;
    }
    return null;
  }
  if (typeof source.value !== "number" || !Number.isFinite(source.value)) return null;
  if (source.value === 0) return 0;
  const stamp = elementValueSource(elements, el, `${key}_unit`);
  const stored: ParamValue | undefined = source.from === "type" ? stamp.typeValue : stamp.from === "instance" ? stamp.value : undefined;
  if (typeof stored !== "string" || !unitAllowed(kind, stored) || !unitAllowed(kind, unit)) return "unverified";
  return convert(source.value, stored as UnitCode, unit);
}
