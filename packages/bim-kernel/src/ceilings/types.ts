import { defineExtensionPoint } from "../packs/contract";
import type { ElementCore, ElementId, ModelElementBase, Vec2 } from "../types";

/**
 * Ceilings as typed surfaces (contract 1.4.0, lane C). A ceiling is one
 * generic element every discipline reads: heights, finishes and rated
 * assemblies; what hangs from it; terminals, lights and plenum depth; device
 * spacing by height; obstructions, slopes, clouds and soffits; finish
 * quantities. Nothing on it is one discipline's field.
 *
 * A typed ceiling is a statement, so `surfacesAt` reads it ahead of a space's
 * stated ceiling height. Models without ceilings keep reading the space's
 * stated height.
 */

/** Peers read and store `ceiling` records. */
export const CEILINGS_FEATURE = "elements:ceilings";

/** The most corners a ceiling's outline, or one of its holes, can have. */
export const CEILING_OUTLINE_MAX_POINTS = 2000;
/** The most holes a ceiling can have. */
export const CEILING_HOLES_MAX = 200;
/** The greatest height above its level a ceiling can have, mm (about 330 ft). */
export const CEILING_HEIGHT_MAX_MM = 100_000;
/** How thick a ceiling with no thickness of its own is drawn, mm (as every ceiling was before `thicknessMm`). */
export const CEILING_DEFAULT_THICKNESS_MM = 20;
/** The thickest a ceiling can be, mm: thicker is a broken file or another kind of element. */
export const CEILING_THICKNESS_MAX_MM = 2000;

export const KNOWN_CEILING_FORMS = ["flat", "sloped", "cloud", "soffit", "open_to_structure"] as const;
export type CeilingForm = (typeof KNOWN_CEILING_FORMS)[number] | (string & {});

/** A plane's slope: it rises `pitch` (rise over run) toward `directionDeg` (degrees counter-clockwise from east). */
export interface CeilingSlope {
  readonly directionDeg: number;
  readonly pitch: number;
}

/** A ceiling tile grid: exact real-scale tile dimensions, origin, and rotation in model coordinates (mm). */
export interface CeilingGrid {
  /** Tile width along the grid's local X axis, mm (e.g. 1219.2 for 4', 609.6 for 2'). */
  readonly spacingXMm: number;
  /** Tile depth along the grid's local Y axis, mm (e.g. 609.6 for 2'). */
  readonly spacingYMm: number;
  /** Grid origin in model XY, mm (defaults to { x: 0, y: 0 }). */
  readonly origin?: Vec2;
  /** Grid rotation counter-clockwise from east, degrees (default 0; 90 rotates 2×4 tiles north-south). */
  readonly rotationDeg?: number;
}

export interface Ceiling extends ModelElementBase, ElementCore {
  readonly kind: "ceiling";
  readonly levelId: ElementId;
  /** The space it is hosted in, when there is one. */
  readonly spaceId?: ElementId;
  /** Plan outline, mm. A cloud is its own outline. */
  readonly outline: readonly Vec2[];
  /** Openings in it (an atrium, a skylight well), mm. */
  readonly holes?: readonly (readonly Vec2[])[];
  readonly form: CeilingForm;
  /** Height of its underside above the level at `reference` (or anywhere, when flat), mm. */
  readonly heightMm: number;
  /**
   * How thick it is, mm, up from its underside (an imported ceiling keeps the file's).
   * Absent: drawn `CEILING_DEFAULT_THICKNESS_MM` thick, as before.
   */
  readonly thicknessMm?: number;
  /** Where `heightMm` is measured, for a sloped ceiling. Absent: the outline's first point. */
  readonly reference?: Vec2;
  /** Absent: flat. */
  readonly slope?: CeilingSlope;
  /** Its surface role (`SURFACE_ROLE_POINT`). Absent: `ceiling`. */
  readonly role?: string;
  /** Optional explicit tile grid (spacing, origin, rotation) for ACT/grid ceilings; absent derives from material hatch. */
  readonly grid?: CeilingGrid;
}

/**
 * A role a horizontal surface plays (v1): ceiling, soffit, cloud, open to
 * structure, or a pack's own (`fp.baffle`). Readers keep a role this release
 * doesn't know and treat it as a ceiling.
 */
export interface SurfaceRoleDef {
  readonly id: string;
  readonly label: string;
  /** Whether devices may be hosted on it (a cloud: yes; open to structure: no, they hang from structure). */
  readonly hostsDevices: boolean;
}

export const BUILTIN_SURFACE_ROLES: readonly SurfaceRoleDef[] = [
  { id: "ceiling", label: "Ceiling", hostsDevices: true },
  { id: "soffit", label: "Soffit", hostsDevices: true },
  { id: "cloud", label: "Cloud", hostsDevices: true },
  { id: "open_to_structure", label: "Open to structure", hostsDevices: false },
];

export const SURFACE_ROLE_POINT = defineExtensionPoint<SurfaceRoleDef>({
  id: "kernel.surface_role",
  version: 1,
  label: "Surface roles",
  idOf: (role) => role.id,
  builtins: () => BUILTIN_SURFACE_ROLES,
});
