// SPDX-License-Identifier: Apache-2.0
import {
  isReadonlyArray,
  convexHull2D,
  doorwayObstructions,
  findPathsOfTravel,
  lengthText,
  openingThroat,
  planObstaclesInBand,
  spaceOutlines,
  standingPoint,
  unitSystemOf,
  type BimElement,
  type ModelState,
  type PathOfTravel as KernelRoute,
  type PathOfTravelPoint,
  type PlanObstacle,
  type Vec2,
} from "@permitzip/bim-kernel";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import type { PlanPoint } from "./kit-building";
import { onCompleteWorking } from "./working";

/**
 * `building.pathOfTravel`: routes a person can take across one level, past the walls,
 * columns, furniture, casework and equipment that stand there, and past zones the
 * caller keeps clear (occupied seats, a queue, a cart's parking spot). The geometry
 * is the kernel's (`planObstaclesInBand`, `findPathsOfTravel`): the bodies the 3D
 * view draws, cut to a height band above the floor, and each route measured exactly
 * against every one of them.
 */

/**
 * Where a route starts: a plan point, or a space (its id or number) on the level, started from its most open
 * spot (farthest from its outline and from everything standing in it, so never in a column or under a table).
 */
export type PathOfTravelFrom =
  | {
    readonly at: PlanPoint;
    /** A name for the report ("Seat T3-N"). Default: "from 1", "from 2", … */
    readonly label?: string;
  }
  | {
    readonly space: string;
    /** Default: the space's number and name. */
    readonly label?: string;
  };

export interface PathOfTravelPlace {
  readonly at: PlanPoint;
  readonly label?: string;
}

export interface PathOfTravelKeepOut {
  /** A convex outline, or any outline: its convex hull is kept clear. */
  readonly outline: readonly PlanPoint[];
  readonly label: string;
}

export interface PathOfTravelSpec {
  /** The level, by id or name. */
  readonly level: string;
  readonly from: readonly PathOfTravelFrom[];
  /** Where routes end: a door (its id or mark), reached in its own doorway, or a plan point. Each route goes to the nearest one it can reach. */
  readonly to: readonly (string | PathOfTravelPlace)[];
  /** The body's width: every point of a route keeps half of it clear of everything in the band. */
  readonly width: Measure;
  /** The clear width a body needs through a doorway, where a narrower door is allowed (32 in. through a door on a 36 in. route). Default: `width`. */
  readonly doorWidth?: Measure;
  /** The top of the band read above the floor: what a person moves through (default 2000 mm). */
  readonly height?: Measure;
  /** The bottom of the band: things lower than it are stepped over (default 50 mm; a rug, a threshold). */
  readonly floorClearance?: Measure;
  readonly keepOut?: readonly PathOfTravelKeepOut[];
  /** Bounds the route centreline including endpoints. By default search up to 10 m around the points, within what is drawn. */
  readonly area?: { readonly min: PlanPoint; readonly max: PlanPoint };
  /** Grid step of the search (default 50 mm; coarsened past 3 million cells, reported as `grid`). */
  readonly grid?: Measure;
  /** A travel distance to test each route against. */
  readonly limit?: Measure;
}

export interface PathOfTravelNarrowest {
  /** The clear width across the route there, square to it, read outside doorways (a door's own width governs in one). A reading, not a proof. */
  readonly width: Measure;
  readonly at: PlanPoint;
  /** What bounds it, left then right of the direction of travel (mark, label or id; a keep-out zone's label). */
  readonly between: readonly [string | null, string | null];
}

export interface PathOfTravelRoute {
  readonly from: string;
  /**
   * reached: a route that fits, measured exactly. no_route: the start is inside something (exact).
   * not_found: the search found none at its grid step, which is not a proof that none exists.
   * not_checked: the start is outside the area searched, or a piece failed the exact check.
   */
  readonly status: "reached" | "no_route" | "not_found" | "not_checked";
  /** True only when reached and nothing on the level went unread. */
  readonly clear: boolean;
  readonly message: string;
  readonly to?: string;
  readonly length?: Measure;
  /** With `limit`: compares this route’s length alone. Check `clear`, `unread` and any endpoint movement before relying on the route. */
  readonly withinLimit?: boolean;
  readonly points?: readonly PlanPoint[];
  /** How far the start moved to where the body fits. */
  readonly startMoved?: Measure;
  /** Least distance to an outline, measured out to half the route width plus 300 mm. */
  readonly minClearance?: Measure;
  /** True when no outline is within that range and minClearance is a lower bound. */
  readonly minClearanceIsLowerBound?: boolean;
  /** The doors passed through, in order (marks, else ids). */
  readonly through?: readonly string[];
  readonly narrowest?: PathOfTravelNarrowest | null;
  /** With no_route: what the start stands in. */
  readonly inside?: string;
}

export interface PathOfTravelResult {
  readonly level: string;
  readonly band: { readonly bottom: Measure; readonly top: Measure };
  readonly width: Measure;
  readonly doorWidth: Measure;
  readonly grid: Measure;
  /** Bodies read in the band, and how many of those are an outer hull (a sloped or meshed body, or a piece with no height of its own). */
  readonly bodies: { readonly read: number; readonly outer: number };
  /** Elements on the level that should have a body this read could not take. While any is listed, no route is called clear. */
  readonly unread: readonly string[];
  /** Places no route can end at: the body does not fit there (a door narrower than doorWidth). */
  readonly blockedTargets: readonly string[];
  /** Doors on the level with something standing in the doorway (the opening and half the width past each face), and what (mark, label or id). */
  readonly obstructedDoors: readonly { readonly door: string; readonly by: readonly string[] }[];
  readonly routes: readonly PathOfTravelRoute[];
  readonly summary: {
    readonly reached: number;
    readonly noRoute: number;
    readonly notFound: number;
    readonly notChecked: number;
    readonly longest: Measure | null;
    readonly overLimit: number;
  };
}

const len = (mmv: number): Measure => measure("length", Math.round(mmv * 10) / 10, "mm");
const pt = (p: Vec2): PlanPoint => ({ x: len(p.x), y: len(p.y) });

function lengthMm(m: Measure | undefined, what: string): number {
  if (!m || typeof m !== "object" || m.kind !== "length") throw new ScriptRunError(`${what} is a length, like units.in(36).`);
  const v = measureIn(m, "mm");
  if (!Number.isFinite(v)) throw new ScriptRunError(`${what} must be a finite length.`);
  return v;
}
const planOf = (p: PlanPoint | undefined, what: string): Vec2 => {
  if (!p || typeof p !== "object") throw new ScriptRunError(`${what} needs a plan point { x, y } of lengths.`);
  return { x: lengthMm(p.x, `${what} x`), y: lengthMm(p.y, `${what} y`) };
};

const live = (el: BimElement | undefined): el is BimElement => !!el && !("deleted" in el && el.deleted === true);

function levelIdOf(model: ModelState, ref: string): string {
  if (typeof ref !== "string" || ref.trim() === "") throw new ScriptRunError("building.pathOfTravel needs a level: its id or name.");
  const direct = model.elements[ref];
  if (live(direct) && direct.kind === "level") return ref;
  const want = ref.trim().toLowerCase();
  const named = Object.values(model.elements).filter((e): e is Extract<BimElement, { kind: "level" }> => live(e) && e.kind === "level" && e.name.trim().toLowerCase() === want);
  if (named.length === 1) return named[0]!.id;
  if (named.length > 1) throw new ScriptRunError(`${named.length} levels are named "${ref}". Give the level's id.`);
  throw new ScriptRunError(`No level "${ref}" in the model. Give a level id or name.`);
}

type SpaceEl = Extract<BimElement, { kind: "space" }>;
function spaceOn(model: ModelState, levelId: string, ref: string): SpaceEl {
  const direct = model.elements[ref];
  if (live(direct) && direct.kind === "space") {
    if (direct.levelId !== levelId) throw new ScriptRunError(`Space "${ref}" is on another level.`);
    return direct;
  }
  const want = ref.trim().toLowerCase();
  const hits = Object.values(model.elements).filter((e): e is SpaceEl => live(e) && e.kind === "space" && e.levelId === levelId && typeof e.number === "string" && e.number.trim().toLowerCase() === want);
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1) throw new ScriptRunError(`${hits.length} spaces on this level are numbered "${ref}". Give the space's id.`);
  throw new ScriptRunError(`No space "${ref}" on this level. Give a space's id or number, or from: { at }.`);
}

function nameOf(model: ModelState, id: string): string {
  // A component's label is stored as its typeName.
  const el = model.elements[id] as (BimElement & { mark?: unknown; label?: unknown; name?: unknown; typeName?: unknown }) | undefined;
  for (const v of [el?.mark, el?.label, el?.name, el?.typeName]) if (typeof v === "string" && v.trim() !== "") return v;
  return id;
}

/**
 * Routes across one level for a body `width` wide, from each `from` point to the nearest place in `to` it can
 * reach: through door gaps (each door's clear width may be `doorWidth`), round everything that stands in the band
 * above the floor, and round `keepOut` zones. Each route is checked exactly: every straight piece keeps half the
 * width clear. Reports each route's length, the narrowest width along it and what bounds it, and the doors it uses;
 * a start with no route says why. Reads the whole model: declare reads: { all: true }. Read-only.
 */
export function pathOfTravel(ctx: ScriptContext, spec: PathOfTravelSpec): PathOfTravelResult {
  if (!spec || typeof spec !== "object") throw new ScriptRunError("building.pathOfTravel needs { level, from, to, width }.");
  return onCompleteWorking(ctx, "building.pathOfTravel", (model) => {
    const levelId = levelIdOf(model, spec.level);
    const widthMm = lengthMm(spec.width, "width");
    if (!(widthMm > 0)) throw new ScriptRunError("width must be above zero.");
    const doorMm = spec.doorWidth !== undefined ? lengthMm(spec.doorWidth, "doorWidth") : widthMm;
    if (!(doorMm > 0 && doorMm <= widthMm)) throw new ScriptRunError("doorWidth must be above zero and no more than width.");
    const bottom = spec.floorClearance !== undefined ? lengthMm(spec.floorClearance, "floorClearance") : 50;
    const top = spec.height !== undefined ? lengthMm(spec.height, "height") : 2000;
    if (!(bottom >= 0 && top > bottom)) throw new ScriptRunError("height must be above floorClearance, and floorClearance at least 0.");
    if (!isReadonlyArray(spec.from) || spec.from.length === 0) throw new ScriptRunError("from needs at least one { at, label? }.");
    if (!isReadonlyArray(spec.to) || spec.to.length === 0) throw new ScriptRunError("to needs at least one door (id or mark) or { at, label? }.");
    if (spec.from.length > 500) throw new ScriptRunError("from takes at most 500 points.");

    const read = planObstaclesInBand(model, levelId, { bottomMm: bottom, topMm: top });
    const labels = new Map<string, string>();
    const keepOut: PlanObstacle[] = (spec.keepOut ?? []).map((k, i) => {
      if (!k || typeof k.label !== "string" || k.label.trim() === "") throw new ScriptRunError(`keepOut ${i + 1} needs a label.`);
      if (!isReadonlyArray(k.outline) || k.outline.length < 3) throw new ScriptRunError(`keepOut "${k.label}" needs an outline of at least 3 points.`);
      const id = `keep-out:${i + 1}`;
      labels.set(id, k.label);
      return { id, grade: "exact" as const, outline: convexHull2D(k.outline.map((p, j) => planOf(p, `keepOut "${k.label}" point ${j + 1}`))) };
    });
    const label = (id: string | null) => (id === null ? null : labels.get(id) ?? nameOf(model, id));

    const usedFrom = new Set<string>();
    const standing = [...read.obstacles, ...keepOut];
    const origins: PathOfTravelPoint[] = spec.from.map((f, i) => {
      const given = typeof f?.label === "string" && f.label.trim() ? f.label : null;
      let id: string, at: Vec2;
      if (f && "space" in f && typeof f.space === "string") {
        const space = spaceOn(model, levelId, f.space);
        const spot = spaceOutlines(model.elements, space).map((o) => standingPoint(o, standing)).filter((p) => p !== null)
          .sort((a, b) => b.clearanceMm - a.clearanceMm)[0];
        if (!spot) throw new ScriptRunError(`Space "${f.space}" has no outline to start from. Draw its outline, or give from: { at }.`);
        id = given ?? ([space.number, space.name].filter((v) => typeof v === "string" && v.trim()).join(" ") || space.id);
        at = spot.at;
      } else {
        id = given ?? `from ${i + 1}`;
        at = planOf((f as { at?: PlanPoint } | undefined)?.at, `from "${id}"`);
      }
      if (usedFrom.has(id)) id = `${id} (${i + 1})`;
      usedFrom.add(id);
      return { id, at };
    });
    const targets: PathOfTravelPoint[] = spec.to.map((t, i) => {
      if (typeof t === "string") {
        const opening = read.openings.find((o) => o.id === t) ?? read.openings.find((o) => o.mark === t);
        if (!opening) throw new ScriptRunError(`to: no door "${t}" in a wall on this level. Give a door's id or mark, or { at }.`);
        return { id: opening.mark || opening.id, at: opening.center, snapMm: 0 };
      }
      return { id: typeof t?.label === "string" && t.label.trim() ? t.label : `to ${i + 1}`, at: planOf(t?.at, `to ${i + 1}`) };
    });
    const doorName = new Map(read.openings.map((o) => [o.id, o.mark || o.id] as const));
    const area = spec.area ? { min: planOf(spec.area.min, "area min"), max: planOf(spec.area.max, "area max") } : undefined;
    if (area && !(area.max.x > area.min.x && area.max.y > area.min.y)) throw new ScriptRunError("area max must be above and to the right of area min.");
    const limitMm = spec.limit !== undefined ? lengthMm(spec.limit, "limit") : undefined;

    const unitSystem = unitSystemOf(model);
    const res = findPathsOfTravel({
      unitSystem,
      obstacles: [...read.obstacles, ...keepOut],
      origins,
      targets,
      widthMm,
      // Every doorway, so a route says which doors it goes through; the body narrows in one only when doorWidth is less.
      throats: read.openings.map((o) => openingThroat(o, widthMm / 2, doorMm)),
      ...(spec.grid !== undefined ? { cellMm: lengthMm(spec.grid, "grid") } : {}),
      ...(area ? { area } : {}),
    });

    const nothingUnread = read.unread.length === 0;
    const routes = res.routes.map((r: KernelRoute): PathOfTravelRoute => {
      if (r.status !== "reached") {
        return {
          from: r.origin, status: r.status, clear: false, message: r.message,
          ...(r.status === "no_route" ? { inside: label(r.inside)! } : {}),
        };
      }
      const within = limitMm !== undefined ? r.lengthMm <= limitMm : undefined;
      return {
        from: r.origin, status: "reached", clear: nothingUnread,
        message: nothingUnread ? `Reached ${r.target}: ${lengthText(r.lengthMm, unitSystem)}.` : `Reached ${r.target}, but ${read.unread.length} element(s) on the level were not read; see unread.`,
        to: r.target,
        length: len(r.lengthMm),
        ...(within !== undefined ? { withinLimit: within } : {}),
        points: r.route.map(pt),
        startMoved: len(r.startMovedMm),
        minClearance: measure("length", r.minClearanceMm, "mm"),
        minClearanceIsLowerBound: r.minClearanceIsLowerBound,
        through: r.through.map((id) => doorName.get(id) ?? id),
        narrowest: r.narrowest ? { width: len(r.narrowest.widthMm), at: pt(r.narrowest.at), between: [label(r.narrowest.between[0]), label(r.narrowest.between[1])] } : null,
      };
    });
    const reached = res.routes.filter((r) => r.status === "reached") as Extract<KernelRoute, { status: "reached" }>[];
    const count = (s: string) => routes.filter((r) => r.status === s).length;
    return {
      level: levelId,
      band: { bottom: len(read.bandMm.bottom), top: len(read.bandMm.top) },
      width: len(widthMm),
      doorWidth: len(doorMm),
      grid: len(res.cellMm),
      bodies: { read: read.obstacles.length, outer: read.obstacles.filter((o) => o.grade === "outer").length },
      unread: read.unread,
      blockedTargets: res.targetsBlocked,
      obstructedDoors: doorwayObstructions(read, widthMm / 2).map((d) => ({ door: doorName.get(d.opening) ?? d.opening, by: d.by.map((id) => label(id)!) })),
      routes,
      summary: {
        reached: reached.length,
        noRoute: count("no_route"),
        notFound: count("not_found"),
        notChecked: count("not_checked"),
        longest: reached.length ? len(Math.max(...reached.map((r) => r.lengthMm))) : null,
        overLimit: routes.filter((r) => r.withinLimit === false).length,
      },
    };
  }, "building.pathOfTravel reads everything standing on the level, so a route never looks clear past something unread. Set reads: { all: true } and run the script again.");
}
