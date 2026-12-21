// SPDX-License-Identifier: Apache-2.0
import {
  BUILTIN_LIBRARY_VERSION,
  partTypeDefinitionSchema,
  type BuiltinPartTypeRow,
  type Dim,
  type ParamDef,
  type PartPrimitive,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { CIVIL_MATERIAL } from "./materials";

/**
 * The landscape and amenity library: built-in, parametric site parts the Civil
 * add-on offers on `PART_TYPE_POINT` (`kernel.part_type` v1). A model pins a
 * type under its id when one is first placed (`equipment.place`, the kit's
 * `civil.plant` / `civil.amenity` / `civil.siteLight` / `civil.scaleFigure`).
 *
 * Every part stands on the floor or site grade (`hosting: "floor"`) except the
 * pool light, which mounts flush on a pool wall (`"wall_face"`, +Y into the
 * water). Dimensions are millimetres at true size; the plan symbol is drawn at
 * that size. Sizes are typical installed nursery and catalogue sizes, not
 * growth predictions or a product selection; the lights are visual dusk
 * accents (emissive materials), not photometric luminaires.
 *
 * A stored id is never renamed: a changed type gets a new `@n`.
 */
export const LANDSCAPE_PART_TYPE_ID = {
  royalPalm: "builtin:civil-royal-palm@1",
  sabalPalm: "builtin:civil-sabal-palm@1",
  foxtailPalm: "builtin:civil-foxtail-palm@1",
  datePalm: "builtin:civil-date-palm@1",
  clippedHedge: "builtin:civil-clipped-hedge@1",
  ornamentalGrass: "builtin:civil-ornamental-grass@1",
  tropicalShrub: "builtin:civil-tropical-shrub@1",
  chaiseLounge: "builtin:civil-chaise-lounge@1",
  marketUmbrella: "builtin:civil-market-umbrella@1",
  cabana: "builtin:civil-cabana@1",
  firePit: "builtin:civil-fire-pit@1",
  standingFigure: "builtin:civil-scale-figure-standing@1",
  seatedFigure: "builtin:civil-scale-figure-seated@1",
  uplight2700k: "builtin:civil-uplight-2700k@1",
  uplight3000k: "builtin:civil-uplight-3000k@1",
  stringLights: "builtin:civil-string-lights@1",
  poolLight: "builtin:civil-pool-light@1",
} as const;

export type LandscapePartTypeKey = keyof typeof LANDSCAPE_PART_TYPE_ID;

const IN = 25.4;
const FT = 304.8;
const M = CIVIL_MATERIAL;
const DEG = Math.PI / 180;
const round = (v: number) => Math.round(v * 1e8) / 1e8;

// ---------------------------------------------------------------- dimensions

/** An affine expression in the part's parameters: Σ k[p]·p + c, written out as the simplest `Dim`. */
interface Affine {
  readonly k: Readonly<Record<string, number>>;
  readonly c: number;
}
const A = (k: Record<string, number> = {}, c = 0): Affine => ({ k, c });
const plus = (a: Affine, b: Affine | number): Affine => {
  if (typeof b === "number") return { k: a.k, c: a.c + b };
  const k: Record<string, number> = { ...a.k };
  for (const [p, v] of Object.entries(b.k)) k[p] = (k[p] ?? 0) + v;
  return { k, c: a.c + b.c };
};
const times = (a: Affine, s: number): Affine => ({ k: Object.fromEntries(Object.entries(a.k).map(([p, v]) => [p, v * s])), c: a.c * s });
const term = (coef: number, name: string) => `${coef < 0 ? "- " : "+ "}${Math.abs(round(coef))} * ${name}`;

function dim(a: Affine | number): Dim {
  if (typeof a === "number") return round(a);
  const used = Object.entries(a.k).filter(([, v]) => Math.abs(v) > 1e-9);
  if (used.length === 0) return round(a.c);
  if (used.length === 1) {
    const [param, scale] = used[0]!;
    return { param, scale: round(scale), add: round(a.c) };
  }
  const text = [...used.map(([p, v]) => term(v, p)), `${a.c < 0 ? "- " : "+ "}${Math.abs(round(a.c))}`].join(" ").replace(/^\+ /, "");
  return { formula: text.startsWith("- ") ? `-${text.slice(2)}` : text };
}
const p = (name: string, scale = 1, add = 0): Affine => A({ [name]: scale }, add);

function length(name: string, label: string, def: number, min: number, max: number): ParamDef {
  return { name, label, kind: "length", unit: "mm", min, max, default: def };
}
function text(name: string, label: string): ParamDef {
  return { name, label, kind: "text" };
}

// ---------------------------------------------------------------- primitives

type Prim = PartPrimitive;
const cyl = (material: string, x: Affine | number, y: Affine | number, zCenter: Affine | number, radius: Affine | number, height: Affine | number, axis: "x" | "y" | "z" = "z"): Prim =>
  ({ kind: "cylinder", center: [dim(x), dim(y), dim(zCenter)], radius: dim(radius), height: dim(height), axis, material });
const box = (material: string, x: Affine | number, y: Affine | number, zCenter: Affine | number, sx: Affine | number, sy: Affine | number, sz: Affine | number): Prim =>
  ({ kind: "box", center: [dim(x), dim(y), dim(zCenter)], size: [dim(sx), dim(sy), dim(sz)], material });

type Point = readonly [Affine, Affine, Affine];
const O: Point = [A(), A(), A()];
const up = (z: Affine): Point => [A(), A(), z];

/**
 * A flat blade (a frond, a leaf, a grass blade or a reclined back) pushed from
 * `from` for `len` toward `azimuthDeg` round from +X and `elevationDeg` above
 * level, `width` across and `2·half` thick. An `oriented_extrusion` draws in
 * the frame (across, up, along) of its axis (`orientedExtrusionFrame`), so its
 * profile and start are `from` written in that frame.
 */
function blade(material: string, from: Point, len: Affine, azimuthDeg: number, elevationDeg: number, width: Affine | number, half: number): Prim {
  const a = azimuthDeg * DEG;
  const e = elevationDeg * DEG;
  const along = [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)] as const;
  const across = [-Math.sin(a), Math.cos(a), 0] as const;
  const upward = [-Math.sin(e) * Math.cos(a), -Math.sin(e) * Math.sin(a), Math.cos(e)] as const;
  const dot = (v: readonly [number, number, number]) => plus(plus(times(from[0], v[0]), times(from[1], v[1])), times(from[2], v[2]));
  const px = dot(across);
  const py = dot(upward);
  const hw = times(typeof width === "number" ? A({}, width) : width, 0.5);
  const left = plus(px, times(hw, -1));
  const right = plus(px, hw);
  return {
    kind: "oriented_extrusion",
    profile: [
      [dim(left), dim(plus(py, -half))],
      [dim(right), dim(plus(py, -half))],
      [dim(right), dim(plus(py, half))],
      [dim(left), dim(plus(py, half))],
    ],
    z: dim(dot(along)),
    height: dim(len),
    axis: [round(along[0]), round(along[1]), round(along[2])],
    material,
  };
}

/** Where a blade from `from` ends after `len` toward that azimuth and elevation. */
function ahead(from: Point, len: Affine, azimuthDeg: number, elevationDeg: number): Point {
  const a = azimuthDeg * DEG;
  const e = elevationDeg * DEG;
  return [plus(from[0], times(len, Math.cos(e) * Math.cos(a))), plus(from[1], times(len, Math.cos(e) * Math.sin(a))), plus(from[2], times(len, Math.sin(e)))];
}

/**
 * An arching frond or leaf in two straight pieces from `(0, 0, base)`: the
 * stalk rises at `e1` for `f` of its length, the blade bends to `e2` for the
 * rest from where the stalk ends.
 */
function frond(material: string, base: Affine, len: Affine, azimuthDeg: number, e1: number, e2: number, f: number, w1: Affine | number, w2: Affine | number, half: number): Prim[] {
  const stalk = times(len, f);
  return [
    blade(material, up(base), stalk, azimuthDeg, e1, w1, half),
    blade(material, ahead(up(base), stalk, azimuthDeg, e1), times(len, 1 - f), azimuthDeg, e2, w2, half),
  ];
}

/** How far out a two-piece frond reaches in plan, per unit of its length. */
const reach = (e1: number, e2: number, f: number) => f * Math.cos(e1 * DEG) + (1 - f) * Math.cos(e2 * DEG);

/** A star of `n` points between `outer` and `inner` (fractions of `len`): a palm or grass crown in plan. */
function star(len: Affine, n: number, outer: number, inner: number, turnDeg = 0): [Dim, Dim][] {
  const pts: [Dim, Dim][] = [];
  for (let i = 0; i < 2 * n; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (turnDeg + (i * 180) / n) * DEG;
    pts.push([dim(times(len, r * Math.cos(a))), dim(times(len, r * Math.sin(a)))]);
  }
  return pts;
}

/** A ring of `n` points of radius `r` (an affine length) about the origin. */
function ring(r: Affine, n: number, from = 0, sweep = 360): [Dim, Dim][] {
  const closed = sweep >= 360;
  return Array.from({ length: n }, (_, i) => {
    const a = (from + (sweep * i) / (closed ? n : n - 1)) * DEG;
    return [dim(times(r, Math.cos(a))), dim(times(r, Math.sin(a)))] as [Dim, Dim];
  });
}

function definition(def: Omit<PartTypeDefinition, "source" | "connectors" | "tagFields" | "hosting"> & Partial<Pick<PartTypeDefinition, "hosting" | "tagFields">>): PartTypeDefinition {
  return partTypeDefinitionSchema.parse({
    hosting: "floor",
    connectors: [],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: BUILTIN_LIBRARY_VERSION },
    ...def,
  });
}

const PLANT_FIELDS: ParamDef[] = [
  text("botanical_name", "Botanical name"),
  text("common_name", "Common name"),
  text("plant_category", "Plant category"),
  text("design_basis", "Design basis"),
];
const PLANT_BASIS = "Typical installed nursery size; species reference only. Mature size varies by site and climate.";

// ---------------------------------------------------------------- palms

interface PalmSpec {
  readonly key: "royalPalm" | "sabalPalm" | "foxtailPalm" | "datePalm";
  readonly typeName: string;
  readonly botanical: string;
  readonly common: string;
  readonly description: string;
  readonly trunkDiameter: number;
  readonly trunk: { readonly def: number; readonly min: number; readonly max: number };
  readonly frond: { readonly def: number; readonly min: number; readonly max: number };
  readonly trunkMaterial: string;
  readonly frondMaterial: string;
  /** A smooth green crownshaft above the trunk (royal, foxtail), its height and diameter. */
  readonly crownshaft?: { readonly height: number; readonly diameter: number };
  /** A swelling part-way up the trunk (royal palm). */
  readonly swelling?: boolean;
  /** Tiers of fronds: count, stalk and blade elevation, stalk fraction, widths, half-thickness. */
  readonly tiers: readonly { readonly count: number; readonly e1: number; readonly e2: number; readonly f: number; readonly w1: number; readonly w2: number; readonly half: number; readonly turn: number }[];
}

function palm(s: PalmSpec): BuiltinPartTypeRow {
  const T = p("trunk_height");
  const L = p("frond_length");
  const geometry: Prim[] = [];
  // Root flare, the clear trunk, and (royal) its mid-height swelling.
  geometry.push(cyl(s.trunkMaterial, 0, 0, 250, p("trunk_diameter", 0.62), 500));
  geometry.push(cyl(s.trunkMaterial, 0, 0, times(T, 0.5), p("trunk_diameter", 0.5), T));
  if (s.swelling) geometry.push(cyl(s.trunkMaterial, 0, 0, times(T, 0.55), p("trunk_diameter", 0.56), times(T, 0.3)));
  const shaft = s.crownshaft?.height ?? 0;
  if (s.crownshaft) {
    geometry.push(cyl(M.palmCrownshaft, 0, 0, plus(T, shaft / 2), s.crownshaft.diameter / 2, shaft));
  } else {
    // Persistent leaf bases (boots) under the crown.
    geometry.push(cyl(s.trunkMaterial, 0, 0, plus(T, -250), p("trunk_diameter", 0.68), 500));
  }
  const crown = plus(T, shaft - 80);
  for (const t of s.tiers) {
    for (let i = 0; i < t.count; i++) {
      geometry.push(...frond(s.frondMaterial, crown, L, t.turn + (360 * i) / t.count, t.e1, t.e2, t.f, t.w1, t.w2, t.half));
    }
  }
  const widest = Math.max(...s.tiers.map((t) => reach(t.e1, t.e2, t.f)));
  const n = Math.max(...s.tiers.map((t) => t.count));
  const definitionRow = definition({
    familyName: "Site Planting, Palms",
    typeName: s.typeName,
    category: "generic",
    description: s.description,
    typeParams: [length("trunk_diameter", "Trunk diameter", s.trunkDiameter, 100, 1200), ...PLANT_FIELDS],
    typeValues: { trunk_diameter: s.trunkDiameter, botanical_name: s.botanical, common_name: s.common, plant_category: "palm", design_basis: PLANT_BASIS },
    instanceParams: [
      length("trunk_height", "Clear trunk height", s.trunk.def, s.trunk.min, s.trunk.max),
      length("frond_length", "Frond length", s.frond.def, s.frond.min, s.frond.max),
    ],
    geometry,
    symbol: [
      { kind: "polyline", points: star(L, n, widest, widest * 0.42, s.tiers[0]!.turn), closed: true },
      { kind: "circle", center: [0, 0], radius: dim(p("trunk_diameter", 0.5)) },
      { kind: "line", from: [dim(times(L, -widest * 0.25)), 0], to: [dim(times(L, widest * 0.25)), 0], pen: "thin" },
      { kind: "line", from: [0, dim(times(L, -widest * 0.25))], to: [0, dim(times(L, widest * 0.25))], pen: "thin" },
    ],
  });
  return { entry: { id: LANDSCAPE_PART_TYPE_ID[s.key], definition: definitionRow } };
}

const PALMS: readonly BuiltinPartTypeRow[] = [
  palm({
    key: "royalPalm", typeName: "Royal palm", botanical: "Roystonea regia", common: "Royal Palm",
    description: "Smooth grey columnar trunk with a mid-height swelling, a glossy green crownshaft and long arching pinnate fronds.",
    trunkDiameter: 500, trunk: { def: 20 * FT, min: 1500, max: 24000 }, frond: { def: 12 * FT, min: 1500, max: 4600 },
    trunkMaterial: M.palmTrunkSmooth, frondMaterial: M.foliagePalm, crownshaft: { height: 1800, diameter: 400 }, swelling: true,
    tiers: [
      { count: 6, e1: 50, e2: 15, f: 0.4, w1: 220, w2: 900, half: 20, turn: 0 },
      { count: 6, e1: 20, e2: -30, f: 0.45, w1: 220, w2: 900, half: 20, turn: 30 },
    ],
  }),
  palm({
    key: "sabalPalm", typeName: "Sabal (cabbage) palm", botanical: "Sabal palmetto", common: "Cabbage Palm",
    description: "Slender fibrous trunk with persistent boots under a dense rounded head of costapalmate fan fronds.",
    trunkDiameter: 350, trunk: { def: 15 * FT, min: 1200, max: 15000 }, frond: { def: 8 * FT, min: 1200, max: 3600 },
    trunkMaterial: M.palmTrunkFibrous, frondMaterial: M.foliagePalm,
    tiers: [
      { count: 7, e1: 55, e2: 25, f: 0.5, w1: 70, w2: 1100, half: 25, turn: 0 },
      { count: 7, e1: 25, e2: -20, f: 0.5, w1: 70, w2: 1100, half: 25, turn: 26 },
    ],
  }),
  palm({
    key: "foxtailPalm", typeName: "Foxtail palm", botanical: "Wodyetia bifurcata", common: "Foxtail Palm",
    description: "Smooth grey trunk under a pale green crownshaft and plumed, bottlebrush fronds.",
    trunkDiameter: 280, trunk: { def: 12 * FT, min: 1200, max: 10000 }, frond: { def: 9 * FT, min: 1200, max: 3200 },
    trunkMaterial: M.palmTrunkSmooth, frondMaterial: M.foliagePalm, crownshaft: { height: 1200, diameter: 260 },
    tiers: [
      { count: 5, e1: 55, e2: 20, f: 0.35, w1: 200, w2: 700, half: 70, turn: 0 },
      { count: 5, e1: 25, e2: -25, f: 0.4, w1: 200, w2: 700, half: 70, turn: 36 },
    ],
  }),
  palm({
    key: "datePalm", typeName: "Medjool date palm", botanical: "Phoenix dactylifera 'Medjool'", common: "Medjool Date Palm",
    description: "Massive trunk of cut leaf bases under a dense crown of stiff, upright-arching blue-grey pinnate fronds.",
    trunkDiameter: 600, trunk: { def: 15 * FT, min: 1500, max: 18000 }, frond: { def: 15 * FT, min: 2000, max: 6000 },
    trunkMaterial: M.palmTrunkFibrous, frondMaterial: M.foliageDatePalm,
    tiers: [
      { count: 8, e1: 65, e2: 40, f: 0.4, w1: 200, w2: 650, half: 25, turn: 0 },
      { count: 8, e1: 30, e2: 0, f: 0.4, w1: 200, w2: 650, half: 25, turn: 22.5 },
      { count: 6, e1: 10, e2: -25, f: 0.4, w1: 200, w2: 600, half: 25, turn: 10 },
    ],
  }),
];

// ---------------------------------------------------------------- shrubs

const SHRUB_PARAMS = (def: number, min: number, max: number): ParamDef[] => [length("plant_height", "Plant height", def, min, max)];

const HEDGE: BuiltinPartTypeRow = (() => {
  const L = p("length");
  const W = p("width");
  const H = p("plant_height");
  const def = definition({
    familyName: "Site Planting, Shrubs",
    typeName: "Clipped hedge",
    category: "generic",
    description: "A formally sheared hedge run, slightly battered so its base stays full. Length, width and height are the clipped size.",
    typeParams: PLANT_FIELDS,
    typeValues: { botanical_name: "Podocarpus macrophyllus", common_name: "Clipped Podocarpus Hedge", plant_category: "shrub", design_basis: PLANT_BASIS },
    instanceParams: [
      length("length", "Hedge length", 6 * FT, 300, 30000),
      length("width", "Hedge width", 2 * FT, 200, 2000),
      ...SHRUB_PARAMS(3.5 * FT, 300, 3000),
    ],
    geometry: [
      box(M.foliageShrub, 0, 0, times(H, 0.45), L, W, times(H, 0.9)),
      box(M.foliageShrub, 0, 0, times(H, 0.95), plus(L, -80), plus(W, -80), times(H, 0.1)),
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [dim(L), dim(W)] },
      { kind: "rect", center: [0, 0], size: [dim(plus(L, -80)), dim(plus(W, -80))], pen: "thin", detailLevels: ["medium", "fine"] },
      { kind: "line", from: [dim(times(L, -0.5)), 0], to: [dim(times(L, 0.5)), 0], pen: "thin" },
    ],
  });
  return { entry: { id: LANDSCAPE_PART_TYPE_ID.clippedHedge, definition: def } };
})();

const GRASS: BuiltinPartTypeRow = (() => {
  const H = p("plant_height");
  const geometry: Prim[] = [cyl(M.foliageGrass, 0, 0, times(H, 0.12), times(H, 0.16), times(H, 0.24))];
  // Fountain-shaped clump: steep inner blades, arching outer ones, plumes above.
  for (let i = 0; i < 9; i++) geometry.push(blade(M.foliageGrass, O, times(H, 1.02), i * 40, 72, 55, 12));
  for (let i = 0; i < 9; i++) geometry.push(blade(M.foliageGrass, O, times(H, 0.85), 20 + i * 40, 48, 55, 12));
  for (let i = 0; i < 5; i++) geometry.push(blade(M.foliageGrass, O, times(H, 1.12), 10 + i * 72, 80, 70, 25));
  return {
    entry: {
      id: LANDSCAPE_PART_TYPE_ID.ornamentalGrass,
      definition: definition({
        familyName: "Site Planting, Shrubs",
        typeName: "Clumping ornamental grass",
        category: "generic",
        description: "A fountain-shaped clump of arching blades with plumes; its spread is about its height.",
        typeParams: PLANT_FIELDS,
        typeValues: { botanical_name: "Muhlenbergia capillaris", common_name: "Pink Muhly Grass", plant_category: "shrub", design_basis: PLANT_BASIS },
        instanceParams: SHRUB_PARAMS(3 * FT, 300, 2500),
        geometry,
        symbol: [
          { kind: "polyline", points: star(H, 9, 0.6, 0.3), closed: true },
          { kind: "circle", center: [0, 0], radius: dim(times(H, 0.16)), pen: "thin" },
        ],
      }),
    },
  };
})();

const TROPICAL: BuiltinPartTypeRow = (() => {
  const H = p("plant_height");
  const stem = times(H, 0.22);
  const geometry: Prim[] = [cyl(M.foliageTropical, 0, 0, times(H, 0.11), times(H, 0.14), stem)];
  // Large paddle leaves on long stalks, scaled with the plant.
  // Upper leaves reach the plant's height, lower ones spread it to about its height across.
  const tiers = [
    { n: 5, e1: 75, e2: 50, k: 0.92, turn: 0 },
    { n: 5, e1: 60, e2: 25, k: 0.7, turn: 36 },
  ];
  for (const t of tiers) for (let i = 0; i < t.n; i++) {
    geometry.push(...frond(M.foliageTropical, stem, times(H, t.k), t.turn + i * 72, t.e1, t.e2, 0.4, times(H, 0.04), times(H, 0.28), 12));
  }
  return {
    entry: {
      id: LANDSCAPE_PART_TYPE_ID.tropicalShrub,
      definition: definition({
        familyName: "Site Planting, Shrubs",
        typeName: "Tropical broadleaf shrub",
        category: "generic",
        description: "A clumping tropical with large paddle leaves on long stalks, about as wide as it is tall.",
        typeParams: PLANT_FIELDS,
        typeValues: { botanical_name: "Strelitzia reginae", common_name: "Bird of Paradise", plant_category: "shrub", design_basis: PLANT_BASIS },
        instanceParams: SHRUB_PARAMS(5 * FT, 400, 4000),
        geometry,
        symbol: [
          { kind: "polyline", points: star(H, 10, 0.55, 0.32, 0), closed: true },
          { kind: "circle", center: [0, 0], radius: dim(times(H, 0.14)), pen: "thin" },
        ],
      }),
    },
  };
})();

// ---------------------------------------------------------------- amenities

/** Chaise lounge, 78 × 28 in., seat 13 in. up, back raised 50°. Head at +X. */
const CHAISE: BuiltinPartTypeRow = (() => {
  const L = 1980;
  const W = 710;
  const seatTop = 340;
  const backFrom = 0.18 * L; // the hinge, measured from the centre toward the head
  const backLen = (L / 2 - backFrom - 30) / Math.cos(50 * DEG);
  const geometry: Prim[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) geometry.push(cyl(M.darkBronzeMetal, sx * (L / 2 - 70), sy * (W / 2 - 40), 150, 18, 300));
  for (const sy of [-1, 1]) geometry.push(box(M.darkBronzeMetal, 0, sy * (W / 2 - 20), 315, L, 40, 40));
  // Seat sling from the foot to the hinge, then the reclined back.
  geometry.push(box(M.outdoorSling, (-L / 2 + 40 + backFrom) / 2, 0, seatTop - 10, backFrom + L / 2 - 40, W - 80, 20));
  geometry.push(blade(M.outdoorSling, [A({}, backFrom), A(), A({}, seatTop)], A({}, backLen), 0, 50, W - 80, 12));
  return {
    entry: {
      id: LANDSCAPE_PART_TYPE_ID.chaiseLounge,
      definition: definition({
        familyName: "Site Amenity, Pool Furniture",
        typeName: "Chaise lounge, sling",
        category: "generic",
        description: "Powder-coated aluminium chaise with a sand sling seat and a back raised to 50°. 78 × 28 in.; the head is at +X.",
        typeParams: [length("length", "Length", L, L, L), length("width", "Width", W, W, W), length("seat_height", "Seat height", seatTop, seatTop, seatTop)],
        typeValues: { length: L, width: W, seat_height: seatTop },
        instanceParams: [],
        geometry,
        symbol: [
          { kind: "rect", center: [0, 0], size: [L, W] },
          { kind: "line", from: [round(backFrom), -W / 2], to: [round(backFrom), W / 2] },
          { kind: "rect", center: [round(L / 2 - 150), 0], size: [200, round(W - 160)], pen: "thin" },
          { kind: "line", from: [-L / 2, 0], to: [round(backFrom), 0], pen: "thin", detailLevels: ["fine"] },
        ],
      }),
    },
  };
})();

/** Market umbrella on a weighted base: open (canopy spread) or closed (furled round the pole). */
const UMBRELLA: BuiltinPartTypeRow = (() => {
  const D = "canopy_diameter";
  const f = (formula: string): Dim => ({ formula });
  const geometry: Prim[] = [
    cyl(M.castStone, 0, 0, 40, 250, 80),
    cyl(M.darkBronzeMetal, 0, 0, 1250, 24, 2500),
    { kind: "cylinder", center: [0, 0, f("if(open, 2190, 1800)")], radius: f(`if(open, ${D} / 2, 95)`), height: f("if(open, 60, 1100)"), axis: "z", material: M.outdoorCanvas },
    { kind: "cylinder", center: [0, 0, f("if(open, 2270, 2390)")], radius: f(`if(open, ${D} / 3.2, 70)`), height: f("if(open, 110, 160)"), axis: "z", material: M.outdoorCanvas },
    { kind: "cylinder", center: [0, 0, f("if(open, 2360, 2500)")], radius: f(`if(open, ${D} / 9, 40)`), height: f("if(open, 90, 60)"), axis: "z", material: M.outdoorCanvas },
    cyl(M.darkBronzeMetal, 0, 0, 2540, 30, 80),
  ];
  const ribs = Array.from({ length: 8 }, (_, i) => {
    const a = (i * 45 + 22.5) * DEG;
    return { kind: "line" as const, from: [0, 0] as [Dim, Dim], to: [dim(p(D, 0.5 * Math.cos(a))), dim(p(D, 0.5 * Math.sin(a)))] as [Dim, Dim], pen: "thin" as const, when: { param: "open", truthy: true } };
  });
  return {
    entry: {
      id: LANDSCAPE_PART_TYPE_ID.marketUmbrella,
      definition: definition({
        familyName: "Site Amenity, Shade",
        typeName: "Market umbrella, 9 ft",
        category: "generic",
        description: "Centre-pole market umbrella on a weighted base. Open, the canopy spreads at about 7 ft clear; closed, it furls round the pole.",
        typeParams: [length(D, "Canopy diameter", 9 * FT, 1800, 4000)],
        typeValues: { [D]: 9 * FT },
        instanceParams: [{ name: "open", label: "Open", kind: "boolean", default: true }],
        geometry,
        symbol: [
          { kind: "circle", center: [0, 0], radius: dim(p(D, 0.5)), when: { param: "open", truthy: true } },
          ...ribs,
          { kind: "circle", center: [0, 0], radius: 140, when: { param: "open", truthy: false } },
          { kind: "circle", center: [0, 0], radius: 250, pen: "thin" },
          { kind: "circle", center: [0, 0], radius: 30, fill: "solid" },
        ],
      }),
    },
  };
})();

/** Freestanding cabana: four teak posts, a canvas roof with a valance, curtains tied back at the posts. */
const CABANA: BuiltinPartTypeRow = (() => {
  const W = p("width");
  const D = p("depth");
  const eave = 2440;
  const geometry: Prim[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    geometry.push(box(M.teakWood, plus(times(W, sx * 0.5), -sx * 60), plus(times(D, sy * 0.5), -sy * 60), eave / 2, 110, 110, eave));
    // A curtain gathered at each post.
    geometry.push(box(M.outdoorCanvas, plus(times(W, sx * 0.5), -sx * 60), plus(times(D, sy * 0.5), -sy * 150), 1150, 220, 70, 2200));
  }
  // Ring beams, the roof deck and a raised centre.
  for (const sy of [-1, 1]) geometry.push(box(M.teakWood, 0, plus(times(D, sy * 0.5), -sy * 60), eave + 60, W, 110, 120));
  for (const sx of [-1, 1]) geometry.push(box(M.teakWood, plus(times(W, sx * 0.5), -sx * 60), 0, eave + 60, 110, D, 120));
  geometry.push(box(M.outdoorCanvas, 0, 0, eave + 150, plus(W, 150), plus(D, 150), 60));
  geometry.push(box(M.outdoorCanvas, 0, 0, eave + 330, times(W, 0.6), times(D, 0.6), 300));
  for (const sy of [-1, 1]) geometry.push(box(M.outdoorCanvas, 0, plus(times(D, sy * 0.5), sy * 65), eave, plus(W, 150), 20, 260));
  for (const sx of [-1, 1]) geometry.push(box(M.outdoorCanvas, plus(times(W, sx * 0.5), sx * 65), 0, eave, 20, plus(D, 150), 260));
  const posts = [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ kind: "rect" as const, center: [dim(plus(times(W, sx * 0.5), -sx * 60)), dim(plus(times(D, sy * 0.5), -sy * 60))] as [Dim, Dim], size: [110, 110] as [Dim, Dim], fill: "solid" as const })));
  return {
    entry: {
      id: LANDSCAPE_PART_TYPE_ID.cabana,
      definition: definition({
        familyName: "Site Amenity, Shade",
        typeName: "Freestanding cabana",
        category: "generic",
        description: "Freestanding teak cabana with a canvas roof and valance at 8 ft and curtains tied back at the posts.",
        typeParams: [length("width", "Width", 10 * FT, 2000, 6000), length("depth", "Depth", 10 * FT, 2000, 6000)],
        typeValues: { width: 10 * FT, depth: 10 * FT },
        instanceParams: [],
        geometry,
        symbol: [
          { kind: "rect", center: [0, 0], size: [dim(plus(W, 150)), dim(plus(D, 150))], pen: "thin" },
          ...posts,
          { kind: "line", from: [dim(times(W, -0.3)), dim(times(D, -0.3))], to: [dim(times(W, 0.3)), dim(times(D, 0.3))], pen: "thin", detailLevels: ["medium", "fine"] },
          { kind: "line", from: [dim(times(W, -0.3)), dim(times(D, 0.3))], to: [dim(times(W, 0.3)), dim(times(D, -0.3))], pen: "thin", detailLevels: ["medium", "fine"] },
        ],
      }),
    },
  };
})();

/** Round fire pit with a curved teak bench round it, open toward −Y. */
const FIRE_PIT: BuiltinPartTypeRow = (() => {
  const Dp = p("pit_diameter");
  const R = p("seat_radius");
  const depth = 460;
  const seat = 450;
  const from = -90 + 35;
  const sweep = 290;
  const outer = ring(plus(R, depth / 2), 20, from, sweep);
  const inner = ring(plus(R, -depth / 2), 20, from, sweep).reverse();
  const bench = [...outer, ...inner];
  const geometry: Prim[] = [
    cyl(M.castStone, 0, 0, 200, times(Dp, 0.5), 400),
    cyl(M.castStone, 0, 0, 415, times(Dp, 0.5), 30),
    cyl(M.crushedStone, 0, 0, 430, times(Dp, 0.36), 20),
    cyl(M.fireGlow, 0, 0, 445, times(Dp, 0.3), 30),
    cyl(M.fireGlow, 0, 0, 560, times(Dp, 0.12), 200),
    cyl(M.fireGlow, 80, 40, 530, times(Dp, 0.07), 160),
    cyl(M.fireGlow, -60, -50, 520, times(Dp, 0.06), 140),
    { kind: "extrusion", profile: bench, z: 0, height: seat, material: M.teakWood },
  ];
  return {
    entry: {
      id: LANDSCAPE_PART_TYPE_ID.firePit,
      definition: definition({
        familyName: "Site Amenity, Fire",
        typeName: "Round fire pit with seating ring",
        category: "generic",
        description: "A 48 in. cast stone fire pit, 16 in. high, inside a curved bench 18 in. high and deep that leaves an opening toward −Y.",
        typeParams: [length("pit_diameter", "Fire pit diameter", 4 * FT, 600, 2400), length("seat_radius", "Bench centre radius", 7.5 * FT, 1200, 5000)],
        typeValues: { pit_diameter: 4 * FT, seat_radius: 7.5 * FT },
        instanceParams: [],
        geometry,
        symbol: [
          { kind: "circle", center: [0, 0], radius: dim(times(Dp, 0.5)) },
          { kind: "circle", center: [0, 0], radius: dim(times(Dp, 0.3)), pen: "thin" },
          { kind: "polyline", points: bench, closed: true },
        ],
      }),
    },
  };
})();

// ---------------------------------------------------------------- scale figures

/** A standing adult, 1750 mm (5 ft 9 in.) tall, facing −Y. */
const STANDING: BuiltinPartTypeRow = {
  entry: {
    id: LANDSCAPE_PART_TYPE_ID.standingFigure,
    definition: definition({
      familyName: "Scale Figure",
      typeName: "Adult standing, 1750 mm",
      category: "generic",
      description: "Simple adult massing at real size for scale in views and renders: 1750 mm tall, shoulders 460 mm wide, facing −Y.",
      typeParams: [], typeValues: {}, instanceParams: [],
      geometry: [
        cyl(M.scaleFigure, 0, -100, 410, 70, 820),
        cyl(M.scaleFigure, 0, 100, 410, 70, 820),
        box(M.scaleFigure, 0, 0, 1120, 240, 440, 600),
        cyl(M.scaleFigure, 0, -255, 1110, 45, 620),
        cyl(M.scaleFigure, 0, 255, 1110, 45, 620),
        cyl(M.scaleFigure, 0, 0, 1460, 55, 80),
        cyl(M.scaleFigure, 0, 0, 1635, 100, 230),
      ].map((g) => turnQuarter(g)),
      symbol: [
        { kind: "polyline", points: ellipse(230, 130, 16), closed: true },
        { kind: "circle", center: [0, 0], radius: 100 },
      ],
    }),
  },
};

/** A seated adult, 1350 mm to the top of the head, hips on an 18 in. (457 mm) seat, facing −Y. */
const SEATED: BuiltinPartTypeRow = {
  entry: {
    id: LANDSCAPE_PART_TYPE_ID.seatedFigure,
    definition: definition({
      familyName: "Scale Figure",
      typeName: "Adult seated, 18 in. seat",
      category: "generic",
      description: "Simple seated adult massing at real size: hips on an 18 in. (457 mm) seat, 1350 mm to the top of the head, knees toward −Y. Place it on a bench or chair.",
      typeParams: [], typeValues: {}, instanceParams: [],
      geometry: [
        cyl(M.scaleFigure, -100, -200, 535, 75, 420, "y"),
        cyl(M.scaleFigure, 100, -200, 535, 75, 420, "y"),
        cyl(M.scaleFigure, -100, -400, 225, 60, 450),
        cyl(M.scaleFigure, 100, -400, 225, 60, 450),
        box(M.scaleFigure, 0, 20, 830, 440, 240, 540),
        cyl(M.scaleFigure, -255, 0, 880, 45, 420),
        cyl(M.scaleFigure, 255, 0, 880, 45, 420),
        cyl(M.scaleFigure, 0, 20, 1130, 55, 70),
        cyl(M.scaleFigure, 0, 20, 1250, 100, 200),
      ],
      symbol: [
        { kind: "polyline", points: ellipse(230, 130, 16), closed: true },
        { kind: "circle", center: [0, 20], radius: 100 },
        { kind: "rect", center: [-100, -280], size: [140, 420], pen: "thin" },
        { kind: "rect", center: [100, -280], size: [140, 420], pen: "thin" },
      ],
    }),
  },
};

/** The standing figure is drawn shoulders along Y; turn each piece a quarter so it faces −Y like the seated one. */
function turnQuarter(g: Prim): Prim {
  if (g.kind === "box") return { ...g, center: [g.center[1], g.center[0], g.center[2]], size: [g.size[1], g.size[0], g.size[2]] };
  if (g.kind === "cylinder") return { ...g, center: [g.center[1], g.center[0], g.center[2]] };
  return g;
}

function ellipse(rx: number, ry: number, n: number): [Dim, Dim][] {
  return Array.from({ length: n }, (_, i) => [round(rx * Math.cos((2 * Math.PI * i) / n)), round(ry * Math.sin((2 * Math.PI * i) / n))] as [Dim, Dim]);
}

// ---------------------------------------------------------------- dusk lighting

function uplight(key: "uplight2700k" | "uplight3000k", cct: string, lens: string): BuiltinPartTypeRow {
  const rays = [0, 90, 180, 270].map((deg) => {
    const a = deg * DEG;
    return { kind: "line" as const, from: [round(110 * Math.cos(a)), round(110 * Math.sin(a))] as [Dim, Dim], to: [round(200 * Math.cos(a)), round(200 * Math.sin(a))] as [Dim, Dim], pen: "thin" as const };
  });
  return {
    entry: {
      id: LANDSCAPE_PART_TYPE_ID[key],
      definition: definition({
        familyName: "Site Lighting, Dusk Accents",
        typeName: `In-grade uplight, ${cct}`,
        category: "generic",
        description: `A 6 in. in-grade well light whose lens glows warm ${cct} in dusk views. A visual accent: circuit and aim real luminaires from the electrical library.`,
        typeParams: [], typeValues: {}, instanceParams: [],
        geometry: [
          cyl(M.darkBronzeMetal, 0, 0, -95, 80, 190),
          cyl(M.darkBronzeMetal, 0, 0, 5, 85, 10),
          cyl(lens, 0, 0, 12, 62, 8),
        ],
        symbol: [{ kind: "circle", center: [0, 0], radius: 85 }, { kind: "circle", center: [0, 0], radius: 55, fill: "solid" }, ...rays],
      }),
    },
  };
}

/** A festoon of 12 bulbs on a straight catenary wire between two points `span` apart, sagging by `sag` at mid-span. */
const STRING_LIGHTS: BuiltinPartTypeRow = (() => {
  const S = p("span");
  const geometry: Prim[] = [box(M.darkBronzeMetal, 0, 0, p("hang_height"), S, 8, 8)];
  const symbol: PartTypeDefinition["symbol"] = [{ kind: "line", from: [dim(times(S, -0.5)), 0], to: [dim(times(S, 0.5)), 0], pen: "thin" }];
  for (let i = 0; i < 12; i++) {
    const t = (i + 0.5) / 12;
    const drop = 4 * t * (1 - t); // fraction of the sag at this bulb
    const x = times(S, t - 0.5);
    // Drop wire from the cable to the socket, then the bulb under it.
    geometry.push({ kind: "cylinder", center: [dim(x), 0, { formula: `hang_height - sag * ${round(drop / 2)} - 20` }], radius: 6, height: { formula: `sag * ${round(drop)} + 40` }, axis: "z", material: M.darkBronzeMetal });
    geometry.push({ kind: "cylinder", center: [dim(x), 0, { formula: `hang_height - sag * ${round(drop)} - 90` }], radius: 32, height: 90, axis: "z", material: M.stringLightBulb });
    symbol.push({ kind: "circle", center: [dim(x), 0], radius: 32 });
  }
  return {
    entry: {
      id: LANDSCAPE_PART_TYPE_ID.stringLights,
      definition: definition({
        familyName: "Site Lighting, Dusk Accents",
        typeName: "String lights, festoon span",
        category: "generic",
        description: "Twelve warm filament bulbs hung from a wire between two supports `span` apart at `hang_height`, dropping to `sag` at mid-span. A visual accent.",
        typeParams: [], typeValues: {},
        instanceParams: [
          length("span", "Span between supports", 20 * FT, 1500, 15000),
          length("hang_height", "Wire height", 9 * FT, 2100, 6000),
          length("sag", "Sag at mid-span", 12 * IN, 50, 900),
        ],
        geometry,
        symbol,
      }),
    },
  };
})();

/** A 12 in. surface-mounted pool light on a pool wall: +Y faces the water. Set its height below the water line. */
const POOL_LIGHT: BuiltinPartTypeRow = {
  entry: {
    id: LANDSCAPE_PART_TYPE_ID.poolLight,
    definition: definition({
      familyName: "Site Lighting, Dusk Accents",
      typeName: "Pool light, 12 in. surface mount",
      category: "generic",
      hosting: "wall_face",
      description: "A 12 in. surface-mounted LED pool light standing 46 mm off the wall face, its lens glowing cool blue-white. Mount it on the pool wall below the water line. A visual accent.",
      typeParams: [], typeValues: {}, instanceParams: [],
      geometry: [
        cyl(M.darkBronzeMetal, 0, 4, 0, 170, 8, "y"),
        cyl(M.darkBronzeMetal, 0, 23, 0, 150, 30, "y"),
        cyl(M.poolLight, 0, 42, 0, 140, 8, "y"),
      ],
      symbol: [
        { kind: "line", from: [-170, 0], to: [170, 0] },
        { kind: "arc", center: [0, 0], radius: 140, startDeg: 0, sweepDeg: 180 },
        { kind: "line", from: [0, 0], to: [0, 140], pen: "thin" },
      ],
    }),
  },
};

/** Every landscape library row, in the order the library offers them. */
export const CIVIL_LANDSCAPE_PART_TYPE_ROWS: readonly BuiltinPartTypeRow[] = [
  ...PALMS,
  HEDGE,
  GRASS,
  TROPICAL,
  CHAISE,
  UMBRELLA,
  CABANA,
  FIRE_PIT,
  STANDING,
  SEATED,
  uplight("uplight2700k", "2700K", M.uplight2700k),
  uplight("uplight3000k", "3000K", M.uplight3000k),
  STRING_LIGHTS,
  POOL_LIGHT,
];

/** A landscape library type by its key. */
export function landscapePartType(key: LandscapePartTypeKey): PartTypeDefinition {
  const row = CIVIL_LANDSCAPE_PART_TYPE_ROWS.find((r) => r.entry.id === LANDSCAPE_PART_TYPE_ID[key]);
  if (!row) throw new Error(`No landscape part type ${key}`);
  return row.entry.definition;
}
