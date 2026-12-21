/**
 * What a fraction prints as where the font has no glyph for it. Sizes print
 * with fraction characters (`15⅞"`); the sheet fonts carry ¼ ½ ¾ and not the
 * eighths or thirds, so a missing one prints as plain digits (`15-7/8"`)
 * instead of `?`. One table for every writer: the note font the diagrams and
 * notes print in, and the PDF's standard fonts the tags print in.
 */
export const FRACTION_FALLBACK: Readonly<Record<string, string>> = {
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
  "⅓": "1/3",
  "⅔": "2/3",
  "⅕": "1/5",
  "⅖": "2/5",
  "⅗": "3/5",
  "⅘": "4/5",
  "⅙": "1/6",
  "⅚": "5/6",
  "⅐": "1/7",
  "⅑": "1/9",
  "⅒": "1/10",
  "↉": "0/3",
  "¼": "1/4",
  "½": "1/2",
  "¾": "3/4",
};

/**
 * The plain text a fraction character prints as, or undefined when `ch` is not
 * one. After a digit it takes a hyphen, so `15⅞` reads `15-7/8`, never `157/8`.
 */
export function fractionFallback(ch: string, previous: string): string | undefined {
  const fraction = FRACTION_FALLBACK[ch];
  return fraction === undefined ? undefined : (/\d/.test(previous) ? "-" : "") + fraction;
}
