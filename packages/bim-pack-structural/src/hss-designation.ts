// SPDX-License-Identifier: Apache-2.0
/**
 * An HSS designation read for its outside size and nominal wall, in inches:
 * "HSS8X8X1/2" or "HSS10X6X.375" (rectangular), "HSS6.625X0.280" (round, which
 * the pad calc and a column's section refuse). Null for anything else. Ht, B and OD are the tube's
 * actual outside size.
 */
export function parseHssDesignation(name: string): { readonly shape: "HSS_RECT" | "HSS_ROUND"; readonly d: number; readonly bf: number; readonly tNominal: number; readonly designation: string } | null {
  const key = name.trim().toUpperCase().replace(/(\d)\s+(\d+\s*\/\s*\d+)/g, "$1-$2").replace(/[×\s]/g, (c) => (c === "×" ? "X" : ""));
  const num = (v: string): number => {
    const m = /^(\d+)-(\d+)\/(\d+)$/.exec(v);
    if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
    const f = /^(\d+)\/(\d+)$/.exec(v);
    return f ? Number(f[1]) / Number(f[2]) : Number(v);
  };
  const part = "(\\d+(?:-\\d+\\/\\d+)?(?:\\.\\d+)?|\\d*\\.\\d+|\\d+\\/\\d+)";
  const rect = new RegExp(`^HSS${part}X${part}X${part}$`).exec(key);
  if (rect) {
    const [d, bf, t] = [num(rect[1] ?? ""), num(rect[2] ?? ""), num(rect[3] ?? "")];
    return [d, bf, t].every(Number.isFinite) && d > 0 && bf > 0 && t > 0 && t < Math.min(d, bf) / 2 ? { shape: "HSS_RECT", d, bf, tNominal: t, designation: key } : null;
  }
  const round = new RegExp(`^HSS${part}X${part}$`).exec(key);
  if (round) {
    const [od, t] = [num(round[1] ?? ""), num(round[2] ?? "")];
    return Number.isFinite(od) && Number.isFinite(t) && od > 0 && t > 0 && t < od / 2 ? { shape: "HSS_ROUND", d: od, bf: od, tNominal: t, designation: key } : null;
  }
  return null;
}

/** Nominal sharp-corner tube geometry. The design wall reduction applies
 * only to the calculation. No radii or manufacturer weight are inferred. */
export function rectangularTube(name: string | null) {
  if (!name || !/^\s*hss/i.test(name)) return null;
  const section = parseHssDesignation(name);
  if (section?.shape !== "HSS_RECT") return null;
  const widthMm = section.bf * 25.4;
  const depthMm = section.d * 25.4;
  const wallMm = section.tNominal * 25.4;
  const hx = widthMm / 2;
  const hy = depthMm / 2;
  const ix = hx - wallMm;
  const iy = hy - wallMm;
  const rect = (x: number, y: number) => [{ x: -x, y: -y }, { x, y: -y }, { x, y }, { x: -x, y }];
  return {
    widthMm, depthMm, wallMm,
    areaMm2: widthMm * depthMm - 4 * ix * iy,
    outline: rect(hx, hy),
    holes: [rect(ix, iy).reverse()],
  };
}
