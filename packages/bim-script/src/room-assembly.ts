import {
  MATERIAL_ID_KEY, MATERIAL_LAYER_SET_KEY, areaPlacementMatchesOutline, ceilingCovers, ceilingHeightAtPoint, ceilingRoleId, containsPoint,
  isProjectAssetRef, layerSetIn, outlineProblem, projectLayerSetRecordId, readMaterialLayerSet, spaceAreaM2, surfaceFaceRow, type BimElement, type Ceiling, type Component, type ModelState, type Slab, type Vec2,
} from "@permitzip/bim-kernel";
import { measure, type Measure } from "@permitzip/bim-units";

export interface RoomAssemblySpec {
  readonly spaceId: string;
  readonly at: { readonly x: Measure; readonly y: Measure };
  readonly floorSlabId?: string;
  readonly ceilingId?: string;
  readonly structureSlabId?: string;
  /** A placed floor finish component (category `floor_finish`) to read at the probe point. */
  readonly floorFinishId?: string;
  /**
   * Optional catalogue evidence for a floor finish layer set that no loaded pack registers (a firm's
   * own library entry). Its ID must match the saved reference. Registered and project sets always come from
   * the loaded packs and the readable project catalogue.
   */
  readonly finishLayerCatalogue?: { readonly source: string; readonly entry: unknown };
}

/** Whether a read record was authored here or copied from a linked model. A copy keeps its link and version. */
export type RoomAssemblyOrigin =
  | { readonly kind: "native" }
  | { readonly kind: "linked_copy"; readonly linkId: string; readonly globalId: string; readonly version: string }
  | { readonly kind: "unreadable_link_stamp"; readonly reason: string };

export interface RoomAssemblyUnavailable {
  readonly status: "unread" | "missing" | "not_requested" | "detached" | "not_checked" | "not_stored" | "not_registered";
  readonly sourceId?: string;
  readonly reason: string;
}

export interface RoomAssemblyValue<T> {
  readonly status: "read";
  readonly sourceId: string;
  readonly value: T;
}

export type RoomAssemblySurface =
  | RoomAssemblyUnavailable
  | {
      readonly status: "measured";
      readonly sourceId: string;
      readonly levelId: string;
      readonly sourceKind: "slab" | "ceiling";
      readonly relation: "section_context" | "authored_space_host";
      readonly elevation: Measure;
      readonly material: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      readonly layerSet: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      /** The ordered layers of the declared layer set, read from the registered `kernel.material_layer_set` catalogue. */
      readonly layers: RoomAssemblyLayers;
      readonly origin: RoomAssemblyOrigin;
    };

export interface RoomAssemblyLayer { readonly materialId: string; readonly thickness: Measure; readonly function?: string }

/**
 * The layers behind a declared `material.layer_set` reference. `registered` comes from a loaded pack's
 * `kernel.material_layer_set` entry, `project` from the saved model and `matched_supplied_catalogue` from a caller-supplied entry for an
 * ID no pack registers. `not_registered` means the saved ID names no registered set and none was supplied.
 */
export type RoomAssemblyLayers = RoomAssemblyUnavailable
  | (({ readonly status: "registered" } | { readonly status: "project"; readonly projectRecordId: string }) & {
      readonly layerSetId: string;
      /** The record that declares the reference: the element itself or its type. */
      readonly sourceId: string;
      readonly name?: string;
      readonly totalThickness: Measure;
      readonly layers: readonly RoomAssemblyLayer[];
    })
  | {
      readonly status: "matched_supplied_catalogue";
      readonly layerSetId: string;
      readonly sourceId: string;
      readonly catalogueSource: string;
      readonly layers: readonly RoomAssemblyLayer[];
      readonly unknownFunctions: readonly string[];
    };


/** A recorded floor finish placed over the probe point. Its material is the finish record's own or its type's. */
export type RoomAssemblyFinish =
  | RoomAssemblyUnavailable
  | {
      readonly status: "placed_at_point";
      readonly sourceId: string;
      readonly levelId: string;
      readonly category: "floor_finish";
      readonly typeName: string;
      readonly material: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      readonly layerSet: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      readonly layers: RoomAssemblyLayers;
      readonly origin: RoomAssemblyOrigin;
    };

export type RoomAssemblyReport =
  | RoomAssemblyUnavailable
  | {
      readonly status: "read_at_point";
      readonly spaceId: string;
      readonly point: { readonly x: Measure; readonly y: Measure };
      readonly planArea: RoomAssemblyValue<Measure>;
      readonly levelDatum: RoomAssemblyValue<Measure>;
      readonly statedCeilingHeight: RoomAssemblyValue<Measure> | RoomAssemblyUnavailable;
      readonly statedSlabToSlabHeight: RoomAssemblyValue<Measure> | RoomAssemblyUnavailable;
      readonly floorSlab: RoomAssemblySurface;
      readonly ceiling: RoomAssemblySurface;
      readonly structureSlab: RoomAssemblySurface;
      /** The named floor finish record only. A slab or ceiling's body material is never reported as a finish. */
      readonly roomFinish: RoomAssemblyFinish;
    };

type Elements = ModelState["elements"];
const mm = (value: number): Measure => measure("length", value, "mm");
const known = <T>(sourceId: string, value: T): RoomAssemblyValue<T> => ({ status: "read", sourceId, value });

function unavailable(status: RoomAssemblyUnavailable["status"], reason: string, sourceId?: string): RoomAssemblyUnavailable {
  return { status, reason, ...(sourceId !== undefined ? { sourceId } : {}) };
}

function unseen(complete: boolean, sourceId: string): RoomAssemblyUnavailable {
  return complete
    ? unavailable("missing", "There is no record with this ID in the native model.", sourceId)
    : unavailable("unread", "There is no record with this ID in the script's read. Include its ID in reads.ids.", sourceId);
}

function statedHeight(spaceId: string, value: number | undefined, label: string): RoomAssemblyValue<Measure> | RoomAssemblyUnavailable {
  if (value === undefined) return unavailable("not_stored", `The space does not state its ${label}.`, spaceId);
  if (!Number.isFinite(value) || value <= 0) return unavailable("not_checked", `The stated ${label} is not a positive length.`, spaceId);
  return known(spaceId, mm(value));
}

/** The same native element types accepted when authoring the surface. A stored
 * reference may be stale, even when a record still exists under that ID. */
export function assemblyTypeFits(type: BimElement | undefined, kind: "ceiling" | "slab" | "component"): type is Extract<BimElement, { kind: "element_type" }> {
  return type?.kind === "element_type" && (!type.forKinds || type.forKinds.includes(kind));
}

function authoredRef(elements: Elements, el: Slab | Ceiling | Component, key: string, complete: boolean): RoomAssemblyValue<string> | RoomAssemblyUnavailable {
  // Read only the explicit value and its real type. The material resolver can
  // supply a ceiling hatch material by form, which isn't an authored finish.
  // Ceilings store these in values too, but are not core element kinds for the
  // generic elementTypeValue/elementValueSource helpers.
  const found = (sourceId: string, value: unknown) =>
    typeof value === "string" && value.length > 0
      ? known(sourceId, value)
      : unavailable("not_checked", `The authored ${key} is not a usable reference.`, sourceId);
  const own = el.values?.[key];
  if (own !== undefined) return found(el.id, own);
  if (el.typeId) {
    const type = elements[el.typeId];
    if (!type) return unseen(complete, el.typeId);
    if (!assemblyTypeFits(type, el.kind) && !(el.kind !== "ceiling" && type.kind === "part_type")) {
      return unavailable("not_checked", "The linked record is not a compatible type for this element.", el.typeId);
    }
    const ref = type.kind === "element_type" ? type.values?.[key] : type.definition.typeValues[key];
    if (ref !== undefined) return found(type.id, ref);
  }
  return unavailable("not_stored", `No authored ${key} on the record or its readable type.`, el.id);
}

function originOf(el: Slab | Ceiling | Component): RoomAssemblyOrigin {
  const stamp = el.provenance?.linkedCopy;
  if (stamp === undefined) return { kind: "native" };
  const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
  return stamp != null && text(stamp.linkId) && text(stamp.globalId) && text(stamp.version) && text(stamp.fingerprint)
    ? { kind: "linked_copy", linkId: stamp.linkId, globalId: stamp.globalId, version: stamp.version }
    : { kind: "unreadable_link_stamp", reason: "This record says it was copied from a linked model, but its link, element or version is not readable." };
}

function measured(elements: Elements, el: Slab | Ceiling, levelId: string, z: number, complete: boolean): RoomAssemblySurface {
  const layerSet = authoredRef(elements, el, MATERIAL_LAYER_SET_KEY, complete);
  return {
    status: "measured", sourceId: el.id, levelId, sourceKind: el.kind,
    relation: el.kind === "ceiling" ? "authored_space_host" : "section_context",
    elevation: mm(z),
    material: authoredRef(elements, el, MATERIAL_ID_KEY, complete),
    layerSet, layers: layersOf(elements, layerSet, undefined),
    origin: originOf(el),
  };
}

const layerRow = (layer: { readonly materialId: string; readonly thicknessMm: number; readonly function?: string }): RoomAssemblyLayer =>
  ({ materialId: layer.materialId, thickness: mm(layer.thicknessMm), ...(layer.function === undefined ? {} : { function: layer.function }) });

/** Resolves a declared layer-set reference: use the same pack and project lookup as rendering and thermal analysis. */
function layersOf(elements: Elements, reference: RoomAssemblyValue<string> | RoomAssemblyUnavailable, catalogue: RoomAssemblySpec["finishLayerCatalogue"]): RoomAssemblyLayers {
  if (reference.status !== "read") return reference;
  const ref = reference.value.trim();
  const registered = layerSetIn(elements, ref);
  const recordId = isProjectAssetRef(ref) ? projectLayerSetRecordId(ref) : undefined;
  if (registered) {
    return {
      ...(recordId ? { status: "project" as const, projectRecordId: recordId } : { status: "registered" as const }),
      layerSetId: registered.id, sourceId: reference.sourceId,
      ...(registered.name ? { name: registered.name } : {}),
      totalThickness: mm(registered.layers.reduce((sum, layer) => sum + layer.thicknessMm, 0)),
      layers: registered.layers.map(layerRow),
    };
  }
  // Model slices always carry project assets. A missing entry cannot be supplied by a caller.
  if (recordId) {
    if (!elements[recordId]) return unavailable("missing", "The saved project layer set is missing.", recordId);
    return unavailable("not_checked", "The project layer set could not be read.", recordId);
  }
  if (!catalogue) {
    return unavailable("not_registered", "No loaded pack registers this layer set ID, so its layers are unknown. Assign a registered set with rendering.setLayerSet, or supply finishLayerCatalogue for a firm library entry.", reference.sourceId);
  }
  if (typeof catalogue.source !== "string" || !catalogue.source.trim()) return unavailable("not_checked", "The supplied layer entry needs a catalogue source.");
  const parsed = readMaterialLayerSet(catalogue.entry);
  if (!parsed.ok) return unavailable("not_checked", `The supplied layer entry cannot be read: ${parsed.reason}.`);
  if (parsed.set.id !== reference.value) return unavailable("not_checked", "The supplied layer entry does not match the saved finish layer-set ID.", reference.sourceId);
  return { status: "matched_supplied_catalogue", layerSetId: reference.value, sourceId: reference.sourceId, catalogueSource: catalogue.source,
    layers: parsed.set.layers.map(layerRow), unknownFunctions: parsed.unknownFunctions };
}

function finishAt(elements: Elements, id: string | undefined, levelId: string, point: Vec2, complete: boolean, catalogue: RoomAssemblySpec["finishLayerCatalogue"]): RoomAssemblyFinish {
  if (!id) return unavailable("not_requested", "No floor finish ID was supplied. A slab or ceiling's material is not a room finish.");
  const el = elements[id];
  if (!el) return unseen(complete, id);
  if (el.kind !== "component" || el.category !== "floor_finish") return unavailable("not_checked", "This source is not a placed floor finish.", id);
  const placement = el.placement;
  if (placement?.kind !== "point") return unavailable("not_checked", "This floor finish is not placed on a level.", id);
  if (placement.levelId !== levelId) return unavailable("not_checked", "This floor finish is not on the space level.", id);
  const { x: w, y: d } = el.size;
  const turn = (-el.rotationDeg * Math.PI) / 180;
  if (![w, d, turn, el.position.x, el.position.y].every(Number.isFinite) || w <= 0 || d <= 0) {
    return unavailable("not_checked", "This floor finish has no usable footprint.", id);
  }
  const dx = point.x - el.position.x, dy = point.y - el.position.y;
  const u = dx * Math.cos(turn) - dy * Math.sin(turn), v = dx * Math.sin(turn) + dy * Math.cos(turn);
  if (Math.abs(u) > w / 2 || Math.abs(v) > d / 2) return unavailable("not_checked", "This floor finish does not cover the probe point.", id);
  const layerSet = authoredRef(elements, el, MATERIAL_LAYER_SET_KEY, complete);
  return {
    status: "placed_at_point", sourceId: el.id, levelId, category: "floor_finish", typeName: el.typeName,
    material: authoredRef(elements, el, MATERIAL_ID_KEY, complete),
    layerSet, layers: layersOf(elements, layerSet, catalogue),
    origin: originOf(el),
  };
}

function slabAt(
  elements: Elements, id: string | undefined, levelId: string, roomZ: number, point: Vec2, side: "floor" | "structure", complete: boolean,
): RoomAssemblySurface {
  if (!id) return unavailable("not_requested", "No slab ID was supplied. A level datum is not a floor assembly.");
  const el = elements[id];
  if (!el) return unseen(complete, id);
  if (el.kind !== "slab") return unavailable("not_checked", "This source is not a slab.", id);
  const placement = el.placement;
  // Limit this report to flat slabs whose top is at the level datum.
  if (placement?.kind !== "area" || placement.slope || placement.offsetMm !== 0 || placement.vertical !== "top") {
    return unavailable("not_checked", "This read supports placed flat slabs whose tops are at their levels.", id);
  }
  const slabLevel = elements[placement.levelId];
  if (!slabLevel) return unseen(complete, placement.levelId);
  if (slabLevel.kind !== "level") return unavailable("not_checked", "The slab's level reference does not name a level.", placement.levelId);
  if (!areaPlacementMatchesOutline(el.outline, placement)) {
    return unavailable("not_checked", "The slab outline and saved placement disagree. Check the slab boundary before using its assembly.", id);
  }
  if (!containsPoint(el.outline, point) || placement.holes?.some((ring) => containsPoint(ring, point))) {
    return unavailable("not_checked", "This slab does not cover the probe point.", id);
  }
  const face = surfaceFaceRow("slab")?.faceAt(el, elements, point);
  const z = side === "floor" ? face?.top : face?.underside;
  if (z === undefined || !Number.isFinite(z) || !Number.isFinite(el.thickness) || el.thickness <= 0) {
    return unavailable("not_checked", "No usable native section face was read for this slab.", id);
  }
  if ((side === "floor" && slabLevel.id !== levelId) || (side === "structure" && z <= roomZ)) {
    return unavailable("not_checked", side === "floor" ? "This slab is not on the space level." : "This slab's underside is not above the space level.", id);
  }
  return measured(elements, el, slabLevel.id, z, complete);
}

function ceilingAt(
  elements: Elements, id: string | undefined, spaceId: string, levelId: string, roomZ: number, point: Vec2, complete: boolean,
): RoomAssemblySurface {
  if (!id) return unavailable("not_requested", "No ceiling ID was supplied. The stated height is not a ceiling record.");
  const el = elements[id];
  if (!el) return unseen(complete, id);
  if (el.kind !== "ceiling") return unavailable("not_checked", "This source is not a ceiling.", id);
  if (el.spaceId !== spaceId) return unavailable("detached", el.spaceId ? `This ceiling names a different host space (${el.spaceId}).` : "This ceiling does not name a host space.", id);
  if (el.levelId !== levelId) return unavailable("not_checked", "The hosted ceiling is on a different level.", id);
  if (!ceilingCovers(el, point) || ceilingRoleId(el) === "open_to_structure") {
    return unavailable("not_checked", "This ceiling does not provide a ceiling plane at the probe point.", id);
  }
  if (el.slope && (!Number.isFinite(el.slope.directionDeg) || !Number.isFinite(el.slope.pitch))) {
    return unavailable("not_checked", "The authored ceiling slope is not readable.", id);
  }
  const height = ceilingHeightAtPoint(el, point);
  if (!Number.isFinite(height) || height <= 0 || !Number.isFinite(roomZ + height)) {
    return unavailable("not_checked", "No usable ceiling elevation was read at this point.", id);
  }
  return measured(elements, el, levelId, roomZ + height, complete);
}

/** Point evidence about named native records, not inferred room ownership or a full-footprint assembly. */
export function readRoomAssembly(elements: Elements, spec: RoomAssemblySpec, point: Vec2, complete: boolean): RoomAssemblyReport {
  const space: BimElement | undefined = elements[spec.spaceId];
  if (!space) return unseen(complete, spec.spaceId);
  if (space.kind !== "space") return unavailable("not_checked", "Choose one native model space.", spec.spaceId);
  if (space.origin.kind === "detected" && !space.origin.accepted) return unavailable("not_checked", "Accept this proposed space outline before using its assembly evidence.", space.id);
  if (!space.levelId) return unavailable("not_checked", "This space is not on a level.", space.id);
  const level = elements[space.levelId];
  if (!level) return unseen(complete, space.levelId);
  if (level.kind !== "level" || !Number.isFinite(level.elevationMm)) return unavailable("not_checked", "The space level has no usable datum.", space.levelId);
  const b = space.bounds;
  if (b.kind !== "outline" && b.kind !== "bounded") return unavailable("not_checked", "This read needs the space's own closed outline, not an aggregate or undrawn space.", space.id);
  if (b.kind === "bounded" && (b.open || b.levelId !== level.id)) return unavailable("not_checked", "The space no longer has a current closed outline on its level.", space.id);
  if (!containsPoint(b.outline, point)) return unavailable("not_checked", "Choose a probe point inside this space.", space.id);
  const areaM2 = outlineProblem(b.outline) === null ? spaceAreaM2(elements, space) : null;
  if (areaM2 === null || !Number.isFinite(areaM2) || areaM2 <= 0) return unavailable("not_checked", "This space has no usable plan area.", space.id);
  return {
    status: "read_at_point", spaceId: space.id, point: { x: mm(point.x), y: mm(point.y) },
    planArea: known(space.id, measure("area", areaM2, "m2")),
    levelDatum: known(level.id, mm(level.elevationMm)),
    statedCeilingHeight: statedHeight(space.id, space.ceilingHeightMm, "ceiling height"),
    statedSlabToSlabHeight: statedHeight(space.id, space.slabToSlabMm, "slab-to-slab height"),
    floorSlab: slabAt(elements, spec.floorSlabId, level.id, level.elevationMm, point, "floor", complete),
    ceiling: ceilingAt(elements, spec.ceilingId, space.id, level.id, level.elevationMm, point, complete),
    structureSlab: slabAt(elements, spec.structureSlabId, level.id, level.elevationMm, point, "structure", complete),
    roomFinish: finishAt(elements, spec.floorFinishId, level.id, point, complete, spec.finishLayerCatalogue),
  };
}
