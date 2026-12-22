// SPDX-License-Identifier: Apache-2.0
/**
 * Published coefficients for the duct sound calcs, each with the table or
 * equation it was read from.
 *
 * The duct and room tables are from a US Department of Defense manual, a work
 * of the US government that anyone may copy: UFC 3-450-01, Noise and Vibration
 * Control (8 December 2022), Appendix C. Its duct tables reprint TM 5-805-4 /
 * AFJMAN 32-1090(I) (26 May 1995). Where the 2022 retyping differs from the
 * 1995 page and breaks the trend of its neighbors, the 1995 value is used;
 * those cells are marked "1995".
 *
 * The manual describes sheet metal duct with a 1 in. coated liner of 1.5 to
 * 3 lb/ft3 and airflow under 2,000 fpm. Outside that it gives nothing, so the
 * calcs give nothing.
 */
import { methodCite, type Citation } from "@permitzip/bim-calc";

const UFC = "UFC 3-450-01 (8 Dec 2022)";
const NASA = "NASA SP-5108 (1981)";

export const SOUND_CITES = {
  natural: methodCite(UFC, "Table C-33", "natural attenuation in unlined rectangular sheet metal duct"),
  lined: methodCite(UFC, "Table C-34", "1 in. liner, added to Table C-33 (C-10.2.4.5, C-11.2.3.1). Misprints read from TM 5-805-4 (1995) Table 7-3"),
  branch: methodCite(UFC, "Equation C-16", "power divides by branch area over the total area leaving"),
  endReflection: methodCite(UFC, "Table C-36", "end reflection loss, C-10.2.6"),
  elbow: methodCite(UFC, "Table C-37", "90° elbows, C-10.2.7"),
  flanking: methodCite(UFC, "C-11.2.3.1 and C-11.2.3.5", "about 50 dB is the most a connected duct gives, because sound travels along its walls"),
  room: methodCite(UFC, "Equations C-2 and C-3, Table C-2", "room sound pressure from sound power, room constant and distance"),
  absorptionEnds: methodCite(UFC, "C-3.2", "absorption at 63 Hz as 0.7 of the 125 Hz value and at 8000 Hz as 0.8 of the 4000 Hz value when not measured"),
  roomToRoom: methodCite(UFC, "Equation C-4", "level in the receiving room through an area with a known transmission loss"),
  aWeighting: methodCite(UFC, "Table A-2", "A-weighting by octave band"),
  plenum: methodCite(NASA, "7.3.4.1", "lined plenum chamber: opening area, distance, angle and chamber absorption"),
  speechBands: methodCite(UFC, "3-4", "speech interference bands, 500 to 4000 Hz"),
  nc: methodCite("Noise criterion (NC) curves", "tangency method", "curve levels as tabulated at engineeringtoolbox.com/nc-noise-criterion-d_725.html, checked against NASA SP-5108 Fig. 3.3"),
} as const satisfies Record<string, Citation>;

/** A-weighting, dB, 63 to 8000 Hz (UFC Table A-2). */
export const A_WEIGHTING_DB = [-26.2, -16.1, -8.63, -3.23, 0, 1.2, 0.96, -1.13] as const;

/** Table C-34: the liner is this thick. */
export const TABLE_LINER_IN = 1;
/** Table C-34 note d. */
export const LINED_MAX_VELOCITY_FPM = 2000;
/** Table C-34: the shaded cells count at most this much of one straight run. */
export const LINED_SHADED_MAX_FT = 10;
/** C-11.2.3.1 and C-11.2.3.5. */
export const FLANKING_LIMIT_DB = 50;

/** Table C-33, dB per ft at 63, 125 and 250 Hz and over, by perimeter over area (in/in2). */
export function naturalPerFt(perimeterOverArea: number): readonly [number, number, number] {
  if (perimeterOverArea > 0.31) return [0, 0.3, 0.1];
  if (perimeterOverArea >= 0.13) return [0.3, 0.1, 0.1];
  return [0.1, 0.1, 0.1];
}

export interface LinedRow {
  readonly longIn: number;
  /** dB per ft at 63, 125, 250, 500, 1000, 2000, 4000 Hz. */
  readonly perFt: readonly number[];
  /** The 1000 Hz cell is in the shaded area (2000 and 4000 Hz always are): 10 ft of a straight run at most. */
  readonly shaded1k: boolean;
}

const lined = (longIn: number, perFt: readonly number[], shaded1k = false): LinedRow => ({ longIn, perFt, shaded1k });

/** Table C-34: by the clear inside short side, then the clear inside long side, in. */
export const LINED_DUCT: readonly { readonly shortIn: number; readonly rows: readonly LinedRow[] }[] = [
  { shortIn: 4, rows: [
    lined(4, [0.16, 0.44, 1.21, 3.32, 9.1, 10.08, 3.5]),
    lined(6, [0.13, 0.37, 1.01, 2.77, 7.58, 8.26, 3.13]),
    lined(8, [0.12, 0.33, 0.91, 2.49, 6.82 /* 1995 */, 6.45, 2.57]),
    lined(10, [0.11, 0.31, 0.85, 2.32, 6.37, 5.02, 2.07]),
  ] },
  { shortIn: 6, rows: [
    lined(6, [0.12, 0.34, 0.93, 2.56, 7.01, 7.5, 3.17]),
    lined(10, [0.1, 0.27, 0.75, 2.04, 5.61, 5.67, 2.67]),
    lined(12, [0.09, 0.26, 0.7, 1.92, 5.26, 4.8, 2.33]),
    lined(18, [0.08, 0.23, 0.62, 1.7, 4.67, 2.95, 1.51]),
  ] },
  { shortIn: 8, rows: [
    lined(8, [0.1, 0.28, 0.77, 2.12, 5.82, 6.08, 2.94]),
    lined(12, [0.09, 0.24, 0.65, 1.77, 4.85, 4.98, 2.64]),
    lined(16, [0.08, 0.21, 0.58, 1.59, 4.37, 3.89 /* 1995 */, 2.17]),
    lined(24, [0.07, 0.19, 0.52, 1.42, 3.88, 2.39 /* 1995 */, 1.41]),
  ] },
  { shortIn: 10, rows: [
    lined(10, [0.09, 0.24, 0.67, 1.84, 5.04, 5.17, 2.79]),
    lined(16, [0.07, 0.2, 0.55, 1.49, 4.1, 4.04, 2.41]),
    lined(20, [0.07, 0.18, 0.5, 1.38, 3.78, 3.3, 2.05]),
    lined(30, [0.06, 0.16, 0.45, 1.23, 3.36, 2.03, 1.34]),
  ] },
  { shortIn: 12, rows: [
    lined(12, [0.08, 0.22, 0.6, 1.64, 4.48, 4.52, 2.67]),
    lined(18, [0.07, 0.18, 0.5, 1.36, 3.74, 3.71, 2.39 /* 1995 */]),
    lined(24, [0.06, 0.16, 0.45, 1.23, 3.36 /* 1995 */, 2.89, 1.97]),
    lined(36, [0.05, 0.15, 0.4, 1.09, 2.99, 1.78, 1.28]),
  ] },
  { shortIn: 15, rows: [
    lined(15, [0.07, 0.19, 0.52, 1.42, 3.88, 3.84, 2.53]),
    lined(22, [0.06, 0.16, 0.43, 1.19, 3.27, 3.2, 2.29]),
    lined(30, [0.05, 0.14, 0.39, 1.06, 2.91, 2.46 /* 1995 */, 1.86]),
    lined(45, [0.05, 0.13, 0.34, 0.94, 2.17, 1.51, 1.21], true),
  ] },
  { shortIn: 18, rows: [
    lined(18, [0.06, 0.17, 0.46, 1.26, 3.45, 3.37, 2.42]),
    lined(28, [0.05, 0.14, 0.38, 1.03, 2.84, 2.69, 2.13]),
    lined(36, [0.05, 0.13, 0.34, 0.94, 2.59, 2.15, 1.78]),
    lined(54, [0.04, 0.11, 0.31, 0.84, 1.65, 1.32, 1.16], true),
  ] },
  { shortIn: 24, rows: [
    lined(24, [0.05, 0.14, 0.38, 1.05, 2.87, 2.73, 2.26]),
    lined(36, [0.04, 0.12, 0.32, 0.87, 2.39, 2.24, 2.02]),
    lined(48, [0.04, 0.1, 0.29, 0.78, 1.9, 1.75, 1.66], true),
    lined(72, [0.03, 0.09, 0.25, 0.7, 1.06, 1.07, 1.08], true),
  ] },
  { shortIn: 30, rows: [
    lined(30, [0.04, 0.12, 0.33, 0.91, 2.49, 2.32, 2.14]),
    lined(45, [0.04, 0.1, 0.28, 0.76, 1.88, 1.9, 1.91], true),
    lined(60, [0.03, 0.09, 0.25, 0.68, 1.35, 1.48, 1.57], true),
    lined(90, [0.03, 0.08, 0.22, 0.6, 0.76, 0.91, 1.02], true),
  ] },
  { shortIn: 36, rows: [
    lined(36, [0.04, 0.11, 0.29, 0.81, 2.01, 2.03 /* 1995 */, 2.04], true),
    lined(54, [0.03, 0.09, 0.25, 0.67, 1.42, 1.66, 1.83], true),
    lined(72, [0.03, 0.08, 0.22, 0.6, 1.02, 1.3, 1.5], true),
    lined(108, [0.03, 0.07, 0.2, 0.54, 0.57, 0.8, 0.98], true),
  ] },
  { shortIn: 42, rows: [
    lined(42, [0.04, 0.1, 0.27, 0.73, 1.59, 1.81, 1.97], true),
    lined(64, [0.03, 0.08, 0.22, 0.6, 1.11, 1.47, 1.75], true),
    lined(84, [0.03, 0.07, 0.2, 0.55, 0.84, 1.16, 1.45], true),
    lined(126, [0.02, 0.06, 0.18, 0.49, 0.45, 0.71, 0.94], true),
  ] },
  { shortIn: 48, rows: [
    lined(48, [0.03, 0.09, 0.24, 0.67, 1.3, 1.65, 1.9], true),
    lined(72, [0.03, 0.07, 0.2, 0.56 /* 1995 */, 0.92, 1.35, 1.7], true),
    lined(96, [0.02, 0.07, 0.18, 0.5, 0.66, 1.05, 1.4], true),
    lined(144, [0.02, 0.06, 0.16, 0.45, 0.37, 0.65, 0.91], true),
  ] },
];

/** Table C-37, unlined: rectangular with turning vanes, or circular; every size. dB, 63 to 8000 Hz. */
export const UNLINED_ELBOW_DB = [1, 2, 3, 3, 3, 3, 3, 3] as const;

/** Table C-37, 1 in. liner in the elbow and in the duct on both sides of it, by the clear dimension in the plane of the turn, in. */
export const LINED_ELBOW: readonly { readonly minIn: number; readonly maxIn: number; readonly db: readonly number[] }[] = [
  { minIn: 5, maxIn: 10, db: [0, 0, 1, 2, 3, 4, 6, 8] },
  { minIn: 11, maxIn: 20, db: [0, 1, 2, 3, 4, 6, 8, 10] },
  { minIn: 21, maxIn: 40, db: [1, 2, 3, 4, 5, 6, 8, 10] },
  { minIn: 41, maxIn: 80, db: [2, 3, 4, 5, 6, 8, 10, 12] },
];

export type EndMounting = "acoustic_ceiling" | "hard_surface";

/** Table C-36: duct diameter (or mean width), in, then dB at 63, 125, 250, 500 and 1000 Hz. Nothing above. */
export const END_REFLECTION: Readonly<Record<EndMounting, readonly (readonly [number, readonly number[]])[]>> = {
  /** Part A: in an acoustic tile ceiling, or free. */
  acoustic_ceiling: [
    [6, [20, 14, 9, 5, 2]], [8, [18, 12, 7, 3, 1]], [10, [16, 10, 6, 2, 1]], [12, [14, 9, 5, 2, 1]],
    [16, [12, 7, 3, 1, 0]], [20, [10, 6, 2, 1, 0]], [24, [9, 5, 2, 1, 0]], [28, [8, 4, 1, 0, 0]],
    [32, [7, 3, 1, 0, 0]], [36, [6, 3, 1, 0, 0]], [48, [5, 2, 1, 0, 0]], [72, [3, 1, 0, 0, 0]],
  ],
  /** Part B: flush in a hard ceiling, wall or floor. 10 in. at 250 Hz is 3 in both the 1995 and 2022 printings. */
  hard_surface: [
    [6, [18, 13, 8, 4, 1]], [8, [16, 10, 6, 2, 1]], [10, [14, 9, 3, 2, 1]], [12, [13, 8, 4, 1, 0]],
    [16, [10, 6, 2, 1, 0]], [20, [9, 5, 2, 1, 0]], [24, [8, 4, 1, 0, 0]], [28, [7, 3, 1, 0, 0]],
    [32, [6, 2, 1, 0, 0]], [36, [5, 2, 1, 0, 0]], [48, [4, 1, 0, 0, 0]], [72, [2, 1, 0, 0, 0]],
  ],
};
/** C-10.2.6: no end reflection when the duct into the outlet is shorter than 3 to 5 diameters; the low end is the test here. */
export const END_REFLECTION_MIN_DIAMETERS = 3;

/** Table C-2: distances from the source, ft. */
export const REL_SPL_DISTANCES_FT = [3, 5, 10, 15, 20, 30, 40, 60, 80] as const;
/** Table C-2: room constant (ft2 of absorption), then sound pressure less sound power, dB, at each distance. */
export const REL_SPL: readonly (readonly [number, readonly number[]])[] = [
  [100, [-3, -4, -4, -4, -4, -4, -4, -4, -4]],
  [200, [-5, -6, -7, -7, -7, -7, -7, -7, -7]],
  [320, [-6, -7, -8, -8, -9, -9, -9, -9, -9]],
  [500, [-7, -9, -10, -11, -11, -11, -11, -11, -11]],
  [700, [-8, -10, -12, -12, -12, -13, -13, -13, -13]],
  [1000, [-8, -11, -13, -13, -14, -14, -15, -15, -15]],
  [2000, [-9, -12, -15, -16, -17, -17, -17, -18, -18]],
  [3200, [-10, -13, -16, -17, -18, -19, -19, -20, -20]],
  [5000, [-10, -14, -17, -18, -20, -21, -21, -22, -23]],
  // Printed as -16 at 10 ft, out of trend; Table C-1 of the same manual gives this row -18.
  [7000, [-10, -14, -18, -19, -21, -22, -23, -24, -25]],
  [10000, [-10, -14, -19, -21, -22, -23, -24, -25, -26]],
  [20000, [-10, -15, -20, -22, -24, -26, -27, -30, -30]],
];

/** NC curves: the rating, then its level at 63 to 8000 Hz, dB. */
export const NC_CURVES: readonly (readonly [number, readonly number[]])[] = [
  [15, [47, 36, 29, 22, 17, 14, 12, 11]],
  [20, [51, 40, 33, 26, 22, 19, 17, 16]],
  [25, [54, 44, 37, 31, 27, 24, 22, 21]],
  [30, [57, 48, 41, 35, 31, 29, 28, 27]],
  [35, [60, 52, 45, 40, 36, 34, 33, 32]],
  [40, [64, 56, 50, 45, 41, 39, 38, 37]],
  [45, [67, 60, 54, 49, 46, 44, 43, 42]],
  [50, [71, 64, 58, 54, 51, 49, 48, 47]],
  [55, [74, 67, 62, 58, 56, 54, 53, 52]],
  [60, [77, 71, 67, 63, 61, 59, 58, 57]],
  [65, [80, 75, 71, 68, 66, 64, 63, 62]],
];
