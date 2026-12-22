// SPDX-License-Identifier: Apache-2.0
/**
 * Octave bands and decibel arithmetic for the duct sound calcs. A band with no
 * known value is null all the way through; nothing here fills one in.
 */

/** Octave band centers the duct sound calcs work in, Hz. */
export const OCTAVE_BANDS_HZ = [63, 125, 250, 500, 1000, 2000, 4000, 8000] as const;
export const BAND_COUNT = OCTAVE_BANDS_HZ.length;

/** The six bands most sound absorption tests report: 125 to 4000 Hz. */
export const ABSORPTION_BANDS_HZ = [125, 250, 500, 1000, 2000, 4000] as const;

/** 500 to 4000 Hz: the four bands of the speech interference level (UFC 3-450-01, 3-4). */
export const SPEECH_BAND_INDEXES = [3, 4, 5, 6] as const;

/** One value per octave band, 63 to 8000 Hz. Null: not known, and the caller says why. */
export type BandValues = readonly (number | null)[];

export function eachBand<T>(at: (band: number) => T): T[] {
  return OCTAVE_BANDS_HZ.map((_, i) => at(i));
}

export function bandAt(values: BandValues, band: number): number | null {
  return values[band] ?? null;
}

/** Energy sum of decibel values; null for an empty list. */
export function sumDb(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return 10 * Math.log10(values.reduce((sum, v) => sum + 10 ** (v / 10), 0));
}

/** "63 and 8000 Hz", "125, 250 and 500 Hz". */
export function bandWords(bands: readonly number[]): string {
  const names = bands.map((b) => String(OCTAVE_BANDS_HZ[b]));
  const last = names.pop();
  if (last === undefined) return "";
  return `${names.length > 0 ? `${names.join(", ")} and ` : ""}${last} Hz`;
}

export const round1 = (v: number): number => Math.round(v * 10) / 10 + 0;
export const round1OrNull = (v: number | null): number | null => (v === null ? null : round1(v));
