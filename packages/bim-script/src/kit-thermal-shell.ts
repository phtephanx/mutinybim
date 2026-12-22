// SPDX-License-Identifier: Apache-2.0
import {
  isReadonlyArray,
  ANALYTICAL_SHELL_DEFAULTS,
  ANALYTICAL_STAND_IN_KEY,
  OPENING_SILL_KEY,
  SHELL_DROP_WORDS,
  analyticalSourceOf,
  analyticalSourceValues,
  asElementId,
  detectRoomsFromWalls,
  elementPlacementOf,
  isAnalyticalStandIn,
  isBuildingStoryLevel,
  lengthText,
  matchShellSpaces,
  outlineAreaMm2,
  planAnalyticalShell,
  previewRoomFromWalls,
  spaceAt,
  unitSystemOf,
  containsPoint,
  type AnalyticalShellPlan,
  type Command,
  type Level,
  type ShellOpeningDropReason,
  type ShellOpeningSource,
  type ShellSpaceSource,
  type ShellWallDropReason,
  type ShellWallExposure,
  type ShellWallSource,
} from "@permitzip/bim-kernel";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { levelOf } from "./levels";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { ScriptReadError } from "./slice";
import { onWorking, onWorkingIfAny, sliceOf } from "./working";

/**
 * `building.thermalShellFromLink`: a linked model's walls, doors, windows and
 * rooms on one level, drawn as native analytical stand-ins so loads and the
 * energy model have rooms to read. The kernel plans the wall lines
 * (`planAnalyticalShell`) and pairs rooms (`matchShellSpaces`); this draws
 * them, marks each one `analytical.stand_in` with its source, and reports
 * everything it left out, merged, moved or could not close.
 */

const HELPER = "building.thermalShellFromLink";

/** A linked wall as `ctx.model.linkedWalls()` returns it. Only these fields are read (model mm). */
export interface ThermalShellWallInput extends ShellWallSource {
  readonly name?: string;
  readonly linkedModelId?: string;
}

/** A linked door or window as `ctx.model.linkedOpenings()` returns it. Only these fields are read (model mm). */
export interface ThermalShellOpeningInput extends ShellOpeningSource {
  readonly name?: string;
  readonly linkedPlacementId?: string;
  readonly linkedModelId?: string;
}

/** A linked room as `ctx.model.linkedSpaces()` returns it: its footprint (`polygon`, else `box`), or a point `at` inside it. `number` is optional; without it a room number is read from `name`. */
export interface ThermalShellSpaceInput extends ShellSpaceSource {
  readonly name?: string;
  readonly number?: string;
  readonly areaM2?: number;
  readonly footprintSource?: string;
  readonly linkedPlacementId?: string;
  readonly linkedModelId?: string;
}

/** Linked geometry handed over as data: what a report script read with `ctx.model.linkedWalls({ levelId })`, `linkedOpenings` and `linkedSpaces`. */
export interface ThermalShellLinkedInput {
  /** The linked model the arrays came from, recorded on everything made. */
  readonly linkedModelId?: string;
  readonly walls: readonly ThermalShellWallInput[];
  readonly openings?: readonly ThermalShellOpeningInput[];
  readonly spaces?: readonly ThermalShellSpaceInput[];
}

export interface ThermalShellFromLinkSpec {
  /** The level to draw on: its id or name. Linked walls standing on its floor are used. */
  readonly level: string;
  /** Which linked model, when the run reads more than one with walls here (an id from `ctx.model.linkedModels()`). */
  readonly linkedModelId?: string;
  /** Linked geometry as data, for a run that can't read the link itself. Absent: read from the link. */
  readonly linked?: ThermalShellLinkedInput;
  /** Height of the stand-in walls. Default: up to the next level; with none above, the usual height of the linked walls. */
  readonly height?: Measure;
  /** Linked walls thinner than this are left out. Default 75 mm. */
  readonly minWallThickness?: Measure;
  /** A linked wall must rise this far within the storey. Default 2 m. */
  readonly minWallHeight?: Measure;
  /** How far a wall end may move to meet another wall, beyond half that wall's thickness. Default 450 mm. */
  readonly endSnap?: Measure;
  /** Side-by-side walls with at most this much clear space between them are layers of one wall. Default 75 mm. */
  readonly layerGap?: Measure;
  /** A wall within this angle of the model's axes is squared up. Default 2. */
  readonly axisSnapDeg?: number;
  /** Which doors and windows to draw: `"exterior"` (default, those in walls that face outside), `"all"` or `"none"`. */
  readonly openings?: "exterior" | "all" | "none";
  /** A point inside each enclosed open-air court, so its walls count as outside walls and it gets no room, floor or roof. */
  readonly outdoors?: readonly { readonly x: Measure; readonly y: Measure }[];
  /** `false`: draw no spaces. Default: one per linked room whose walls close. */
  readonly spaces?: boolean;
  /** `false`: no floor. Default: a 150 mm floor under each block. */
  readonly floor?: boolean | { readonly thickness?: Measure; readonly typeId?: string };
  /** `false`: no roof. `"auto"` (default): a roof unless a building storey is above. `true` or `{ … }`: a roof either way. */
  readonly roof?: boolean | "auto" | { readonly thickness?: Measure; readonly typeId?: string };
  /** Types for what is drawn. Absent: untyped, at the linked thickness. */
  readonly types?: { readonly exteriorWall?: string; readonly interiorWall?: string; readonly window?: string; readonly door?: string };
  /** Id prefix for everything made (`<id>-w1`, `<id>-o1`, `<id>-s1`, `<id>-floor-1`, `<id>-roof-1`). Default: a new one. */
  readonly id?: string;
}

export interface ThermalShellWall {
  readonly id: string;
  readonly exposure: ShellWallExposure;
  readonly lengthMm: number;
  readonly thicknessMm: number;
  /** GlobalIds of the linked walls it stands in for. */
  readonly sources: readonly string[];
}

export interface ThermalShellOpening {
  readonly id: string;
  readonly wall: string;
  readonly kind: "door" | "window";
  readonly exterior: boolean;
  /** GlobalId of the linked door or window. */
  readonly source: string;
}

export interface ThermalShellSpace {
  readonly id: string;
  /** GlobalId of the linked room. */
  readonly source: string;
  readonly name: string;
  readonly number: string;
  readonly areaM2: number;
  /** This room's area over the linked room's footprint area; null when the linked room gave only a point. */
  readonly areaRatio: number | null;
}

export interface ThermalShellDrop {
  readonly globalId: string;
  readonly reason: ShellWallDropReason | ShellOpeningDropReason | "refused";
  readonly why: string;
}

export interface ThermalShellSummary {
  readonly level: string;
  readonly linkedModelId: string | null;
  readonly heightMm: number;
  readonly linked: { readonly walls: number; readonly openings: number; readonly spaces: number };
  readonly made: { readonly walls: number; readonly exteriorWalls: number; readonly openings: number; readonly spaces: number; readonly floors: number; readonly roofs: number };
  /** Linked walls and openings left out, counted by reason. */
  readonly dropped: { readonly walls: Readonly<Record<string, number>>; readonly openings: Readonly<Record<string, number>> };
  readonly mergedWalls: number;
  readonly snappedEnds: number;
  readonly openEnds: number;
  readonly notClosed: number;
  readonly shared: number;
  readonly unassignedRooms: number;
  readonly floorAreaM2: number;
  readonly spaceAreaM2: number;
  /** What to check before relying on loads from this shell. */
  readonly review: readonly string[];
}

export interface ThermalShellResult {
  /** Counts that fit a report; the lists below hold the ids. */
  readonly summary: ThermalShellSummary;
  readonly walls: readonly ThermalShellWall[];
  readonly openings: readonly ThermalShellOpening[];
  readonly spaces: readonly ThermalShellSpace[];
  readonly floors: readonly string[];
  readonly roofs: readonly string[];
  readonly dropped: { readonly walls: readonly ThermalShellDrop[]; readonly openings: readonly ThermalShellDrop[] };
  /** Stand-in walls made from several linked walls. */
  readonly merged: ReadonlyArray<{ readonly wall: string; readonly sources: readonly string[]; readonly how: string }>;
  /** Wall ends moved to meet another wall: longer is positive. */
  readonly snapped: ReadonlyArray<{ readonly wall: string; readonly end: "start" | "end"; readonly to: string; readonly moveMm: number; readonly join: "corner" | "tee" }>;
  /** Wall ends that meet nothing: where rooms may be open. */
  readonly openEnds: ReadonlyArray<{ readonly wall: string; readonly end: "start" | "end"; readonly at: { readonly x: number; readonly y: number }; readonly nearestMm: number | null }>;
  /** Linked rooms no space was made for, each with why. */
  readonly notClosed: ReadonlyArray<{ readonly source: string; readonly name: string; readonly at: { readonly x: number; readonly y: number } | null; readonly why: string }>;
  /** Linked rooms in a closed room another linked room took: a wall between them was left out. */
  readonly shared: ReadonlyArray<{ readonly source: string; readonly name: string; readonly space: string; readonly with: string }>;
  /** Linked rooms a space already covers. */
  readonly existing: ReadonlyArray<{ readonly source: string; readonly name: string; readonly space: string }>;
  /** Closed rooms no linked room is in (a shaft, a court to name in `outdoors`, a room the link did not name). */
  readonly unassignedRooms: ReadonlyArray<{ readonly at: { readonly x: number; readonly y: number }; readonly areaM2: number }>;
}

const SPEC_OPTIONS = knownOptionKeys<ThermalShellFromLinkSpec>({
  level: true, linkedModelId: true, linked: true, height: true, minWallThickness: true, minWallHeight: true, endSnap: true,
  layerGap: true, axisSnapDeg: true, openings: true, outdoors: true, spaces: true, floor: true, roof: true, types: true, id: true,
});

function mm(m: Measure, what: string): number {
  if (typeof m !== "object" || m === null || m.kind !== "length") throw new ScriptRunError(`${HELPER}: ${what} is a length, such as units.mm(450).`);
  const v = Math.round(measureIn(m, "mm") * 1000) / 1000;
  if (!Number.isFinite(v) || v < 0) throw new ScriptRunError(`${HELPER}: ${what} must be zero or more.`);
  return v;
}

/** A length as a sentence prints it: in the model's own units. */
const lengthWords = (ctx: ScriptContext, lengthMm: number): string => lengthText(lengthMm, onWorkingIfAny(ctx, unitSystemOf));
const round = (v: number, d = 3): number => Math.round(v * 10 ** d) / 10 ** d;
const said = (v: unknown): string => (typeof v === "string" ? `"${v}"` : JSON.stringify(v) ?? String(v));
const refusal = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/^Step \d+ \([a-z_.]+\) was refused: /, "");

interface Gathered {
  readonly linkedModelId: string | null;
  readonly walls: readonly ThermalShellWallInput[];
  readonly openings: readonly ThermalShellOpeningInput[];
  readonly spaces: readonly ThermalShellSpaceInput[];
}

function isPoint(p: unknown): boolean {
  return typeof p === "object" && p !== null && Number.isFinite((p as { x?: unknown }).x) && Number.isFinite((p as { y?: unknown }).y);
}

function given(linked: ThermalShellLinkedInput, fallbackId: string | undefined): Gathered {
  if (typeof linked !== "object" || linked === null || !isReadonlyArray(linked.walls)) throw new ScriptRunError(`${HELPER}: linked is { walls, openings?, spaces? }, the arrays ctx.model.linkedWalls({ levelId }), linkedOpenings and linkedSpaces return.`);
  linked.walls.forEach((w, i) => {
    if (typeof w?.globalId !== "string" || w.globalId === "" || !isPoint(w.start) || !isPoint(w.end)) throw new ScriptRunError(`${HELPER}: linked.walls[${i}] needs globalId, start { x, y }, end { x, y }, thicknessMm, baseMm and topMm (model mm), as ctx.model.linkedWalls() returns them.`);
  });
  for (const [name, list] of [["openings", linked.openings], ["spaces", linked.spaces]] as const) {
    if (list !== undefined && !isReadonlyArray(list)) throw new ScriptRunError(`${HELPER}: linked.${name} is an array.`);
    (list ?? []).forEach((o, i) => {
      if (typeof o?.globalId !== "string" || o.globalId === "") throw new ScriptRunError(`${HELPER}: linked.${name}[${i}] needs its globalId.`);
    });
  }
  // A wall identifies its placement. Opening and space rows keep the file id too.
  // Data from older readers may omit ids entirely. Never pick the first of conflicting ids.
  const placements = new Set<string>();
  const files = new Set<string>();
  const add = (ids: Set<string>, id: string | undefined) => {
    if (id === undefined) return;
    if (typeof id !== "string" || !id.trim()) throw new ScriptRunError(`${HELPER}: a linked model or placement id must be a nonempty string.`);
    ids.add(id);
  };
  for (const w of linked.walls) add(placements, w.linkedModelId);
  for (const rows of [linked.openings, linked.spaces]) {
    for (const row of rows ?? []) {
      add(placements, row.linkedPlacementId ?? row.linkedModelId);
      add(files, row.linkedModelId);
    }
  }
  for (const declared of [linked.linkedModelId, fallbackId]) {
    if (declared !== undefined && !files.has(declared)) add(placements, declared);
  }
  if (placements.size > 1 || files.size > 1) {
    throw new ScriptRunError(`${HELPER}: inconsistent linked ids. Pass the walls, openings and rooms from one placement and name that placement with linkedModelId.`);
  }
  return { linkedModelId: [...placements][0] ?? null, walls: linked.walls, openings: linked.openings ?? [], spaces: linked.spaces ?? [] };
}

function fromLink(ctx: ScriptContext, level: Level, want: string | undefined): Gathered {
  const levelId = level.id;
  // Use the script reader for every geometry read, including its level and source restrictions.
  const walls = ctx.model.linkedWalls({ levelId, ...(want !== undefined ? { modelId: want } : {}) });
  const ids = [...new Set(walls.map((wall) => wall.linkedModelId))].sort();
  const chosen = ids[0];
  const sources = sliceOf(ctx)?.linkedSources ?? [];
  if (chosen === undefined) {
    if (!sources.length) throw new ScriptRunError(noLinkWords(level));
    if (want !== undefined) throw new ScriptRunError(`${HELPER}: linked model ${said(want)} has no walls standing on ${level.name}. Check the level and linkedModelId.`);
    throw new ScriptRunError(`${HELPER}: no linked wall stands on ${level.name} (elevation ${lengthWords(ctx, level.elevationMm)}). Check the level, or pass the walls as linked: { walls }.`);
  }
  if (ids.length > 1) {
    throw new ScriptRunError(`${HELPER}: ${ids.length} linked models have walls on ${level.name} (${ids.map(said).join(", ")}). Name one placement with a unique linkedModelId.`);
  }
  if (sources.filter((s) => (s.linkId ?? s.modelId) === chosen).length > 1) {
    throw new ScriptRunError(`${HELPER}: multiple placements use ${said(chosen)}. Give each link a unique placement id before drawing a shell.`);
  }
  return {
    linkedModelId: chosen,
    walls,
    openings: ctx.model.linkedOpenings({ levelId }).filter((row) => (row.linkedPlacementId ?? row.linkedModelId) === chosen),
    spaces: ctx.model.linkedSpaces({ levelId }).filter((row) => (row.linkedPlacementId ?? row.linkedModelId) === chosen),
  };
}

function noLinkWords(level: Level): string {
  return `${HELPER}: this run has no linked model geometry, so there are no linked walls to read on ${level.name}. Run it where scripts read the link, or read ctx.model.linkedWalls({ levelId }), linkedOpenings and linkedSpaces in a report script there and pass them as linked: { walls, openings, spaces }.`;
}

const NUMBER_LIKE = "[A-Za-z]{0,3}[-.]?\\d[\\w.\\-]*";
const NUMBER_FIRST = new RegExp(`^(${NUMBER_LIKE})\\s*[-:–]?\\s+(.+)$`);
const NUMBER_LAST = new RegExp(`^(.+?)\\s*[-:–]?\\s+(${NUMBER_LIKE})$`);
const NUMBER_ONLY = new RegExp(`^${NUMBER_LIKE}$`);

/** A linked room's name and number: its own `number` when given, else the part of its name that reads as one (`101 Classroom`, `Classroom 101`). */
function nameAndNumber(space: ThermalShellSpaceInput): { name: string; number: string } {
  const raw = typeof space.name === "string" ? space.name.trim().replace(/\s+/g, " ") : "";
  const clip = (name: string, number: string) => ({ name: name.slice(0, 80).trim(), number: number.length <= 20 ? number : "" });
  if (typeof space.number === "string" && space.number.trim() !== "") return clip(raw, space.number.trim());
  if (NUMBER_ONLY.test(raw)) return clip("", raw);
  const first = NUMBER_FIRST.exec(raw);
  if (first) return clip(first[2] as string, first[1] as string);
  const last = NUMBER_LAST.exec(raw);
  if (last) return clip(last[1] as string, last[2] as string);
  return clip(raw, "");
}

function usualRise(walls: readonly ThermalShellWallInput[], floorMm: number): number | null {
  const rises = walls
    .filter((w) => Number.isFinite(w.baseMm) && Number.isFinite(w.topMm) && w.baseMm <= floorMm + 300 && w.topMm - floorMm >= 2000)
    .map((w) => w.topMm - floorMm)
    .sort((a, b) => a - b);
  return rises.length > 0 ? (rises[Math.floor((rises.length - 1) / 2)] as number) : null;
}

function countBy<T extends { readonly reason: string }>(rows: readonly T[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of [...rows].sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0))) out[r.reason] = (out[r.reason] ?? 0) + 1;
  return out;
}

/**
 * Draw a linked model's walls, exterior doors and windows, rooms, floor and
 * roof on one level as native analytical stand-ins, so `building.spaceBoundaries`,
 * `thermal.compileEpJson` and `mechanical.designDayLoads` have a closed shell
 * to read. Everything made carries `analytical.stand_in` (clash checks leave
 * it out) and its linked source. Reports what it left out, merged and moved,
 * and every linked room it could not close.
 */
export function thermalShellFromLink(ctx: ScriptContext, spec: ThermalShellFromLinkSpec): ThermalShellResult {
  assertKnownOptions(spec, SPEC_OPTIONS, "thermalShellFromLink");
  const levelId = levelOf(ctx, spec.level);
  let levels: Level[];
  try {
    ctx.model.ofKind("wall");
    ctx.model.ofKind("space");
    levels = ctx.model.levels().filter((l): l is Level => l.kind === "level");
  } catch (err) {
    if (!(err instanceof ScriptReadError)) throw err;
    throw new ScriptRunError(`${HELPER} checks the walls and spaces already on the level before it draws. Set reads: { levels: true, kinds: ["wall", "space", "opening", "slab"] }, or reads: { all: true }.`);
  }
  const level = levels.find((l) => l.id === levelId);
  if (!level) throw new ScriptRunError(`${HELPER}: ${said(spec.level)} isn't a level this script read.`);
  const above = levels.filter((l) => l.elevationMm > level.elevationMm + 1).sort((a, b) => a.elevationMm - b.elevationMm)[0];

  const src = spec.linked !== undefined ? given(spec.linked, spec.linkedModelId) : fromLink(ctx, level, spec.linkedModelId);
  if (src.walls.length === 0) throw new ScriptRunError(`${HELPER}: linked.walls is empty, so there is nothing to draw.`);

  const floorMm = level.elevationMm;
  const toNext = above ? above.elevationMm - floorMm : null;
  const heightMm = spec.height !== undefined ? mm(spec.height, "height") : toNext !== null && toNext >= 2000 ? toNext : (usualRise(src.walls, floorMm) ?? 3000);
  if (heightMm < 1000) throw new ScriptRunError(`${HELPER}: a wall height of ${lengthWords(ctx, heightMm)} is too low to bound rooms. Give height.`);
  if (spec.openings !== undefined && !["exterior", "all", "none"].includes(spec.openings)) throw new ScriptRunError(`${HELPER}: openings is "exterior", "all" or "none".`);

  const existing = onWorking(ctx, HELPER, (model) =>
    Object.values(model.elements).filter((el) => {
      if (el.kind !== "wall" || !isAnalyticalStandIn(el)) return false;
      if (elementPlacementOf(model.elements, el)?.placement.levelId !== levelId) return false;
      return src.linkedModelId === null || analyticalSourceOf(el)?.linkedModelId === src.linkedModelId;
    }),
  );
  if (existing.length > 0) {
    throw new ScriptRunError(`${HELPER}: ${level.name} already has ${existing.length} stand-in wall${existing.length === 1 ? "" : "s"} from this linked model (${existing.slice(0, 3).map((e) => e.id).join(", ")}${existing.length > 3 ? ", …" : ""}). Delete that shell and its spaces first, then run this again.`);
  }

  const plan: AnalyticalShellPlan = planAnalyticalShell(src.walls, src.openings, {
    floorMm,
    heightMm,
    ...(spec.minWallThickness !== undefined ? { minWallThicknessMm: mm(spec.minWallThickness, "minWallThickness") } : {}),
    ...(spec.minWallHeight !== undefined ? { minWallHeightMm: mm(spec.minWallHeight, "minWallHeight") } : {}),
    ...(spec.endSnap !== undefined ? { endSnapMm: mm(spec.endSnap, "endSnap") } : {}),
    ...(spec.layerGap !== undefined ? { layerGapMm: mm(spec.layerGap, "layerGap") } : {}),
    ...(spec.axisSnapDeg !== undefined ? { axisSnapDeg: spec.axisSnapDeg } : {}),
    ...(spec.openings !== undefined ? { openings: spec.openings } : {}),
    ...(spec.outdoors ? { outdoors: spec.outdoors.map((p, i) => ({ x: signedMm(p?.x, `outdoors[${i}].x`), y: signedMm(p?.y, `outdoors[${i}].y`) })) } : {}),
  });
  if (plan.walls.length === 0) {
    throw new ScriptRunError(`${HELPER}: none of the ${src.walls.length} linked walls can bound a room on ${level.name} (${Object.entries(countBy(plan.droppedWalls)).map(([r, n]) => `${n} ${SHELL_DROP_WORDS[r as ShellWallDropReason]}`).join("; ")}). Check the level and height, or lower minWallThickness (now ${lengthWords(ctx, spec.minWallThickness !== undefined ? mm(spec.minWallThickness, "minWallThickness") : ANALYTICAL_SHELL_DEFAULTS.minWallThicknessMm)}).`);
  }

  const prefix = spec.id ?? ctx.id("shell");
  const edit = (command: Command): void => ctx.edit(command);
  const standIn = (sources: readonly string[]) => ({ [ANALYTICAL_STAND_IN_KEY]: true, ...analyticalSourceValues(src.linkedModelId, sources) });

  // Walls.
  const wallId = new Map<string, string>();
  const walls: ThermalShellWall[] = plan.walls.map((w) => {
    const id = `${prefix}-${w.key}`;
    wallId.set(w.key, id);
    const typeId = w.exposure === "exterior" || w.exposure === "mixed" ? spec.types?.exteriorWall : spec.types?.interiorWall;
    edit({
      type: "create_element",
      elementId: id,
      levelId,
      kind: "wall",
      placement: { kind: "line", start: w.start, end: w.end },
      size: { ...(typeId ? {} : { thicknessMm: w.thicknessMm }), heightMm },
      ...(typeId ? { typeId } : {}),
      values: standIn(w.sources),
    } as Command);
    return { id, exposure: w.exposure, lengthMm: w.lengthMm, thicknessMm: w.thicknessMm, sources: w.sources };
  });
  const idOf = (key: string): string => wallId.get(key) ?? key;

  // Doors and windows. One the kernel refuses is reported, and the rest go on.
  const openingDrops: ThermalShellDrop[] = plan.droppedOpenings.map((d) => ({ ...d, why: SHELL_DROP_WORDS[d.reason] }));
  const openings: ThermalShellOpening[] = [];
  for (const o of plan.openings) {
    const id = `${prefix}-${o.key}`;
    const typeId = o.openingKind === "door" ? spec.types?.door : spec.types?.window;
    try {
      edit({
        type: "create_hosted",
        elementId: id,
        kind: "opening",
        openingType: o.openingKind,
        hostId: idOf(o.wall),
        s: o.alongMm,
        side: o.side,
        size: { widthMm: o.widthMm, heightMm: o.heightMm },
        ...(typeId ? { typeId } : {}),
        values: { ...standIn([o.source]), "architecture.is_external": o.exterior, ...(o.sillMm > 0 ? { [OPENING_SILL_KEY]: o.sillMm } : {}) },
      } as Command);
      openings.push({ id, wall: idOf(o.wall), kind: o.openingKind, exterior: o.exterior, source: o.source });
    } catch (err) {
      if (!(err instanceof ScriptRunError)) throw err;
      openingDrops.push({ globalId: o.source, reason: "refused", why: refusal(err) });
    }
  }

  // Floor and roof, one per separate block.
  const floors: string[] = [];
  const roofs: string[] = [];
  const structure = { [ANALYTICAL_STAND_IN_KEY]: true, ...analyticalSourceValues(src.linkedModelId, []) };
  const ring = (points: readonly { readonly x: number; readonly y: number }[]) => points.map((p) => ({ x: p.x, y: p.y }));
  // An open-air court cuts the same hole in both faces of the shell.
  const footprints = plan.footprints.map((outline) => {
    const holes = plan.courts.filter((c) => c[0] !== undefined && containsPoint(outline, c[0]));
    return { kind: "area" as const, outline: ring(outline), ...(holes.length > 0 ? { holes: holes.map(ring) } : {}) };
  });
  if (spec.floor !== false) {
    const f = typeof spec.floor === "object" ? spec.floor : {};
    footprints.forEach((placement, i) => {
      const id = `${prefix}-floor-${i + 1}`;
      edit({
        type: "create_element",
        elementId: id,
        levelId,
        kind: "slab",
        placement,
        size: { thicknessMm: f.thickness !== undefined ? mm(f.thickness, "floor.thickness") : 150 },
        ...(f.typeId ? { typeId: f.typeId } : {}),
        values: structure,
      } as Command);
      floors.push(id);
    });
  }
  const roofSpec = spec.roof ?? "auto";
  const storeyAbove = above !== undefined && isBuildingStoryLevel(above);
  if (roofSpec !== false && !(roofSpec === "auto" && storeyAbove)) {
    const r = typeof roofSpec === "object" ? roofSpec : {};
    // On the roof datum above when its height is the wall height; else on this level, raised to the wall tops.
    const onAbove = above !== undefined && !storeyAbove && Math.abs(above.elevationMm - floorMm - heightMm) <= 1;
    footprints.forEach((placement, i) => {
      const id = `${prefix}-roof-${i + 1}`;
      edit({
        type: "create_element",
        elementId: id,
        levelId: onAbove ? (above as Level).id : levelId,
        kind: "architecture.roof",
        placement,
        size: { thicknessMm: r.thickness !== undefined ? mm(r.thickness, "roof.thickness") : 200 },
        ...(r.typeId ? { typeId: r.typeId } : {}),
        values: { ...structure, ...(onAbove ? {} : { "architecture.base_offset_mm": heightMm }) },
      } as Command);
      roofs.push(id);
    });
  }

  // Rooms: the rooms the drawn walls close, paired with the linked rooms.
  const spaces: ThermalShellSpace[] = [];
  const notClosed: Array<{ source: string; name: string; at: { x: number; y: number } | null; why: string }> = [];
  const shared: Array<{ source: string; name: string; space: string; with: string }> = [];
  const covered: Array<{ source: string; name: string; space: string }> = [];
  let unassignedRooms: Array<{ at: { x: number; y: number }; areaM2: number }> = [];
  if (spec.spaces !== false) {
    const made = new Set(walls.map((w) => w.id));
    const level_ = asElementId(levelId);
    const rooms = onWorking(ctx, HELPER, (model) => detectRoomsFromWalls(model.elements, level_).filter((r) => r.boundary.some((b) => made.has(b.elementId))));
    const byKey = new Map(rooms.map((r) => [r.key, r] as const));
    const byId = new Map(src.spaces.map((s) => [s.globalId, s] as const));
    const match = matchShellSpaces(rooms.map((r) => ({ key: r.key, outline: r.outline })), src.spaces);
    const taken = onWorking(ctx, HELPER, (model) => {
      const out = new Set<string>();
      for (const el of Object.values(model.elements)) if (el.kind === "space" && el.levelId === level_ && el.number.trim() !== "") out.add(el.number.trim().toLowerCase());
      return out;
    });
    const spaceOfSource = new Map<string, string>();
    match.matched.forEach((m, i) => {
      const room = byKey.get(m.room);
      const linked = byId.get(m.space);
      if (!room || !linked) return;
      const id = `${prefix}-s${i + 1}`;
      const label = nameAndNumber(linked);
      const number = label.number !== "" && !taken.has(label.number.toLowerCase()) ? label.number : "";
      try {
        edit({ type: "place_space_in_walls", spaceId: id, levelId, seed: room.seed, ...(number ? { number } : {}), ...(label.name ? { name: label.name } : {}) } as Command);
      } catch (err) {
        if (!(err instanceof ScriptRunError)) throw err;
        notClosed.push({ source: m.space, name: linked.name ?? "", at: { x: round(room.seed.x), y: round(room.seed.y) }, why: refusal(err) });
        return;
      }
      if (number) taken.add(number.toLowerCase());
      edit({ type: "set_element_values", elementIds: [id], values: standIn([m.space]) } as Command);
      spaceOfSource.set(m.space, id);
      spaces.push({ id, source: m.space, name: label.name, number, areaM2: round(room.areaM2, 2), areaRatio: m.areaRatio });
    });
    for (const s of match.shared) {
      const holder = spaceOfSource.get(s.with);
      if (holder) shared.push({ source: s.space, name: byId.get(s.space)?.name ?? "", space: holder, with: s.with });
      else notClosed.push({ source: s.space, name: byId.get(s.space)?.name ?? "", at: null, why: "It shares a room with another linked room that could not be made." });
    }
    onWorking(ctx, HELPER, (model) => {
      for (const u of match.unmatched) {
        const name = byId.get(u.space)?.name ?? "";
        if (!u.at) {
          notClosed.push({ source: u.space, name, at: null, why: "The linked room has no footprint and no point, so it can't be placed. Give polygon, box or at." });
          continue;
        }
        const there = spaceAt(model.elements, level_, u.at);
        if (there) {
          covered.push({ source: u.space, name, space: there.id });
          continue;
        }
        const found = previewRoomFromWalls(model.elements, level_, u.at);
        const why = !found.ok
          ? found.message
          : `The room the walls close round it is ${round(outlineAreaMm2(found.outline) / 1e6, 1)} m², far from the linked room's ${round(byId.get(u.space)?.areaM2 ?? 0, 1)} m²: a wall between rooms is missing or was left out.`;
        notClosed.push({ source: u.space, name, at: u.at, why });
      }
    });
    unassignedRooms = match.unassignedRooms.flatMap((key) => {
      const r = byKey.get(key);
      return r ? [{ at: { x: round(r.seed.x), y: round(r.seed.y) }, areaM2: round(r.areaM2, 2) }] : [];
    });
  }

  const wallDrops: ThermalShellDrop[] = plan.droppedWalls.map((d) => ({ ...d, why: SHELL_DROP_WORDS[d.reason] }));
  openingDrops.sort((a, b) => (a.globalId < b.globalId ? -1 : a.globalId > b.globalId ? 1 : 0));
  const review: string[] = ["Stand-in geometry for loads: check wall, roof and glazing build-ups and each room's use before relying on results."];
  if (spec.spaces !== false && src.spaces.some((s) => s.holes?.length)) {
    review.push("Linked room holes are excluded when matching areas. Spaces follow the walls that close them. Verify shafts and courts before using the loads.");
  }
  if (spec.spaces !== false && src.spaces.some((s) => s.footprintSource === "hull" || s.footprintSource === "bounding_box" || !s.polygon?.length)) {
    review.push("Some linked rooms were matched using a hull, bounding box or point. Verify their room assignments and areas.");
  }
  if (plan.openEnds.length > 0) review.push(`${plan.openEnds.length} wall end${plan.openEnds.length === 1 ? " meets" : "s meet"} nothing: see openEnds.`);
  if (notClosed.length > 0) review.push(`${notClosed.length} linked room${notClosed.length === 1 ? " has" : "s have"} no space: see notClosed.`);
  if (shared.length > 0) review.push(`${shared.length} linked room${shared.length === 1 ? " shares" : "s share"} a space with another: a wall between them was left out (see shared, dropped.walls).`);
  if (unassignedRooms.length > 0) review.push(`${unassignedRooms.length} closed room${unassignedRooms.length === 1 ? " has" : "s have"} no linked room: a shaft, or an open-air court to name in outdoors (see unassignedRooms).`);

  return {
    summary: {
      level: levelId,
      linkedModelId: src.linkedModelId,
      heightMm,
      linked: { walls: src.walls.length, openings: src.openings.length, spaces: src.spaces.length },
      made: { walls: walls.length, exteriorWalls: walls.filter((w) => w.exposure === "exterior" || w.exposure === "mixed").length, openings: openings.length, spaces: spaces.length, floors: floors.length, roofs: roofs.length },
      dropped: { walls: countBy(wallDrops), openings: countBy(openingDrops) },
      mergedWalls: plan.merged.length,
      snappedEnds: plan.snapped.length,
      openEnds: plan.openEnds.length,
      notClosed: notClosed.length,
      shared: shared.length,
      unassignedRooms: unassignedRooms.length,
      floorAreaM2: round(plan.footprints.reduce((sum, o) => sum + outlineAreaMm2(o), 0) / 1e6 - plan.courts.reduce((sum, o) => sum + outlineAreaMm2(o), 0) / 1e6, 2),
      spaceAreaM2: round(spaces.reduce((sum, s) => sum + s.areaM2, 0), 2),
      review,
    },
    walls,
    openings,
    spaces,
    floors,
    roofs,
    dropped: { walls: wallDrops, openings: openingDrops },
    merged: plan.merged.map((m) => ({ wall: idOf(m.wall), sources: m.sources, how: m.how })),
    snapped: plan.snapped.map((s) => ({ wall: idOf(s.wall), end: s.end, to: idOf(s.to), moveMm: s.moveMm, join: s.join })),
    openEnds: plan.openEnds.map((e) => ({ wall: idOf(e.wall), end: e.end, at: e.at, nearestMm: e.nearestMm })),
    notClosed,
    shared,
    existing: covered,
    unassignedRooms,
  };
}

function signedMm(m: Measure | undefined, what: string): number {
  if (typeof m !== "object" || m === null || m.kind !== "length") throw new ScriptRunError(`${HELPER}: ${what} is a length, such as units.m(12).`);
  return Math.round(measureIn(m, "mm") * 1000) / 1000;
}
