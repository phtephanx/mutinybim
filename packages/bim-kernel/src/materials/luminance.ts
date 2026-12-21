// SPDX-License-Identifier: Apache-2.0

/** Convert a normalized sRGB component to linear light. */
export function linearLight(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Linear relative luminance of a packed 24-bit sRGB colour, before material reflectance limits. */
export function relativeLuminance(rgb: number): number {
  const r = linearLight(((rgb >> 16) & 0xff) / 255);
  const g = linearLight(((rgb >> 8) & 0xff) / 255);
  const b = linearLight((rgb & 0xff) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Parse a #rrggbb string to a 24-bit integer color (0xRRGGBB). */
export function parseHexColor(hex: string): number | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  return parseInt(hex.slice(1), 16);
}
