import { ceilingCovers, ceilingsOfSpace, zoneBoundsOf, type BimElement, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import { measure, type Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import type { PlanPoint } from "./kit-building";
import { jsonBytes, MAX_SCRIPT_REPORT_BYTES } from "./output";
import { assemblyTypeFits, readRoomAssembly, type RoomAssemblyUnavailable, type RoomAssemblyValue } from "./room-assembly";
import { onWorkingWithTouched, sliceOf } from "./working";

export interface ZoneCeilingAssemblySpec {
  /** One exact saved native zone made from member spaces. No caller-supplied member list. */
  readonly zoneId: string;
  readonly expected?: { readonly modelId: string; readonly revision: number };
}

export interface ZoneAssemblySource {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
}

export type ZoneAssemblyFact<T> = RoomAssemblyUnavailable | { readonly status: "read"; readonly source: ZoneAssemblySource; readonly value: T };

export type ZoneCeilingAssemblyRoom =
  | {
      readonly status: "missing" | "ambiguous" | "not_checked";
      readonly roomId: string;
      readonly room?: ZoneAssemblySource;
      readonly reason: string;
      readonly ceilingCandidates?: { readonly total: number; readonly shown: readonly ZoneAssemblySource[] };
    }
  | {
      readonly status: "read_at_seed";
      readonly roomId: string;
      readonly room: ZoneAssemblySource;
      readonly level: ZoneAssemblySource;
      readonly ceiling: ZoneAssemblySource;
      readonly at: PlanPoint;
      readonly heightAboveLevel: Measure;
      readonly statedHeight: ZoneAssemblyFact<Measure>;
      readonly statementComparison: "agrees_at_seed" | "differs_at_seed" | "not_read";
      readonly ceilingType: ZoneAssemblyFact<string>;
      readonly material: ZoneAssemblyFact<string>;
      readonly layerSet: ZoneAssemblyFact<string>;
    };

export interface ZoneAssemblyComparison<T> {
  /** Known disagreement stays visible even if other members were not read. */
  readonly status: "agrees" | "disagrees" | "partial" | "not_read";
  readonly groups: readonly { readonly value: T; readonly roomIds: readonly string[] }[];
  readonly notReadRoomIds: readonly string[];
}

export type ZoneCeilingAssemblyReport =
  | { readonly status: "not_checked"; readonly message: string }
  | {
      readonly status: "reviewed";
      readonly scope: "saved_zone_member_ceiling_seed_evidence";
      readonly snapshot: { readonly modelId: string; readonly revision: number };
      readonly zone: ZoneAssemblySource & { readonly purpose: string };
      readonly rooms: readonly ZoneCeilingAssemblyRoom[];
      readonly heightAboveLevel: ZoneAssemblyComparison<Measure>;
      readonly ceilingType: ZoneAssemblyComparison<string>;
      readonly materialReference: ZoneAssemblyComparison<string>;
      readonly layerSetReference: ZoneAssemblyComparison<string>;
    };

type Elements = ModelState["elements"];
const MAX_ROOMS = 12;
const source = (e: BimElement): ZoneAssemblySource => ({ id: e.id, kind: e.kind, version: e.version });
const own = (elements: Elements, id: string): BimElement | undefined => Object.hasOwn(elements, id) ? elements[id] : undefined;
const byId = (a: ZoneAssemblySource, b: ZoneAssemblySource): number => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const quantizedHeight = (value: Measure): number => Math.round(value.value * 1_000_000);
const notChecked = (message: string): ZoneCeilingAssemblyReport => ({ status: "not_checked", message });

function pinnedFact<T>(elements: Elements, fact: RoomAssemblyValue<T> | RoomAssemblyUnavailable): ZoneAssemblyFact<T> {
  if (fact.status !== "read") return fact;
  const owner = own(elements, fact.sourceId);
  return owner ? { status: "read", source: source(owner), value: fact.value }
    : { status: "missing", sourceId: fact.sourceId, reason: "The authored value's native source record is missing." };
}

function readRoom(elements: Elements, id: ElementId): ZoneCeilingAssemblyRoom {
  const room = own(elements, id);
  if (!room) return { status: "missing", roomId: id, reason: "The saved zone names a room that is missing from this native model." };
  if (room.kind !== "space") return { status: "not_checked", roomId: id, reason: "The saved zone member ID does not name a native space." };
  const pin = source(room);
  const no = (reason: string): ZoneCeilingAssemblyRoom => ({ status: "not_checked", roomId: id, room: pin, reason });
  if (room.bounds.kind !== "bounded" || room.bounds.open || !room.levelId || room.bounds.levelId !== room.levelId ||
      (room.origin.kind === "detected" && !room.origin.accepted)) return no("This room has no accepted closed wall boundary with a saved probe point.");
  const level = own(elements, room.levelId);
  if (level?.kind !== "level" || !Number.isFinite(level.elevationMm)) return no("The native room level is not readable.");
  const { seed } = room.bounds;
  if (!Number.isFinite(seed.x) || !Number.isFinite(seed.y)) return no("The saved room probe is not readable.");
  const hosted = ceilingsOfSpace(elements, room.id).filter((c) => c.spaceId === room.id);
  if (!hosted.length) return { status: "missing", roomId: id, room: pin, reason: "No native ceiling names this space as its host." };
  const atSeed = hosted.filter((c) => c.levelId === level.id && ceilingCovers(c, seed));
  const [ceiling] = atSeed;
  if (!ceiling) return no("None of the authored hosted ceilings covers the saved room probe on its level.");
  if (atSeed.length > 1) return { status: "ambiguous", roomId: id, room: pin, reason: "More than one authored hosted ceiling covers the saved room probe.",
    ceilingCandidates: { total: atSeed.length, shown: atSeed.map(source).sort(byId).slice(0, 5) } };
  const point = { x: measure("length", seed.x, "mm"), y: measure("length", seed.y, "mm") };
  const found = readRoomAssembly(elements, { spaceId: id, at: point, ceilingId: ceiling.id }, seed, true);
  if (found.status !== "read_at_point") return no(found.reason);
  if (found.ceiling.status !== "measured") return no(found.ceiling.reason);
  const height = measure("length", Math.round((found.ceiling.elevation.value - found.levelDatum.value.value) * 1_000_000) / 1000, "mm");
  const statement = pinnedFact(elements, found.statedCeilingHeight);
  const type = ceiling.typeId ? own(elements, ceiling.typeId) : undefined;
  const ceilingType: ZoneAssemblyFact<string> = !ceiling.typeId ? { status: "not_stored", sourceId: ceiling.id, reason: "This ceiling has no authored type reference." }
    : assemblyTypeFits(type, "ceiling") ? { status: "read", source: source(type), value: type.id }
      : { status: type ? "not_checked" : "missing", sourceId: ceiling.typeId, reason: "The authored ceiling type's native definition is not readable." };
  return {
    status: "read_at_seed", roomId: id, room: pin, level: source(level), ceiling: source(ceiling), at: point, heightAboveLevel: height,
    statedHeight: statement, statementComparison: statement.status !== "read" ? "not_read"
      : quantizedHeight(statement.value) === quantizedHeight(height) ? "agrees_at_seed" : "differs_at_seed",
    ceilingType, material: pinnedFact(elements, found.ceiling.material), layerSet: pinnedFact(elements, found.ceiling.layerSet),
  };
}

type MeasuredRoom = Extract<ZoneCeilingAssemblyRoom, { status: "read_at_seed" }>;
function compare<T>(rooms: readonly ZoneCeilingAssemblyRoom[], valueOf: (room: MeasuredRoom) => T | undefined,
  keyOf: (value: T) => string | number): ZoneAssemblyComparison<T> {
  const groups = new Map<string | number, { value: T; roomIds: string[] }>();
  const notReadRoomIds: string[] = [];
  for (const room of rooms) {
    const value = room.status === "read_at_seed" ? valueOf(room) : undefined;
    if (value === undefined) { notReadRoomIds.push(room.roomId); continue; }
    const key = keyOf(value), group = groups.get(key);
    if (group) group.roomIds.push(room.roomId);
    else groups.set(key, { value, roomIds: [room.roomId] });
  }
  return { status: groups.size > 1 ? "disagrees" : groups.size === 0 ? "not_read" : notReadRoomIds.length ? "partial" : "agrees",
    groups: [...groups.values()], notReadRoomIds };
}
const authored = (fact: ZoneAssemblyFact<string>): string | undefined => fact.status === "read" ? fact.value : undefined;

/** Exact saved zone membership and existing ceiling hosts. No slab, finish or assembly equivalence is inferred. */
export function zoneCeilingAssembly(ctx: ScriptContext, spec: ZoneCeilingAssemblySpec): ZoneCeilingAssemblyReport {
  if (sliceOf(ctx)?.complete !== true) return notChecked("Read the complete saved model before reviewing native zone membership and hosted ceiling sources.");
  return onWorkingWithTouched(ctx, "building.zoneCeilingAssembly", (model, touched): ZoneCeilingAssemblyReport => {
    if (touched.length) return notChecked("Review the saved zone before proposing other edits in the script.");
    if (spec.expected && (model.modelId !== spec.expected.modelId || model.revision !== spec.expected.revision)) return notChecked("The saved model or revision changed. Select the zone again.");
    if (typeof spec.zoneId !== "string" || !spec.zoneId || spec.zoneId.length > 160 || spec.zoneId.trim() !== spec.zoneId) return notChecked("Use one exact native zone ID.");
    const zone = own(model.elements, spec.zoneId);
    if (zone?.kind !== "zone") return notChecked("That ID does not name a saved native zone.");
    const bounds = zoneBoundsOf(zone);
    if (bounds.kind !== "spaces" || !bounds.spaceIds.length || bounds.spaceIds.length > MAX_ROOMS || new Set(bounds.spaceIds).size !== bounds.spaceIds.length) {
      return notChecked(`Choose a saved zone with 1 to ${MAX_ROOMS} distinct explicit member spaces. Outlined and derived zones are not checked.`);
    }
    const rooms = [...bounds.spaceIds].sort().map((id) => readRoom(model.elements, id));
    const report: ZoneCeilingAssemblyReport = {
      status: "reviewed", scope: "saved_zone_member_ceiling_seed_evidence", snapshot: { modelId: model.modelId, revision: model.revision },
      zone: { ...source(zone), purpose: zone.purpose }, rooms,
      heightAboveLevel: compare(rooms, (room) => room.heightAboveLevel, quantizedHeight),
      ceilingType: compare(rooms, (room) => authored(room.ceilingType), (id) => id),
      materialReference: compare(rooms, (room) => authored(room.material), (id) => id),
      layerSetReference: compare(rooms, (room) => authored(room.layerSet), (id) => id),
    };
    return jsonBytes(report) <= MAX_SCRIPT_REPORT_BYTES - 1024 ? report : notChecked("This zone has too much source evidence for one report. Choose a smaller saved zone.");
  });
}
