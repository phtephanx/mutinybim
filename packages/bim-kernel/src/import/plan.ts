import { meshFileId, meshFileInfoOf, meshFileRecord, type MeshFileInfo } from "../part-model/mesh-file";
import { fromSI } from "@permitzip/bim-units";
import { distanceToOutline, dot, sub } from "../geometry";
import { lengthText, unitSystemOf, type UnitSystem } from "../display-units";
import { lineJoinsOf, type LineJoins } from "../joins/solve";
import { activeClassRegistry } from "../registry";
import type { ObjectClass, Registry } from "../registry/types";
import { fieldProviderRegistry } from "../fields/providers";
import { withPackParameters } from "../fields/pack-parameters";
import { activePackSet, withModelStatePacks } from "../packs/scope";
import { elementsOfKind } from "../store";
import { elementClass } from "../categories/element";
import { GLOBAL_PARTITION } from "../partition";
import type { BimElement, ElementId, IfcKeptSet, IfcKeptSetEntry, Level, ModelState, ParamValue, Vec2 } from "../types";
import { IFC_SET_KIND, ifcSetRecord, keptSetKey, withKeptSets } from "./kept-sets";
import { IFC_IMPORT_RULE_POINT, type ImportGroupContext, type ImportRuleContext, type ImportRuleDef, type ImportWrittenValue } from "./rule-point";
import { reverseClassMap } from "./reverse-map";
import { joinRuns, partConnectorAt } from "./joins";
import { closeLinks } from "./links";
import { hostFinder } from "./host-from-shape";
import { importElementId, importedAngledWalls, importedPartPortId, importedUnclassedBoxes, importedUnnamedValues } from "./rules";
import { unnamedValuesNote } from "./values";
import { evidenceText, IMPORT_OBJECT_EVIDENCE_PER_OUTCOME, recordImportObjectEvidence } from "./object-evidence";
import { openingFieldProbes, wallFieldProbes } from "./field-evidence";
import { namesCatalogueSection } from "../elements/member-catalogue";
import { ImportLayerPlanner } from "./material-layers";
import type { IfcImportPlan, IfcImportReport, ImportClassLine, ImportFieldProbe, ImportGroup, ImportJoin, ImportObjectEvidenceRow, ImportPipeSlopeReviewRow, ImportPort, ImportProduct, ImportSource } from "./types";

/**
 * Plan an import (round 9 I9): every product of a linked model asks the
 * reverse class map for its class and that class's rule; what converts
 * becomes new records carrying `provenance`, what doesn't stays on the
 * linked model with its reason. The joins the file states between converted
 * records are then made on both sides (`joins.ts`), and the ones that can't
 * be are listed in the report. The file's groups then ask the same map for
 * their class and its rule, so a group's rule can name what its members
 * became; a group that isn't brought in is named in the report. Pure: reads `model` (Main's head, for levels
 * and ids) and the pack set bound to it, writes nothing. The model server
 * lands the plan on a new branch (`import_elements`).
 */

export interface PlanImportOptions {
  /** Main's head: its levels are matched to the file's storeys, and no new id may collide with one of its elements. */
  readonly model: ModelState;
  /** The linked model (reference) the storeys belong to, for new levels' `source`. */
  readonly referenceId: string;
  /** Short key for element ids (`imp.<key>.<GlobalId>`); the source version's id prefix. */
  readonly sourceKey: string;
  /** Keep every linked source reason for an exhaustive audit. Ordinary proposals keep the bounded receipt. */
  readonly collectLinkedReasons?: boolean;
  /** Exact source-group GlobalIds whose stated system slope criteria were independently reviewed for this import. */
  readonly reviewedPipeSlopeGroups?: readonly string[];
  /** Part disciplines that the destination peers cannot store, with the reason to report. */
  readonly blockedPartDisciplines?: ReadonlyMap<string, string>;
  /**
   * The caller can keep mesh files (`part-model/mesh-file.ts`): a product whose shape is a free-form mesh may then
   * convert, its file handed back in `IfcImportPlan.meshFiles` to store before the records land. Absent: such a
   * product stays linked, saying there is nowhere to keep its file.
   */
  readonly meshFiles?: boolean;
  /** Override the classes (tests); default: the model's set's registry. */
  readonly registry?: Registry;
  /** Override the rules (tests); default: the model's set's `kernel.ifc_import_rule` rows. */
  readonly rules?: readonly ImportRuleDef[];
}

const LEVEL_MATCH_MM = 50;
/** A storey this far or more from the level it matched gets a report note: what stands on it sits off that level. */
const LEVEL_OFFSET_NOTE_MM = 1;
/** Group names a report note spells out before "and N more". */
const GROUP_NAMES_SHOWN = 5;
/** A group name longer than this is cut short in the note, so one name can't fill the report. */
const GROUP_NAME_MAX = 80;
const PIPE_SLOPE_GROUPS_SHOWN = 32;

/** "2 walls", "1 air terminal", "1 floor or slab": the label's nouns counted (registry labels are mostly plural, some singular). */
function plural(n: number, label: string): string {
  const one = (w: string) => (w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
  const many = (w: string) => (w.endsWith("s") ? w : `${w}s`);
  const nouns = label.toLowerCase().split(" and ");
  if (nouns.length > 1) return `${n} ${n === 1 ? nouns.map((p) => p.split(" ").map((w, i, a) => (i === a.length - 1 ? one(w) : w)).join(" ")).join(" or ") : nouns.join(" and ")}`;
  const words = (nouns[0] ?? "").split(" ");
  return `${n} ${words.map((w, i) => (i === words.length - 1 ? (n === 1 ? one(w) : many(w)) : w)).join(" ")}`;
}

/** "IfcCurtainWall" → "Curtain walls". */
function entityWords(entity: string): string {
  const words = entity.replace(/^Ifc/i, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const text = words.charAt(0).toUpperCase() + words.slice(1);
  return text.endsWith("s") ? text : `${text}s`;
}

function list(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * A rule's records with the product's own record (the last) naming `classId`
 * when recognition alone wouldn't give it that class and the file says it is
 * that class; and the class the record lands as. A rule writes a class only
 * for classes a library adds, so a built-in subclass that has no recognition
 * rule of its own, or one recognised from a value the file doesn't carry,
 * would land as its parent. But a subclass can share its parent's IFC home,
 * the entity with a predefined type other tools write for any of them, and
 * would then take every one. So the class is written only when the file
 * names it on the product (a MutinyBIM export does), or the product carries
 * a value only that class has. Otherwise the record lands as the class
 * recognition gives it. The record is recognised with the type and system it
 * names, from these records or the plan.
 */
function namedClass(records: readonly BimElement[], classId: string, product: ImportProduct, registry: Registry, planned: (id: ElementId) => BimElement | undefined): { readonly records: readonly BimElement[]; readonly landsAs: string } {
  const own = records[records.length - 1];
  if (!own || ("classId" in own && typeof own.classId === "string")) return { records, landsAs: classId };
  const near: Record<string, BimElement> = {};
  for (const key of ["typeId", "systemId"] as const) {
    const id: unknown = key in own ? (own as unknown as Record<string, unknown>)[key] : undefined;
    if (typeof id !== "string") continue;
    const hit = records.find((r) => r.id === id) ?? planned(id as ElementId);
    if (hit) near[id] = hit;
  }
  const recognised = elementClass(near, own);
  if (recognised === classId) return { records, landsAs: classId };
  if (!saysClass(product, "values" in own ? own.values : undefined, classId, recognised, registry)) return { records, landsAs: recognised ?? classId };
  return { records: [...records.slice(0, -1), { ...own, classId } as BimElement], landsAs: classId };
}

/** Whether the file says a product is `classId` rather than `recognised`: it names the class, or `values` (its record's) holds a value only that class has. */
function saysClass(product: ImportProduct, values: unknown, classId: string, recognised: string | null, registry: Registry): boolean {
  return product.statedClassId === classId || carriesOwnValue(values, classId, recognised, registry);
}

/** Whether a record's values hold one for a field the class has and the class it is recognised as doesn't. */
function carriesOwnValue(values: unknown, classId: string, recognised: string | null, registry: Registry): boolean {
  if (typeof values !== "object" || values === null) return false;
  const fields = withPackParameters(registry);
  const theirs = new Set(recognised ? fields.fieldsFor(recognised).map((f) => f.key) : []);
  return fields.fieldsFor(classId).some((f) => f.key !== undefined && !theirs.has(f.key) && f.key in values);
}

/** Why a product stays linked when another object in the file has its GlobalId. */
function sameIdReason(globalId: string): string {
  return `another object in the file has the same GlobalId (${globalId}), so neither can be told apart`;
}

/** Why a product or group stays linked when a record its rule makes would take an id already used. */
function clashReason(id: string): string {
  return `a record made from it would have the id ${id}, which another object already has`;
}

export function planIfcImport(source: ImportSource, opts: PlanImportOptions): IfcImportPlan {
  return withModelStatePacks(opts.model, () => planInScope(source, opts));
}

function planInScope(source: ImportSource, opts: PlanImportOptions): IfcImportPlan {
  const registry = opts.registry ?? activeClassRegistry();
  const rules = opts.rules ?? activePackSet().items(IFC_IMPORT_RULE_POINT);
  const map = reverseClassMap(registry, rules);
  const records: BimElement[] = [];
  const byId = new Map<string, BimElement>();
  const converted = new Map<string, ElementId>();
  const convertedRows: Extract<ImportObjectEvidenceRow, { outcome: "converted" }>[] | undefined = source.unreadableObjects ? [] : undefined;
  const linkedRows: Extract<ImportObjectEvidenceRow, { outcome: "linked" }>[] | undefined = source.unreadableObjects ? [] : undefined;
  const fieldProbes = source.unreadableObjects ? new Map<ElementId, readonly ImportFieldProbe[]>() : undefined;
  const linked = opts.collectLinkedReasons ? new Map<string, string>() : undefined;
  const linkedEvidence = (product: ImportProduct, reason: string): void => {
    if (linked && !linked.has(product.sourceId)) linked.set(product.sourceId, reason);
    if (linkedRows && linkedRows.length < IMPORT_OBJECT_EVIDENCE_PER_OUTCOME) recordImportObjectEvidence(linkedRows, product, { outcome: "linked", reason });
  };
  const notes = new Set<string>();
  const shared = new Map<string, BimElement | string>();
  const exists = (id: ElementId) => byId.has(id) || opts.model.elements[id] !== undefined;
  /** The first of a rule's records whose id is already planned or in the model, or repeated among them. */
  const takenId = (made: readonly BimElement[]): ElementId | null => {
    const ids = new Set<string>();
    for (const r of made) {
      if (exists(r.id) || ids.has(r.id)) return r.id;
      ids.add(r.id);
    }
    return null;
  };
  /** Source ids a planned record says it came from (a product's, a group's). */
  const sourced = new Set<string>();
  // A GlobalId the file gives to more than one storey or product: no link, host or record can say which one it means.
  const seenIds = new Set<string>();
  const sharedIds = new Set<string>();
  const sharedStoreys = new Set<string>();
  for (const storey of source.storeys) {
    if (seenIds.has(storey.sourceId)) sharedStoreys.add(storey.sourceId);
    seenIds.add(storey.sourceId);
  }
  for (const id of [...sharedStoreys]) sharedIds.add(id);
  for (const product of source.products) {
    if (seenIds.has(product.sourceId)) sharedIds.add(product.sourceId);
    seenIds.add(product.sourceId);
  }
  // Mesh files the converted parts name, by digest: one record each (unless the model has it), the bytes for the caller.
  const meshFiles = new Map<string, Uint8Array>();
  const meshFile = (file: { readonly info: MeshFileInfo; readonly bytes: Uint8Array }): string | null => {
    const id = meshFileId(file.info.digest);
    if (!meshFiles.has(file.info.digest)) {
      const have = opts.model.elements[id];
      if (have && meshFileInfoOf(have)?.digest !== file.info.digest) return "its mesh file's record id is taken by another record";
      // Named and written by its content alone, with no import's provenance: two imports (two linked files, two
      // branches) that share a shape add the very same record, so their merge has nothing to settle.
      if (!have) push(meshFileRecord(file.info, GLOBAL_PARTITION));
      meshFiles.set(file.info.digest, file.bytes);
    }
    return null;
  };
  const push = (r: BimElement) => {
    if (exists(r.id)) throw new Error(`[bim-kernel/import] the planned id ${r.id} is already used; the import key must be unique per source`);
    records.push(r);
    byId.set(r.id, r);
    const from = "provenance" in r ? r.provenance?.ifcGlobalId : undefined;
    if (from) sourced.add(from);
  };
  // Where each planned record is, worked out on the first replacement (a file with no joins never builds it).
  let placeOf: Map<string, number> | null = null;
  /** A planned record with a link added or taken off, in the place of the one with its id. */
  const replace = (r: BimElement) => {
    placeOf ??= new Map(records.map((have, i) => [have.id, i]));
    const at = placeOf.get(r.id);
    if (at === undefined) throw new Error(`[bim-kernel/import] ${r.id} isn't a planned record, so it can't be replaced`);
    records[at] = r;
    byId.set(r.id, r);
  };

  // Levels: the file's storeys matched to Main's levels (by the storey they came from, then name, then height), new ones made.
  const levels = elementsOfKind(opts.model.elements, "level");
  const storeyLevel = new Map<string, Level>();
  const levelsAdded: string[] = [];
  const levelName = (name: string) => name.trim().toLowerCase();
  const taken = new Set<string>();
  const nextSuffix = new Map<string, number>();
  const firstBySource = new Map<string, Level>();
  const firstByName = new Map<string, Level>();
  const heightBuckets = new Map<number, number[]>();
  const bucketOf = (mm: number) => Math.floor(mm / LEVEL_MATCH_MM);
  const indexLevel = (level: Level, index: number, named: boolean) => {
    const name = levelName(level.name);
    taken.add(name);
    if (named && !firstByName.has(name)) firstByName.set(name, level);
    if (level.source && !firstBySource.has(level.source.storeyId)) firstBySource.set(level.source.storeyId, level);
    const bucket = bucketOf(level.elevationMm);
    const entries = heightBuckets.get(bucket);
    if (entries) entries.push(index);
    else heightBuckets.set(bucket, [index]);
  };
  levels.forEach((level, index) => indexLevel(level, index, true));
  const bySourceId = new Map(source.storeys.map((s) => [s.sourceId, s]));
  const sourceDatums = new Map<string, { bottom: number; top: number; assigned: Map<ElementId, number> }>();
  for (const storey of source.storeys) {
    const key = levelName(storey.name);
    const datum = sourceDatums.get(key);
    if (!datum) sourceDatums.set(key, { bottom: storey.elevationMm, top: storey.elevationMm, assigned: new Map() });
    else {
      datum.bottom = Math.min(datum.bottom, storey.elevationMm);
      datum.top = Math.max(datum.top, storey.elevationMm);
    }
  }
  for (const storey of [...source.storeys].sort((a, b) => a.elevationMm - b.elevationMm)) {
    // A second storey with the same GlobalId: what stands on either stays linked (below), so it needs no level.
    if (sharedStoreys.has(storey.sourceId) && storeyLevel.has(storey.sourceId)) continue;
    const key = levelName(storey.name);
    const datum = sourceDatums.get(key);
    // Name alone cannot identify the floor when a source has repeated names
    // at distinct elevations, such as Ground in two buildings on a hillside.
    const distinctDatums = datum !== undefined && datum.top - datum.bottom > LEVEL_MATCH_MM;
    const distance = (level: Level) => Math.abs(level.elevationMm - storey.elevationMm);
    const atHeight = (level: Level): boolean => {
      if (distance(level) > LEVEL_MATCH_MM) return false;
      if (!distinctDatums) return true;
      const assigned = datum.assigned.get(level.id);
      const exact = level.source ? bySourceId.get(level.source.storeyId) : undefined;
      // Tolerance windows around two distinct datums can overlap. Don't
      // use one level twice in that overlap, nor take a later exact match.
      return (assigned === undefined || storey.elevationMm - assigned <= LEVEL_MATCH_MM) &&
        (!exact || levelName(exact.name) !== key || Math.abs(storey.elevationMm - exact.elevationMm) <= LEVEL_MATCH_MM);
    };
    const matchByHeight = () => {
      // Only this bucket and its neighbours can be within tolerance. Ordinary
      // matches keep the model's original order even across bucket boundaries.
      const centre = bucketOf(storey.elevationMm);
      let best: Level | undefined;
      let first = Infinity;
      for (const bucket of [centre - 1, centre, centre + 1]) {
        for (const index of heightBuckets.get(bucket) ?? []) {
          const level = levels[index];
          if (!level || !atHeight(level)) continue;
          if (!distinctDatums) {
            if (index < first) {
              first = index;
              best = level;
            }
            break;
          }
          if (best) {
            const order = distance(level) - distance(best) ||
              Number(levelName(best.name) === key) - Number(levelName(level.name) === key);
            if (order > 0 || (order === 0 && level.id >= best.id)) continue;
          }
          best = level;
        }
      }
      return best;
    };
    const match =
      firstBySource.get(storey.sourceId) ??
      (distinctDatums ? undefined : firstByName.get(key)) ??
      matchByHeight();
    if (match) {
      storeyLevel.set(storey.sourceId, match);
      if (datum && !datum.assigned.has(match.id)) datum.assigned.set(match.id, storey.elevationMm);
      // Everything on the storey keeps the file's heights, so a level at another height puts that difference on all of it.
      const off = storey.elevationMm - match.elevationMm;
      if (Math.abs(off) >= LEVEL_OFFSET_NOTE_MM) notes.add(`Level "${match.name}" is at ${lengthText(match.elevationMm)} here but ${lengthText(storey.elevationMm)} in the file, so everything on it came in ${lengthText(Math.abs(off))} ${off > 0 ? "above" : "below"} the level, where the file has it; check the level's height`);
      continue;
    }
    const baseName = storey.name.trim() || `Level at ${Math.round(storey.elevationMm)} mm`;
    const baseKey = levelName(baseName);
    let name = baseName;
    // A generated label must never claim another incoming storey's real name,
    // even when that storey comes later in elevation order.
    if (taken.has(baseKey) || (key !== baseKey && sourceDatums.has(baseKey))) {
      const label = source.label.trim().slice(0, 96);
      let occurrence = nextSuffix.get(baseKey) ?? 1;
      do {
        const suffix = ` (${label})${occurrence === 1 ? "" : ` ${occurrence}`}`;
        name = `${baseName.slice(0, 120 - suffix.length)}${suffix}`;
        occurrence++;
      } while (taken.has(levelName(name)) || sourceDatums.has(levelName(name)));
      nextSuffix.set(baseKey, occurrence);
    }
    const level: Level = {
      id: importElementId(opts.sourceKey, storey.sourceId),
      kind: "level",
      version: 0,
      authoredRev: {},
      name,
      elevationMm: Math.round(storey.elevationMm * 10) / 10,
      source: { referenceId: opts.referenceId, storeyId: storey.sourceId, storeyName: storey.name },
    };
    push(level);
    storeyLevel.set(storey.sourceId, level);
    datum?.assigned.set(level.id, storey.elevationMm);
    indexLevel(level, levels.length, levelName(name) === key);
    levels.push(level);
    levelsAdded.push(name);
  }
  const byElevation = [...levels].sort((a, b) => a.elevationMm - b.elevationMm);
  const levelFor = (p: ImportProduct): Level | null => {
    const direct = p.storeyId ? storeyLevel.get(p.storeyId) : undefined;
    if (direct) return direct;
    const z = p.geometry.bounds?.min.z;
    if (z === undefined) return null;
    // Upper bound keeps the last level at a tied height, as in the ordered scan.
    let lo = 0;
    let hi = byElevation.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if ((byElevation[mid] as Level).elevationMm <= z + LEVEL_MATCH_MM) lo = mid + 1;
      else hi = mid;
    }
    return byElevation[Math.max(0, lo - 1)] ?? null;
  };

  const reviewedPipeSlopeGroups = new Set(opts.reviewedPipeSlopeGroups);
  const slopeReviewGroups: ImportPipeSlopeReviewRow[] = [];
  let slopeGroupCount = 0;
  let withheldSlopeGroupCount = 0;
  const groups = new Map<string, ImportGroup>(source.groups.map((g) => {
    if (!g.stated?.pipeSlopeBands) return [g.sourceId, g];
    const selected = reviewedPipeSlopeGroups.has(g.sourceId);
    slopeGroupCount++;
    if (slopeReviewGroups.length < PIPE_SLOPE_GROUPS_SHOWN) slopeReviewGroups.push({
      sourceGroupId: g.sourceId,
      name: (g.name?.trim() || "Unnamed system").slice(0, GROUP_NAME_MAX),
      bands: g.stated.pipeSlopeBands,
      status: selected ? "not_planned" : "not_reviewed",
    });
    if (selected) return [g.sourceId, g];
    withheldSlopeGroupCount++;
    return [g.sourceId, { ...g, stated: { systemKind: g.stated.systemKind, classId: g.stated.classId } }];
  }));
  if (withheldSlopeGroupCount > 0) notes.add(`Reviewed slope criteria not supplied for ${withheldSlopeGroupCount} file system(s). Destination slope rules still apply.`);
  // Products by their type, read once on the first rule that asks (a file whose rules never ask doesn't build it).
  let byType: Map<string, ImportProduct[]> | null = null;
  const alone = new WeakMap<ImportProduct, readonly ImportProduct[]>();
  const sameType = (product: ImportProduct): readonly ImportProduct[] => {
    if (!product.typeId) {
      let only = alone.get(product);
      if (!only) alone.set(product, (only = [product]));
      return only;
    }
    if (!byType) {
      byType = new Map();
      for (const p of source.products) {
        if (!p.typeId) continue;
        const list = byType.get(p.typeId);
        if (list) list.push(p);
        else byType.set(p.typeId, [p]);
      }
    }
    return byType.get(product.typeId) ?? [product];
  };
  // Connection points by id, read once on the first join asked for (a file with no joins never builds it).
  let pointOwners: Map<string, ImportJoin> | null = null;
  const joinedTo = (port: ImportPort): readonly ImportJoin[] => {
    if (port.connectedTo.length === 0) return [];
    if (!pointOwners) {
      pointOwners = new Map();
      for (const product of source.products) for (const own of product.ports) pointOwners.set(own.id, { product, port: own });
    }
    const owners = pointOwners;
    return port.connectedTo.flatMap((id) => {
      const far = owners.get(id);
      if (!far) return [];
      // A part's connectors have ids of their own: match by source port id first (handles co-located ports), falling back to position for add-on part rules.
      const record = convertedRecord(far.product.sourceId);
      if (record?.kind !== "part") return [far];
      const known = importedPartPortId(joinedTo, far.product.sourceId, far.port.id);
      if (known !== undefined) return [{ ...far, connector: known }];
      const type = planned(record.typeId);
      const level = planned(record.levelId);
      const at = far.port.position;
      const found = at && type?.kind === "part_type" ? partConnectorAt(record, type, level?.kind === "level" ? level.elevationMm : 0, at, opts.model.settings.connectorToleranceMm) : null;
      return [{ ...far, connector: found?.connector.id ?? null }];
    });
  };
  /** A record of the plan as it stands, or one the model already has (a level a storey matched). */
  const planned = (id: ElementId): BimElement | undefined => byId.get(id) ?? opts.model.elements[id];
  const convertedRecord = (sourceId: string): BimElement | null => {
    const id = converted.get(sourceId);
    return id ? (byId.get(id) ?? null) : null;
  };
  const note = (text: string) => {
    if (notes.size < 200) notes.add(text);
  };
  // Material layer build-ups, landed on the walls, slabs and roofs they belong to (`material-layers.ts`).
  const units = unitSystemOf(opts.model);
  const layerPlanner = new ImportLayerPlanner({ elements: opts.model.elements, planned: (id) => byId.get(id), records: () => records, push, units });
  const lines =new Map<string, { classId: string | null; label: string; converted: number; linked: Map<string, number> }>();
  const line = (key: string, classId: string | null, label: string) => {
    let l = lines.get(key);
    if (!l) {
      l = { classId, label, converted: 0, linked: new Map() };
      lines.set(key, l);
    }
    return l;
  };
  const stay = (key: string, classId: string | null, label: string, reason: string, count = 1) => {
    const l = line(key, classId, label);
    l.linked.set(reason, (l.linked.get(reason) ?? 0) + count);
  };

  const depthFills = new Map<string, ImportProduct[]>();
  const chosen: Array<{ product: ImportProduct; choice: Extract<ReturnType<typeof map.choose>, { ok: true }>["choice"] }> = [];
  // Parts no class takes on their own (a stair's flights): they come in with their whole, or stay with the reason given here.
  const partIds = new Set(source.products.flatMap((p) => p.parts ?? []));
  const unhomed: Array<{ product: ImportProduct; leave: () => void }> = [];
  for (const product of source.products) {
    const answer = map.choose(product);
    const sameId = sharedIds.has(product.sourceId) ? sameIdReason(product.sourceId)
      : product.storeyId && sharedStoreys.has(product.storeyId) ? `the storey it is on has the same GlobalId (${product.storeyId}) as another storey, so which one it is on can't be told`
      : null;
    // A reader may recover a shape in a substitute frame. Even rules that only need
    // its bounds must not use those coordinates as the product's world position.
    const blocked = sameId ?? (product.placement === null ? product.geometry.unread ?? "its placement couldn't be read" : null);
    if (blocked) {
      const cls = answer.ok ? answer.choice.cls : answer.cls;
      stay(cls?.id ?? product.entity, cls?.id ?? null, cls?.label ?? entityWords(product.entity), blocked);
      linkedEvidence(product, blocked);
      continue;
    }
    if (answer.ok) {
      chosen.push({ product, choice: answer.choice });
      // A host cannot convert as a solid when its displaced fill has no reproducible cut.
      if (product.hostId && typeof answer.choice.options.fillDepthField === "string") {
        const fills = depthFills.get(product.hostId);
        if (fills) fills.push(product);
        else depthFills.set(product.hostId, [product]);
      }
      continue;
    }
    const leave = () => {
      stay(answer.cls?.id ?? product.entity, answer.cls?.id ?? null, answer.cls?.label ?? entityWords(product.entity), answer.reason);
      linkedEvidence(product, answer.reason);
    };
    if (partIds.has(product.sourceId)) unhomed.push({ product, leave });
    else leave();
  }
  // A product's parts (a roof's slabs) go after it, so they can come in with it.
  const wholeOrder = new Map<string, number>();
  for (const c of chosen) for (const part of c.product.parts ?? []) wholeOrder.set(part, c.choice.rule.order ?? 10);
  const orderOf = (c: (typeof chosen)[number]): readonly [number, number] => {
    const whole = wholeOrder.get(c.product.sourceId);
    return whole === undefined ? [c.choice.rule.order ?? 10, 0] : [Math.max(c.choice.rule.order ?? 10, whole), 1];
  };
  chosen.sort((a, b) => {
    const [ao, ap] = orderOf(a);
    const [bo, bp] = orderOf(b);
    return ao - bo || ap - bp;
  });
  // A repeated GlobalId names no single product. Neither a product nor a
  // group rule should get whichever object happened to come last in the file.
  let productsById: Map<string, ImportProduct> | null = null;
  const productOf = (sourceId: string): ImportProduct | null => {
    if (sharedIds.has(sourceId)) return null;
    productsById ??= new Map(source.products.map((p) => [p.sourceId, p]));
    return productsById.get(sourceId) ?? null;
  };
  // Doors and windows the file doesn't link to a wall are put in the one wall they sit inside; counted for the report.
  const hostOf = hostFinder(
    chosen.flatMap((c) => (c.choice.rule.forKinds?.includes("wall") ? [c.product] : [])),
    levelFor,
    convertedRecord,
    chosen.flatMap((c) => (c.choice.rule.forKinds?.includes("opening") ? [c.product] : [])),
  );
  const hostedByShape = new Set<string>();
  // The doors and windows in each wall, by the file's link or else by where they are: a wall written as pieces
  // converts only when its gaps are these (`kernel.wall`). Read once, before any wall converts.
  let inWall: Map<string, ImportProduct[]> | null = null;
  const openingsIn = (w: ImportProduct): readonly ImportProduct[] => {
    if (!inWall) {
      const found = new Map<string, ImportProduct[]>();
      for (const { product, choice } of chosen) {
        if (!choice.rule.forKinds?.includes("opening")) continue;
        const at = product.hostId ? null : hostOf(product);
        // One standing in a cavity in front of a wall names no wall: counted among a wall's pieces' gaps it would be
        // one too many, and the wall (and its door) would stay linked.
        const host = product.hostId ?? (at && ("wall" in at ? at.sourceId : at.linked));
        if (host) found.set(host, [...(found.get(host) ?? []), product]);
      }
      inWall = found;
    }
    return inWall.get(w.sourceId) ?? [];
  };
  const hostFromShape = (p: ImportProduct) => {
    const found = hostOf(p);
    if ("wall" in found) hostedByShape.add(p.sourceId);
    return found;
  };

  // Parts a product came in with (a roof's slabs), by the part's id: the product's id.
  const cameWith = new Map<string, string>();
  for (const { product, choice } of chosen) {
    const { cls } = choice;
    const whole = cameWith.get(product.sourceId);
    if (whole !== undefined) {
      // Its record is the one its whole made for it, or else the whole's: it isn't converted a second time.
      const ownId = importElementId(opts.sourceKey, product.sourceId);
      const id = byId.has(ownId) ? ownId : converted.get(whole);
      if (id) converted.set(product.sourceId, id);
      if (id && convertedRows && convertedRows.length < IMPORT_OBJECT_EVIDENCE_PER_OUTCOME) recordImportObjectEvidence(convertedRows, product, { outcome: "converted", elementId: id, classLabel: evidenceText(cls.label, 120) });
      line(cls.id, cls.id, cls.label).converted += 1;
      continue;
    }
    // A part rule can reserve a shared type. Refuse before that happens if no instance could land.
    const blocked = choice.rule.id === "kernel.part" && opts.blockedPartDisciplines?.get(cls.discipline);
    if (blocked) {
      stay(cls.id, cls.id, cls.label, blocked);
      linkedEvidence(product, blocked);
      continue;
    }
    const ctx: ImportRuleContext = {
      units,
      cls,
      fields: choice.fields,
      options: choice.options,
      idFor: (sourceId, suffix) => importElementId(opts.sourceKey, sourceId, suffix),
      level: levelFor,
      levelForStorey: (id) => storeyLevel.get(id) ?? null,
      levelAt: (z, withinMm) => byElevation.reduce<Level | null>((best, l) => {
        const off = Math.abs(l.elevationMm - z);
        return off <= withinMm && (!best || off < Math.abs(best.elevationMm - z)) ? l : best;
      }, null),
      partition: (level) => ({ level: level.name, zone: "Z1", discipline: cls.discipline }),
      converted: convertedRecord,
      product: productOf,
      joinedTo,
      sameType,
      group: (sourceId) => groups.get(sourceId) ?? null,
      shared: <T extends BimElement>(key: string, make: () => T | string): T | string => {
        const have = shared.get(key);
        if (have !== undefined) return have as T | string;
        const made = make();
        if (typeof made !== "string") push(made);
        shared.set(key, made);
        return made;
      },
      ...(opts.meshFiles ? { meshFile } : {}),
      values: (p) => mappedValues(withPackParameters(registry), cls.id, p, note),
      saysClass: (p, recognisedAs) => saysClass(p, mappedValues(withPackParameters(registry), cls.id, p), cls.id, recognisedAs, registry),
      provenance: (p) => ({ ifcGlobalId: p.sourceId, ifcReferenceId: opts.referenceId, source: source.id }),
      note,
      hostFromShape,
      openingsIn,
      depthFills: depthFills.get(product.sourceId),
    };
    let result;
    try {
      result = choice.rule.convert(product, ctx);
    } catch (err) {
      console.error("[bim-kernel/import] an import rule threw; the product stays linked", { rule: choice.rule.id, entity: product.entity, sourceId: product.sourceId, err });
      result = { ok: false as const, reason: `the ${choice.rule.label.toLowerCase()} rule failed on it` };
    }
    if (!result.ok) {
      stay(cls.id, cls.id, cls.label, result.reason);
      linkedEvidence(product, result.reason);
      continue;
    }
    const named = namedClass(result.records, cls.id, product, registry, planned);
    // Never stop the whole import on one product: one whose records would take an id already planned stays linked.
    const clash = takenId([...named.records, ...(result.hosted ?? [])]);
    if (clash) {
      const reason = clashReason(clash);
      stay(cls.id, cls.id, cls.label, reason);
      linkedEvidence(product, reason);
      continue;
    }
    // Its build-up, on its own record (the last); the layer set and materials it names are planned ahead of it.
    const layered = layerPlanner.attach(product, named.records[named.records.length - 1]);
    const made = layered === named.records[named.records.length - 1] || !layered ? named : { ...named, records: [...named.records.slice(0, -1), layered] };
    for (const part of result.madeOf ?? []) cameWith.set(part, product.sourceId);
    const own = made.records[made.records.length - 1];
    // Keep the rule's exact part identities on a single converted whole. When a rule
    // splits the product into separate records each retains just its own source.
    if (result.madeOf?.length && made.records.length === 1 && own && "provenance" in own && own.provenance?.ifcGlobalId === product.sourceId) {
      push({ ...own, provenance: { ...own.provenance, ifcPartGlobalIds: result.madeOf } });
    } else {
      for (const r of made.records) push(r);
    }
    // Right after their host, so they land with it or after it.
    for (const r of result.hosted ?? []) push(r);
    if (own) converted.set(product.sourceId, own.id);
    // Counted as the class it lands as: a plain column whose file type a subclass shares is a column, not that subclass.
    const landed = made.landsAs === cls.id ? cls : (registry.getClass(made.landsAs) ?? cls);
    if (own && convertedRows && convertedRows.length < IMPORT_OBJECT_EVIDENCE_PER_OUTCOME) {
      recordImportObjectEvidence(convertedRows, product, { outcome: "converted", elementId: own.id, classLabel: evidenceText(landed.label, 120) });
      if (fieldProbes && convertedRows[convertedRows.length - 1]?.elementId === own.id) {
        const probes = choice.rule.id === "kernel.wall" && own.kind === "wall" ? wallFieldProbes(product, withPackParameters(registry).fieldsFor(cls.id))
          : choice.rule.id === "kernel.opening" && own.kind === "opening" ? openingFieldProbes(product)
          : [];
        if (probes.length > 0) fieldProbes.set(own.id, probes);
      }
    }
    if (!own) linkedEvidence(product, "its conversion did not create an editable element");
    line(landed.id, landed.id, landed.label).converted += 1;
  }
  for (const { product, leave } of unhomed) {
    const whole = cameWith.get(product.sourceId);
    const id = whole === undefined ? undefined : converted.get(whole);
    if (!id) {
      leave();
      continue;
    }
    converted.set(product.sourceId, id);
    const label = entityWords(product.entity);
    if (convertedRows && convertedRows.length < IMPORT_OBJECT_EVIDENCE_PER_OUTCOME) recordImportObjectEvidence(convertedRows, product, { outcome: "converted", elementId: id, classLabel: evidenceText(label, 120) });
    line(product.entity, null, label).converted += 1;
  }
  const inferred = [...hostedByShape].filter((id) => converted.has(id)).length;
  if (inferred > 0) note(`${inferred === 1 ? "1 door or window" : `${inferred} doors or windows`}: the file doesn't say which wall ${inferred === 1 ? "it is" : "each is"} in, so it was put in the one wall it sits inside; check ${inferred === 1 ? "it" : "them"}`);
  joinRuns({ source, record: planned, replace, converted: convertedRecord, joinedTo, level: levelFor, note, toleranceMm: opts.model.settings.connectorToleranceMm });

  // A wall's end cut at an angle isn't kept on the wall: the model draws it again where the wall meets its neighbour.
  // Once every wall is planned, say so for each such wall that won't be drawn as the file has it.
  const angled = importedAngledWalls(joinedTo);
  if (angled.size > 0) {
    const elements: Record<string, BimElement> = { ...opts.model.elements };
    for (const r of records) elements[r.id] = r;
    for (const [sourceId, wall] of angled) {
      const id = converted.get(sourceId);
      const joins = id ? lineJoinsOf(elements, id) : null;
      const text = joins ? angledEndNote(wall.label, wall.footprint, joins, units, wall.stepped === true) : null;
      if (text) note(text);
    }
  }

  // Groups, after every product: each asks for its class and that class's rule as a product does.
  const whyLeft = new Map<string, string>();
  for (const group of source.groups) {
    // A product's rule already made a record from it (a run's system).
    if (sourced.has(group.sourceId)) continue;
    const answer = map.chooseGroup(group);
    if (!answer.ok) continue;
    const { cls, rule } = answer.choice;
    const ctx: ImportGroupContext = {
      cls,
      fields: answer.choice.fields,
      options: answer.choice.options,
      idFor: (sourceId, suffix) => importElementId(opts.sourceKey, sourceId, suffix),
      product: productOf,
      converted: convertedRecord,
      record: planned,
      connectorOf: (productSourceId, portId) => importedPartPortId(joinedTo, productSourceId, portId) ?? null,
      written: (g, command) => writtenValues(cls, g, command),
      provenance: (g) => ({ ifcGlobalId: g.sourceId, ifcReferenceId: opts.referenceId, source: source.id }),
      note,
    };
    let result;
    try {
      result = rule.convertGroup?.(group, ctx) ?? { ok: false as const, reason: `${cls.label} can't be edited here yet` };
    } catch (err) {
      console.error("[bim-kernel/import] an import rule threw on a group; the group isn't brought in", { rule: rule.id, entity: group.entity, sourceId: group.sourceId, err });
      result = { ok: false as const, reason: `the ${rule.label.toLowerCase()} rule failed on it` };
    }
    const clash = result.ok ? takenId(result.records) : null;
    // A record that names others is written on them too, or not planned at all.
    const unmade = !result.ok ? result.reason : clash ? clashReason(clash) : closeLinks({ record: planned, replace }, result.records);
    if (!result.ok || unmade !== null) {
      whyLeft.set(group.sourceId, unmade ?? "");
      continue;
    }
    for (const r of result.records) push(r);
    const own = result.records[result.records.length - 1];
    if (own) converted.set(group.sourceId, own.id);
    line(cls.id, cls.id, cls.label).converted += 1;
  }
  for (const u of source.unreadable) {
    const match = u.classHint && map.choose({ entity: u.entity, ...u.classHint });
    const cls = match?.ok ? match.choice.cls : match?.cls;
    stay(cls?.id ?? u.entity, cls?.id ?? null, cls?.label ?? entityWords(u.entity), u.reason, u.count);
  }

  // Groups a class takes that no record came from: one note per class and reason, ahead of the per-product notes, so what the file grouped isn't lost silently.
  const leftGroups = new Map<string, { label: string; why: string; names: string[] }>();
  for (const group of source.groups) {
    if (sourced.has(group.sourceId)) continue;
    const cls = map.candidates(group)[0];
    if (!cls) continue;
    // Why its rule didn't bring it in; none when no rule converts groups of its class.
    const why = whyLeft.get(group.sourceId) ?? "";
    const key = `${cls.id}\n${why}`;
    const left = leftGroups.get(key) ?? { label: cls.label, why, names: [] };
    const name = group.name?.trim() || "unnamed";
    left.names.push(name.length > GROUP_NAME_MAX ? `${name.slice(0, GROUP_NAME_MAX - 1).trimEnd()}…` : name);
    leftGroups.set(key, left);
  }
  const groupNotes = [...leftGroups.values()].map(({ label, why, names }) => {
    const one = names.length === 1;
    const shown = names.length > GROUP_NAMES_SHOWN ? [...names.slice(0, GROUP_NAMES_SHOWN), `${names.length - GROUP_NAMES_SHOWN} more`] : names;
    return `${plural(names.length, label)} ${one ? "wasn't" : "weren't"} brought in (${list(shown)})${why ? `: ${why}` : ""}; anything in ${one ? "it" : "them"} that converted came in on its own, so set ${one ? "it" : "them"} up again by hand`;
  });

  // Values no parameter is named for: one note for the whole file, outside the cap on per-product notes, so a file from another tool can't crowd the real warnings out.
  const unnamed = importedUnnamedValues(joinedTo);
  const unnamedNote = unnamedValuesNote(unnamed.values, unnamed.types);
  const valueNotes = unnamedNote ? [unnamedNote] : [];

  // Products no class takes, in as boxes: one note for the whole file, ahead of every other, since the report shows only the first few.
  const boxes = importedUnclassedBoxes(joinedTo);
  const boxKinds = [...boxes].sort(([a, m], [b, n]) => n - m || a.localeCompare(b)).map(([kind, n]) => `${n} ${kind}`);
  const boxCount = [...boxes.values()].reduce((sum, n) => sum + n, 0);
  const boxKindsShown = boxKinds.length > GROUP_NAMES_SHOWN ? [...boxKinds.slice(0, GROUP_NAMES_SHOWN), `${boxKinds.length - GROUP_NAMES_SHOWN} more kinds`] : boxKinds;
  const boxNotes = boxCount === 0 ? [] : [
    `${boxCount} ${boxCount === 1 ? "solid came in as a generic model" : "solids came in as generic models"}. IFC export keeps the original classes (${list(boxKindsShown)})`,
  ];

  const classes: ImportClassLine[] = [...lines.values()]
    .map((l) => ({ classId: l.classId, label: l.label, converted: l.converted, linked: [...l.linked].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count) }))
    .sort((a, b) => b.converted - a.converted || a.label.localeCompare(b.label));
  const convertedCount = classes.reduce((s, c) => s + c.converted, 0);
  const linkedCount = classes.reduce((s, c) => s + c.linked.reduce((t, r) => t + r.count, 0), 0);
  const did = classes.filter((c) => c.converted > 0).map((c) => plural(c.converted, c.label));
  const left = classes.map((c) => ({ c, n: c.linked.reduce((t, r) => t + r.count, 0) })).filter((x) => x.n > 0).map((x) => plural(x.n, x.c.label));
  const summary = [did.length > 0 ? `Converted ${list(did)}.` : "Nothing in this linked model could be converted.", left.length > 0 ? `Left ${list(left)} as the linked model.` : "Everything else came in too."].join(" ");
  const plannedSlopeGroups = new Set<string>();
  if (slopeGroupCount > 0) {
    for (const record of records) {
      if (record.kind === "mep_system" && record.design?.pipe?.slopes && record.provenance?.ifcGlobalId) plannedSlopeGroups.add(record.provenance.ifcGlobalId);
    }
  }
  const report: IfcImportReport = {
    source: { id: source.id, label: source.label, disciplines: source.disciplines },
    converted: convertedCount,
    stayLinked: linkedCount,
    levelsAdded,
    classes,
    notes: [...boxNotes, ...groupNotes, ...valueNotes, ...notes, ...layerPlanner.notes()],
    summary,
    ...(slopeGroupCount > 0 ? {
      pipeSlopeReview: {
        total: slopeGroupCount,
        groups: slopeReviewGroups.map((row) => row.status === "not_planned" && plannedSlopeGroups.has(row.sourceGroupId) ? { ...row, status: "planned" } : row),
      },
    } : {}),
  };
  // Each converted element keeps every set its own product came with, stamped as it is once the plan has joined it.
  // A set two or more of them carry alike (its type's, or one the file relates to many) is stored once, on an
  // `ifc_set` record, and named from each.
  const keptBy = new Map<string, readonly IfcKeptSet[]>();
  for (const p of source.products) if (p.keptSets?.length && !sharedIds.has(p.sourceId)) keptBy.set(p.sourceId, p.keptSets);
  const keeping: { readonly at: number; readonly sets: readonly IfcKeptSet[] }[] = [];
  for (let i = 0; i < records.length; i++) {
    const r = records[i] as BimElement;
    const from = "provenance" in r ? r.provenance?.ifcGlobalId : undefined;
    const sets = from ? keptBy.get(from) : undefined;
    if (from && sets && converted.get(from) === r.id) keeping.push({ at: i, sets });
  }
  if (keeping.length > 0) {
    // The reader hands the same object for a set it read once; equal sets read twice still share one key.
    const keyOf = new Map<IfcKeptSet, string>();
    const key = (set: IfcKeptSet): string => {
      let k = keyOf.get(set);
      if (k === undefined) keyOf.set(set, (k = keptSetKey(set)));
      return k;
    };
    const uses = new Map<string, number>();
    for (const { sets } of keeping) for (const k of new Set(sets.map(key))) uses.set(k, (uses.get(k) ?? 0) + 1);
    const shared = new Map<string, BimElement>();
    for (const { at, sets } of keeping) {
      const entries = sets.map((set): IfcKeptSetEntry => {
        const k = key(set);
        if ((uses.get(k) ?? 0) < 2) return set;
        const id = importElementId(opts.sourceKey, k.replace(/\./g, "-"), IFC_SET_KIND);
        // Already in the model (this file version landed before): its id follows its content, so name that one.
        if (!shared.has(k) && !opts.model.elements[id]) shared.set(k, ifcSetRecord(id, set, { ifcReferenceId: opts.referenceId, source: source.id }, GLOBAL_PARTITION));
        return { shared: id };
      });
      records[at] = withKeptSets(records[at] as BimElement, entries, records);
    }
    // Before the elements that name them, after the levels.
    if (shared.size > 0) {
      const firstElement = records.findIndex((r) => r.kind !== "level");
      records.splice(firstElement === -1 ? records.length : firstElement, 0, ...shared.values());
    }
  }
  const objectEvidence = source.unreadableObjects && convertedRows && linkedRows
    ? { total: source.products.length + source.unreadable.reduce((total, entry) => total + entry.count, 0), rows: [...convertedRows, ...linkedRows, ...source.unreadableObjects] }
    : undefined;
  return { records, converted, ...(linked ? { linked } : {}), ...(meshFiles.size > 0 ? { meshFiles } : {}), report, ...(objectEvidence ? { objectEvidence } : {}), ...(fieldProbes?.size ? { fieldProbes } : {}) };
}

/** How far a drawn corner may be from the file's before a wall's angled end is said not to come out as drawn, mm. */
const ANGLED_END_MM = 1;

/**
 * The note for a wall whose ends are cut at an angle in the file when the model draws it more than 1 mm off that
 * footprint (`joins` is how it is drawn once every wall is in), or null when it comes out as the file has it. An end
 * with no wall meeting it on the same level is drawn square; one where other walls meet it too is drawn as they
 * meet. `stepped`: an end is more than one cut in the file (a step, or two angles), which is never drawn as the file has it.
 */
function angledEndNote(label: string, footprint: readonly Vec2[], joins: LineJoins, units: UnitSystem, stepped: boolean): string | null {
  // A corner halfway across a stepped end can be far from either drawn
  // corner even when it lies on the drawn edge. Measure to the outline.
  const nearest = (p: Vec2, of: readonly Vec2[]) => stepped ? distanceToOutline(p, of) : Math.min(...of.map((q) => Math.hypot(p.x - q.x, p.y - q.y)));
  const [startLeft, endLeft, endRight, startRight] = joins.outline as [Vec2, Vec2, Vec2, Vec2];
  const start = { off: Math.max(nearest(startLeft, footprint), nearest(startRight, footprint)), style: joins.cleanups[0].style };
  const end = { off: Math.max(nearest(endLeft, footprint), nearest(endRight, footprint)), style: joins.cleanups[1].style };
  // A recessed cut can leave both drawn corners on the file's long sides.
  // Include the reverse distances at the corresponding end of the wall axis.
  for (const p of footprint) {
    const side = dot(sub(p, joins.start), joins.u) <= joins.length / 2 ? start : end;
    side.off = Math.max(side.off, nearest(p, joins.outline));
  }
  const worst = Math.max(start.off, end.off);
  if (worst <= ANGLED_END_MM) return null;
  const off = [start, end].filter((e) => e.off > ANGLED_END_MM);
  const both = off.length === 2;
  const why = [...new Set(off.map((e) => (e.style === "free" ? "no wall meeting it there came in on the same level, so that end is drawn square" : "the walls meeting it there don't make the file's corner")))];
  const cut = stepped ? "the file ends it in more than one cut (a step, or two angles) where it meets other walls, and" : "the file cuts it at an angle where it meets another wall, but";
  return `${label}: ${cut} ${both ? "both ends are" : "one end is"} drawn up to ${lengthText(worst, units)} off the file's outline (${why.join("; ")}); check ${both ? "those corners" : "that corner"}`;
}

/**
 * What a group's property sets give for the class's fields a command writes: a field whose IFC home is that set and
 * property and whose writer is `command`. A quantity is read from the group's `quantities` (the reader settled its
 * unit) into the field's unit; one whose unit the reader couldn't settle comes back null, never as a bare number.
 */
function writtenValues(cls: ObjectClass, group: ImportGroup, command: string): ImportWrittenValue[] {
  const out: ImportWrittenValue[] = [];
  for (const f of fieldProviderRegistry().fieldsFor(cls.id)) {
    if (f.writer.kind !== "command" || f.writer.command !== command || !f.ifc || !("pset" in f.ifc)) continue;
    const raw = group.properties?.[f.ifc.pset]?.[f.ifc.property];
    if (raw === undefined) continue;
    let value: ParamValue | null = null;
    if (f.valueType === "quantity") {
      const si = group.quantities?.[f.ifc.pset]?.[f.ifc.property];
      // To a billionth of the field's unit: the conversion's float noise is not a different value.
      if (si !== undefined && f.unit) value = Math.round(fromSI(si, f.unit) * 1e9) / 1e9;
    } else if (f.valueType === "boolean") value = typeof raw === "boolean" ? raw : null;
    else if (f.valueType === "text" || f.valueType === "choice") value = typeof raw === "string" ? raw : null;
    out.push({ argument: f.writer.argument, label: f.label, value });
  }
  return out;
}

/**
 * Values the registry maps onto the class's fields. A length is used only when the reader could settle its unit.
 * A standard enum wins when the field declares it, even when the native model doesn't support that choice.
 */
function mappedValues(registry: Registry, classId: string, p: ImportProduct, note?: (text: string) => void): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const f of registry.fieldsFor(classId)) {
    if (!f.key || !f.ifc || !("pset" in f.ifc) || f.binding !== "instance") continue;
    const attr = f.ifc.readAttribute && p.enumAttributes?.[f.ifc.readAttribute];
    if (attr && f.valueType === "choice") {
      const choice = f.choices?.find((c) => c.toUpperCase() === attr.value);
      if (choice !== undefined && attr.userDefined === undefined) out[f.key] = choice;
      else note?.(`${p.tag?.trim() || p.name?.trim() || p.sourceId}: this model doesn't have “${attr.userDefined ?? attr.value}” as a choice for ${f.label.toLowerCase()}`);
      continue;
    }
    const v = p.properties[f.ifc.pset]?.[f.ifc.property];
    if (v === undefined) continue;
    if (f.valueType === "quantity" && f.kind === "length") {
      const si = p.lengths?.[f.ifc.pset]?.[f.ifc.property];
      const unit = f.storedUnit ?? f.unit;
      if (si !== undefined && unit) out[f.key] = Number(fromSI(si, unit).toPrecision(12));
    } else if (f.valueType === "quantity" && f.kind === "dimensionless") {
      const ratio = p.ratios?.[f.ifc.pset]?.[f.ifc.property];
      const unit = f.storedUnit ?? f.unit;
      if (ratio !== undefined && unit) out[f.key] = Number(fromSI(ratio, unit).toPrecision(12));
    } else if (f.valueType === "quantity") {
      const measured = p.measuredProperties?.[f.ifc.pset]?.[f.ifc.property];
      const unit = f.storedUnit ?? f.unit;
      if (measured && measured.kind === f.kind && unit) out[f.key] = Number(fromSI(measured.value, unit).toPrecision(12));
    } else if (f.valueType === "text" && typeof v === "string") out[f.key] = v.slice(0, 400);
    else if (f.valueType === "boolean" && typeof v === "boolean") out[f.key] = v;
    // A choice as the file spells it, when it is one of the field's choices but for letter case.
    else if (f.valueType === "choice" && typeof v === "string" && (!f.choices || f.choices.some((c) => c.toLowerCase() === v.toLowerCase()))) out[f.key] = v;
  }
  // A section the file gives with its own dimensions is none of the listed choices, but its catalogue can read it.
  for (const f of registry.fieldsFor(classId)) {
    if (!f.key || f.valueType !== "choice" || f.binding !== "instance" || out[f.key] !== undefined || !f.ifc || !("pset" in f.ifc)) continue;
    const v = p.properties[f.ifc.pset]?.[f.ifc.property];
    if (typeof v === "string" && namesCatalogueSection(f.key, v, out)) out[f.key] = v;
  }
  // Some classes store a catalogue section in the IFC type or object name. Only an exact choice
  // named by their own field is evidence, never a generic entity or an arbitrary description.
  const sectionNameField = registry.getClass(classId)?.ifc?.import?.options?.sectionNameField;
  if (typeof sectionNameField === "string") {
    const f = registry.field(classId, sectionNameField);
    if (f?.key && f.binding === "instance" && f.valueType === "choice" && f.choices && f.ifc && "pset" in f.ifc
      && p.properties[f.ifc.pset]?.[f.ifc.property] === undefined) {
      const keyOf = (name: string) => name.replace(/\s+/g, "").replaceAll("\u00d7", "x").toLowerCase();
      for (const name of [p.sectionName, p.typeName, p.objectType]) {
        if (!name) continue;
        const match = f.choices.find((choice) => keyOf(choice) === keyOf(name));
        if (match !== undefined) {
          out[f.key] = match;
          break;
        }
      }
    }
  }
  return out;
}
