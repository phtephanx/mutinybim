/**
 * IFC states transparency while the model stores opacity. Keep both conversions on
 * the same six-decimal grid. Zero opacity is reserved for an explicitly invisible
 * material, which the model reports and replaces with an opaque one. Rounding a
 * positive opacity to zero would therefore turn a clear surface into a solid one.
 */
const SCALE = 1_000_000;

function opacitySteps(opacity: number): number {
  return opacity === 0 ? 0 : Math.max(1, Math.round(opacity * SCALE));
}

export function opacityFromTransparency(transparency: number): number {
  return opacitySteps(1 - transparency) / SCALE;
}

export function transparencyFromOpacity(opacity: number): number {
  return (SCALE - opacitySteps(opacity)) / SCALE;
}
