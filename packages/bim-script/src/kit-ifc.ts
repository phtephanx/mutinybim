import { asElementId, hostedOpenings, hostVoidsOf, keptProperty, keptSetsCurrent, keptSetsOf, meshFileBodies, meshFileBodyOf, meshFileInfoOf, roomBody, type IfcKeptSet, type IfcKeptValue, type MeshFileBounds } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { onWorking, sliceOf } from "./working";

/**
 * Reads of the data an imported element kept from its IFC file: every property set and quantity set the file gave it
 * (its type's merged under its own), with lists, ranges, choices, tables and quantities as the file wrote them. An
 * element that came in from a file keeps them when it converts to a native element; one drawn here has none.
 */

/** What an element kept from the file it was imported from, as `ifc.keptSets` reads it. */
export interface IfcKeptSetsRead {
  readonly elementId: string;
  /** The GlobalId it had in the file; null for an element that didn't come from one. */
  readonly ifcGlobalId: string | null;
  /**
   * True while the element is as it landed with the same openings in it, so its kept quantity sets still describe
   * it; false once it was edited or had a door or window added or taken out (an IFC export then leaves out its
   * quantity sets and the lengths, areas and volumes in its property sets). Its sets stay on it either way.
   */
  readonly quantitiesCurrent: boolean;
  readonly sets: readonly IfcKeptSet[];
}

/** A part whose shape is a mesh kept from its IFC file, as `ifc.mesh` reads it. */
export interface IfcMeshRead {
  readonly elementId: string;
  /** The part type that names the mesh file (the part's type, or the type itself when read by its id). */
  readonly typeId: string;
  /** The `mesh_file` record's id, and the file's content digest (`sha384:<hex>`): the file is kept beside the model under it. */
  readonly fileId: string;
  readonly digest: string;
  readonly format: "mbmesh";
  readonly bytes: number;
  readonly vertices: number;
  readonly triangles: number;
  /** In the part's own frame, millimetres. */
  readonly unit: "mm";
  readonly bounds: MeshFileBounds;
  /** Measured from the mesh: what it encloses (mm³) and its surface (mm²). */
  readonly volumeMm3: number;
  readonly areaMm2: number;
  /** Whether this host has the file loaded, so the part draws; a part whose file isn't loaded draws nothing. */
  readonly loaded: boolean;
  /** Always false: the part can be moved, copied, deleted and scheduled, but its shape can't be edited. */
  readonly shapeEditable: false;
}

/** One hole an imported wall or slab came in with, as `ifc.holes` reads it. */
export interface IfcHole {
  /** In a wall: the door, window or opening that cuts it, its kind and its GlobalId in the file (null: drawn here). */
  readonly elementId?: string;
  readonly openingType?: string;
  readonly ifcGlobalId?: string | null;
  /** In a wall: the hole along it from its start and above its base, mm. */
  readonly from?: number;
  readonly to?: number;
  readonly bottom?: number;
  readonly top?: number;
  /** In a slab: the hole's corners in plan, mm, and its area, m². */
  readonly corners?: readonly { readonly x: number; readonly y: number }[];
  readonly areaM2?: number;
}

/** The holes in a wall or slab, as `ifc.holes` reads them. */
export interface IfcHolesRead {
  readonly hostId: string;
  readonly kind: "wall" | "slab";
  /** The host's GlobalId in the file it was imported from; null when it was drawn here. */
  readonly ifcGlobalId: string | null;
  readonly holes: readonly IfcHole[];
}

const globalIdOf = (el: object): string | null => {
  const id = "provenance" in el ? (el.provenance as { ifcGlobalId?: unknown } | undefined)?.ifcGlobalId : undefined;
  return typeof id === "string" ? id : null;
};

/** A room's body as `ifc.roomBody` reads it: what an IFC export sweeps its IfcSpace to. */
export interface IfcRoomBodyRead {
  readonly roomId: string;
  /** Its floor above (negative: below) its level, mm. 0 when it sits on its level. */
  readonly floorOffsetMm: number;
  /**
   * Floor to ceiling, mm, as the room states it (a room brought in from an IFC file keeps its body's). Null: not
   * stated; an IFC export then sweeps it to the next storey, or to a display height it names in its report.
   */
  readonly heightMm: number | null;
}

function elementOf(ctx: ScriptContext, helper: string, elementId: string) {
  if (typeof elementId !== "string" || !elementId) throw new ScriptRunError(`${helper} needs an element id.`);
  return onWorking(ctx, helper, (model) => {
    const el = model.elements[elementId];
    if (!el || ("deleted" in el && el.deleted)) throw new ScriptRunError(`${helper}: there is no element ${elementId} in what this script reads. Read it (reads: { ids: ["${elementId}"] }) or check the id.`);
    return el;
  });
}

export const ifc = {
  /** Every property and quantity set the element kept from its IFC file; none for an element drawn here. Reads the model only. */
  keptSets(ctx: ScriptContext, elementId: string): IfcKeptSetsRead {
    const el = elementOf(ctx, "ifc.keptSets", elementId);
    const sets = onWorking(ctx, "ifc.keptSets", (model) => keptSetsOf(el, model.elements));
    const globalId = "provenance" in el ? el.provenance?.ifcGlobalId : undefined;
    const current = sets.length > 0 && onWorking(ctx, "ifc.keptSets", (model) => keptSetsCurrent(el, model.elements));
    return { elementId, ifcGlobalId: typeof globalId === "string" ? globalId : null, quantitiesCurrent: current, sets };
  },

  /** One kept property or quantity by set and name, as the file wrote it, or null when the element kept none of that name. Reads the model only. */
  keptValue(ctx: ScriptContext, elementId: string, set: string, name: string): IfcKeptValue | null {
    if (typeof set !== "string" || typeof name !== "string") throw new ScriptRunError("ifc.keptValue needs a set name and a property name: ifc.keptValue(ctx, id, \"Pset_WallCommon\", \"FireRating\").");
    const el = elementOf(ctx, "ifc.keptValue", elementId);
    return keptProperty(onWorking(ctx, "ifc.keptValue", (model) => keptSetsOf(el, model.elements)), set, name)?.value ?? null;
  },

  /**
   * The mesh file a part (or part type) takes its shape from, when it came in from an IFC file as a free-form mesh:
   * its digest, counts, box, volume and area, and whether it is loaded here. Null for any other element. Reads the
   * model only.
   */
  mesh(ctx: ScriptContext, elementId: string): IfcMeshRead | null {
    const el = elementOf(ctx, "ifc.mesh", elementId);
    return onWorking(ctx, "ifc.mesh", (model) => {
      const type = el.kind === "part_type" ? el : el.kind === "part" ? model.elements[el.typeId] : undefined;
      if (!type || type.kind !== "part_type") return null;
      const body = meshFileBodyOf(type.definition);
      if (!body) return null;
      const info = meshFileInfoOf(model.elements[body.fileId]);
      if (!info || info.digest !== body.contentHash) return null;
      return {
        elementId, typeId: type.id, fileId: body.fileId, digest: info.digest, format: info.format, bytes: info.bytes,
        vertices: info.vertices, triangles: info.triangles, unit: info.unit, bounds: info.bounds,
        volumeMm3: info.volumeMm3, areaMm2: info.areaMm2, loaded: meshFileBodies.has(info.digest), shapeEditable: false,
      };
    });
  },

  /**
   * The holes in a wall or a slab, each with where it came from: a wall's doors, windows and openings (an imported
   * opening nothing fills is a plain `opening` with the GlobalId of the file's opening element), each hole along the
   * wall and above its base; a slab's holes as corners in plan. Reads the model only.
   */
  holes(ctx: ScriptContext, hostId: string): IfcHolesRead {
    const el = elementOf(ctx, "ifc.holes", hostId);
    const r = (n: number) => Math.round(n * 10) / 10;
    if (el.kind === "slab") {
      const rings = el.placement?.kind === "area" ? el.placement.holes ?? [] : [];
      return { hostId, kind: "slab", ifcGlobalId: globalIdOf(el), holes: rings.map((ring) => ({ corners: ring.map((q) => ({ x: q.x, y: q.y })), areaM2: Math.round(Math.abs(ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length] ?? p; return sum + p.x * q.y - q.x * p.y; }, 0) / 2) / 1e4) / 100 })) };
    }
    if (el.kind !== "wall") throw new ScriptRunError(`ifc.holes reads a wall or a slab; ${hostId} is a ${el.kind}.`);
    const slice = sliceOf(ctx);
    if (slice && !sliceHoldsAll(slice, "opening")) {
      throw new ScriptReadError('To list all openings in a wall with ifc.holes, include "opening" in reads.kinds or set reads.all to true.');
    }
    return onWorking(ctx, "ifc.holes", (model) => {
      const voids = hostVoidsOf(model.elements, hostId);
      const holes = hostedOpenings(model.elements, asElementId(hostId)).flatMap((o): IfcHole[] => {
        const profile = voids.find((v) => v.elementId === o.id)?.profile;
        if (!profile || o.kind !== "opening") return [];
        const xs = profile.map((q) => q.x), ys = profile.map((q) => q.y);
        return [{ elementId: o.id, openingType: o.openingType, ifcGlobalId: globalIdOf(o), from: r(Math.min(...xs)), to: r(Math.max(...xs)), bottom: r(Math.min(...ys)), top: r(Math.max(...ys)) }];
      });
      return { hostId, kind: "wall", ifcGlobalId: globalIdOf(el), holes: holes.sort((a, b) => (a.from ?? 0) - (b.from ?? 0)) };
    });
  },

  /** A room's floor offset from its level and its stated height: the body an IFC export writes for it. Reads the model only. */
  roomBody(ctx: ScriptContext, roomId: string): IfcRoomBodyRead {
    const el = elementOf(ctx, "ifc.roomBody", roomId);
    if (el.kind !== "room") throw new ScriptRunError(`ifc.roomBody reads a room; ${roomId} is a ${el.kind}.`);
    const body = roomBody(el);
    return { roomId, floorOffsetMm: body.floorOffsetMm, heightMm: body.heightMm };
  },
};
