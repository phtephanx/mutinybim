import { levelElevationOf, partConnector, planHeadingDeg, resolveConnectors, worldConnector, type ModelState, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { onWorking } from "./working";

/**
 * Reads of a placed part in model terms: where it stands (its base height
 * above its level included) and where each of its connectors is and faces.
 * The connector read is the kernel's own (`partConnector`, what `route_run`
 * reads for a `to`/`from` on a part), so a route built from it meets the
 * connector exactly: the part's rotation, mount and parameter values are
 * already applied. Lengths are measures; directions are unit vectors on the
 * model's axes; headings are degrees counter-clockwise from east.
 */

const mmOf = (v: number): Measure => measure("length", Math.round(v * 1000) / 1000, "mm");

/** A placed part's placement, as `parts.placement` reads it. */
export interface PartPlacementRead {
  readonly id: string;
  readonly typeId: string;
  readonly mark: string;
  readonly levelId: string;
  /** The level's elevation above project zero. */
  readonly levelElevation: Measure;
  /** Insertion point in plan, model coordinates. */
  readonly x: Measure;
  readonly y: Measure;
  /** Height of its base above its level (`equipment.place`'s `height`; the part's `offsetMm`). */
  readonly base: Measure;
  /** Its base above project zero (the level's elevation plus `base`). */
  readonly baseElevation: Measure;
  /** Turn about the vertical, degrees counter-clockwise from east. */
  readonly rotationDeg: number;
}

/** A plan point, as route points take it. */
export interface PlanPointRead {
  readonly x: Measure;
  readonly y: Measure;
}

/** One connector of a placed part in model terms, as `parts.connectorAt` reads it. */
export interface PartConnectorRead {
  readonly partId: string;
  readonly connectorId: string;
  readonly label: string;
  readonly domain: string;
  readonly systemKind: string;
  readonly levelId: string;
  /** The connector's centre in plan, model coordinates. */
  readonly x: Measure;
  readonly y: Measure;
  /** Height above the part's level: what a route's `height` (and a point's) takes. */
  readonly z: Measure;
  /** Above project zero (the level's elevation plus `z`). */
  readonly elevation: Measure;
  /** Unit vector out of the part, on the model's axes. */
  readonly direction: { readonly x: number; readonly y: number; readonly z: number };
  /** Plan heading of `direction`, degrees counter-clockwise from east; null when it faces straight up or down. */
  readonly headingDeg: number | null;
  readonly size: { readonly shape: "round"; readonly diameter: Measure } | { readonly shape: "rect"; readonly width: Measure; readonly height: Measure } | { readonly shape: "none" };
  /**
   * A rectangular opening's width direction as the part is placed (its mount and rotation applied): a unit vector on
   * the model's axes, square to `direction`. Null for a round opening, one with no shape, or a type that declares none.
   */
  readonly widthAxis: { readonly x: number; readonly y: number; readonly z: number } | null;
  /** The run end or fitting it is joined to, or null when it is open. */
  readonly joinedTo: { readonly elementId: string; readonly port: string } | null;
  /** The part it belongs to. */
  readonly part: PartPlacementRead;
  /**
   * A plan point `distance` out along the connector's facing and `left` to the left of it (negative: right), for route
   * points square to the part. A connector facing straight up or down uses the part's own +X (its rotation) instead.
   */
  ahead(distance: Measure, left?: Measure): PlanPointRead;
}

function placedPart(model: ModelState, partId: string, helper: string): { part: PartInstance; type: PartTypeElement } {
  const el = model.elements[partId];
  if (!el) throw new ScriptRunError(`${helper}: there is no element ${partId} in this model (or in what the script reads; add "part" and "part_type" to reads.kinds).`);
  if (el.kind !== "part") throw new ScriptRunError(`${helper}: ${partId} is a ${el.kind}, not a placed part.`);
  if (el.planned !== undefined) throw new ScriptRunError(`${helper}: ${el.mark || partId} isn't placed yet, so it has no position; place it first.`);
  const type = model.elements[el.typeId];
  if (type?.kind !== "part_type") throw new ScriptRunError(`${helper}: ${el.mark || partId}'s part type ${el.typeId} isn't in what the script reads; add "part_type" to reads.kinds.`);
  return { part: el, type };
}

function placementRead(model: ModelState, part: PartInstance): PartPlacementRead {
  const level = levelElevationOf(model.elements, part.levelId);
  return {
    id: part.id,
    typeId: part.typeId,
    mark: part.mark,
    levelId: part.levelId,
    levelElevation: mmOf(level),
    x: mmOf(part.position.x),
    y: mmOf(part.position.y),
    base: mmOf(part.offsetMm),
    baseElevation: mmOf(level + part.offsetMm),
    rotationDeg: part.rotationDeg,
  };
}

/** `parts.placement`: where a placed part stands, its base height above its level included. */
export function partPlacement(ctx: ScriptContext, partId: string): PartPlacementRead {
  return onWorking(ctx, "parts.placement", (model) => placementRead(model, placedPart(model, partId, "parts.placement").part));
}

/** `parts.connectorAt`: one connector of a placed part, where it is and which way it faces, in model terms. */
export function partConnectorAt(ctx: ScriptContext, partId: string, connectorId: string): PartConnectorRead {
  return onWorking(ctx, "parts.connectorAt", (model) => {
    const { part, type } = placedPart(model, partId, "parts.connectorAt");
    const w = partConnector(part, type, connectorId);
    if (!w) {
      const ids = resolveConnectors(type.definition, part.values).map((c) => c.id);
      throw new ScriptRunError(`parts.connectorAt: ${part.mark || partId} has no connector "${connectorId}"; its connectors are ${ids.length > 0 ? ids.map((id) => `"${id}"`).join(", ") : "none"}.`);
    }
    const level = levelElevationOf(model.elements, part.levelId);
    const c = w.connector;
    const plan = Math.hypot(w.direction.x, w.direction.y);
    const heading = planHeadingDeg(w.direction);
    const headingDeg = heading === null ? null : (Math.round(heading * 1e6) / 1e6) % 360;
    const a = (part.rotationDeg * Math.PI) / 180;
    const fwd = heading === null ? { x: Math.cos(a), y: Math.sin(a) } : { x: w.direction.x / plan, y: w.direction.y / plan };
    const size: PartConnectorRead["size"] =
      c.shape === "round" && c.diameter !== undefined ? { shape: "round", diameter: mmOf(c.diameter) }
        : c.shape === "rect" && c.width !== undefined && c.height !== undefined ? { shape: "rect", width: mmOf(c.width), height: mmOf(c.height) }
          : { shape: "none" };
    const declared = c.shape === "rect" ? type.definition.connectors.find((d) => d.id === connectorId)?.widthAxis : undefined;
    const across = declared ? worldConnector(part, { ...c, direction: declared }).direction : null;
    const link = part.links?.[connectorId];
    const at = { x: w.position.x, y: w.position.y };
    return {
      partId: part.id,
      connectorId: c.id,
      label: c.label,
      domain: c.domain,
      systemKind: c.systemKind,
      levelId: part.levelId,
      x: mmOf(at.x),
      y: mmOf(at.y),
      z: mmOf(w.position.z),
      elevation: mmOf(level + w.position.z),
      direction: { x: w.direction.x, y: w.direction.y, z: w.direction.z },
      headingDeg,
      size,
      widthAxis: across ? { x: across.x + 0, y: across.y + 0, z: across.z + 0 } : null,
      joinedTo: link ? { elementId: link.elementId, port: link.port } : null,
      part: placementRead(model, part),
      ahead(distance: Measure, left?: Measure): PlanPointRead {
        const d = measureIn(distance, "mm");
        const l = left ? measureIn(left, "mm") : 0;
        if (!Number.isFinite(d) || !Number.isFinite(l)) throw new ScriptRunError("parts.connectorAt(...).ahead: distance and left must be finite lengths.");
        return { x: mmOf(at.x + d * fwd.x - l * fwd.y), y: mmOf(at.y + d * fwd.y + l * fwd.x) };
      },
    };
  });
}
