// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, type UnitSystem } from "@permitzip/bim-kernel";

export const ROUND_OFF_MM = 1e-6;

export function finePositiveLength(mm: number, units: UnitSystem): string {
  const fine = fineLengthText(mm, units);
  if (fine !== fineLengthText(0, units)) return fine;
  return units === "metric" ? "less than 0.1 mm" : 'less than 0.001"';
}

export function clearanceWitnesses<W extends { readonly deltaMm: number }>(
  { low, high }: { readonly low: W | null; readonly high: W | null }, toleranceIn: number,
) {
  const threshold = toleranceIn * 25.4 + ROUND_OFF_MM;
  const below = high && high.deltaMm > threshold ? high : null;
  const above = low && low.deltaMm < -threshold ? low : null;
  const marker = below && (!above || below.deltaMm >= -above.deltaMm) ? below : above;
  if (!marker) return null;
  return { marker, witnesses: [below, above].filter(w => w !== null) };
}
