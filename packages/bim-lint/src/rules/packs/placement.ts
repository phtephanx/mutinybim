import { elementsOfKind, hostState, lengthText, unitSystemOf, type BimElement, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { growAabb } from "../../geometry/convex";
import { surfaceHoldsUp, type Surface } from "../../index-state";
import { clip, feet } from "../format";
import { bearsOnWall, containmentByWalls, outsideFootprint, standsOn, surfacesInBand } from "./footprint";
import { hostFinding } from "./spatial";

export { isSiteSlabName } from "./footprint";
import type { RuleContext, RuleDef } from "../registry";

/**
 * Where equipment sits against the building: inside it, on something, not
 * sunk into it (bug log #27). Surfaces are linked slabs, roofs and spaces
 * plus our own slabs, rooms, spaces and the roofs and decks add-ons draw (read through
 * their `kernel.surface_face` rows, as `surfacesAt` reads them). With no
 * surfaces near a part's height there is nothing to compare with, and these
 * rules stay quiet rather than guess.
 *
 * A part mounted on a face of a wall is held up by that wall, on whichever
 * face, so it is in the building wherever its centre falls: a wall cap or
 * a stone surround on the outside face of a facade stands past the slab's
 * edge by design. Whether it is still on the face is the floating rule's
 * (`hostFinding`), and when its wall is gone that rule says so.
 *
 * A part placed free (no host) whose body bears on the outside face of a
 * wall is held up by that wall too: an eave bracket row under a cornice, an
 * eyebrow pergola whose ledger is bolted to the facade, a sunshade or a
 * canopy. Its centre stands past the slab's edge by design, and re-hosting
 * it on the face would turn its local +Y into the room. Bearing means its
 * solid touches or overlaps the wall's solid within `tolerance_in` (default
 * 1/2 in.), measured on the wall's own rotated body (centreline, thickness
 * and direction, from its base to its top), never on axis-aligned boxes.
 * A part only near a wall, farther off than that, or touching no wall, is
 * still outside the building (`bearsOnWall`, in `footprint.ts`).
 */

const MM_PER_IN = 25.4;
/** A base sunk deeper than this is not "buried"; it is on the level below. */
const BURIED_MAX_MM = 1000;

export type Mounting = "standing" | "hung" | "unknown";

/**
 * Whether a part stands on a floor or roof (so it must sit on one) or hangs
 * (so a gap below it is normal). Its `mounting` value says so when set;
 * otherwise equipment whose duct connectors all face down (a downflow
 * rooftop unit) stands. Anything else is unknown and not checked.
 */
export function mountingOf(part: PartInstance, type: PartTypeElement): Mounting {
  const raw = part.values.mounting ?? type.definition.typeValues.mounting;
  const m = typeof raw === "string" ? raw.toLowerCase() : "";
  if (/floor|roof|grade|pad|curb|base|slab/.test(m)) return "standing";
  if (/ceiling|wall|hung|suspend|recess|surface|pendant/.test(m)) return "hung";
  const def = type.definition;
  if (def.category === "mechanical_equipment") {
    const ducts = def.connectors.filter((c) => c.domain === "duct");
    if (ducts.length > 0 && ducts.every((c) => c.direction[2] < 0 && Math.abs(c.direction[0]) < 1e-6 && Math.abs(c.direction[1]) < 1e-6)) return "standing";
  }
  if (def.category === "plumbing_fixture" && /floor/i.test(def.familyName)) return "standing";
  return "unknown";
}

/** A part mounted on a face of a wall that is there (ours or a linked model's). */
function onWallFace(ctx: RuleContext, part: PartInstance): boolean {
  const host = part.host;
  if (host?.kind !== "wall_face" && host?.kind !== "linked_wall_face") return false;
  return hostState(ctx.model, part).status !== "missing";
}

function isSite(part: PartInstance, type: PartTypeElement): boolean {
  const flag = (v: unknown) => v === true || (typeof v === "string" && /^(site|true|yes)$/i.test(v));
  return flag(part.values.site) || flag(type.definition.typeValues.site) || flag(part.values.location);
}

interface Placed {
  readonly part: PartInstance;
  readonly type: PartTypeElement;
  readonly cx: number;
  readonly cy: number;
  readonly bottom: number;
}

function placed(ctx: RuleContext, el: BimElement): Placed | null {
  if (el.kind !== "part") return null;
  const type = ctx.model.elements[el.typeId];
  if (type?.kind !== "part_type") return null;
  const body = ctx.body(el.id);
  if (!body) return null;
  return { part: el, type, cx: (body.box.min.x + body.box.max.x) / 2, cy: (body.box.min.y + body.box.max.y) / 2, bottom: body.box.min.z };
}

function edgeDistance(x: number, y: number, poly: Surface["outline"]): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j] as { x: number; y: number };
    const b = poly[i] as { x: number; y: number };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-9)));
    best = Math.min(best, Math.hypot(a.x + t * dx - x, a.y + t * dy - y));
  }
  return best;
}

function surfaceLabel(s: Surface): string {
  return `${s.name}${s.linked ? " (linked)" : ""}`;
}

function bandSurfacesNear(ctx: RuleContext, p: Placed): Surface[] {
  return surfacesInBand(ctx, p.part.id, p.cx, p.cy, p.bottom);
}

/** Floor elevations of our levels and the linked models' storeys. */
function levelElevations(ctx: RuleContext): number[] {
  const out = elementsOfKind(ctx.model.elements, "level").map((l) => l.elevationMm);
  for (const m of ctx.linked) for (const s of m.storeys) out.push(s.elevationMm);
  return out;
}

/**
 * True when a level's floor lies above the surface and at or below the part's
 * own level, so the surface belongs to a level below the part: a Level 1 room
 * or the grass under a roof-top unit is not what the unit stands on. The
 * part's own floor or roof isn't modeled there, and that is not "floating".
 */
function onLowerLevel(s: Surface, ownLevelMm: number, levels: readonly number[], tol: number): boolean {
  const top = standsOn(s);
  return levels.some((e) => e > top + tol && e <= ownLevelMm + tol);
}

function ownLevelElevation(ctx: RuleContext, p: Placed): number {
  const level = ctx.model.elements[p.part.levelId];
  return level?.kind === "level" ? level.elevationMm : p.bottom;
}

function at(ctx: RuleContext, p: Placed) {
  return { level: ctx.levelNameOf(p.part), x_ft: feet(p.cx), y_ft: feet(p.cy), z_ft: feet(p.bottom) };
}

/**
 * The surface a standing part rests on: the highest one under its centre
 * that holds it up (a top at or below its base, within tolerance; one of our
 * roofs from its underside up), on the part's own level. "lower" when
 * everything under it is on a level below.
 */
function hostUnder(ctx: RuleContext, p: Placed): Surface | "lower" | null {
  const tol = ctx.config.tolerance_in * MM_PER_IN;
  const levels = levelElevations(ctx);
  const own = ownLevelElevation(ctx, p);
  let best: Surface | null = null;
  let lower = false;
  for (const s of ctx.surfacesAt(p.cx, p.cy)) {
    const top = standsOn(s);
    if (!surfaceHoldsUp(s, p.bottom, tol) || (s.elementId !== null && !ctx.coexists(p.part.id, s.elementId))) continue;
    if (onLowerLevel(s, own, levels, tol)) {
      lower = true;
      continue;
    }
    if (!best || top > standsOn(best)) best = s;
  }
  return best ?? (lower ? "lower" : null);
}

export const placementRules: readonly RuleDef[] = [
  {
    id: "outside-building",
    version: 6,
    pack: "placement",
    severity: "error",
    title: "Equipment outside the modeled footprint: over or under no slab, roof, space or room of the building",
    scope: "element",
    kinds: ["part"],
    reads: ["wall", "room", "space"],
    run: (ctx, el) => {
      const p = placed(ctx, el);
      if (!p || isSite(p.part, p.type) || onWallFace(ctx, p.part)) return;
      const band = bandSurfacesNear(ctx, p);
      if (band.length === 0) return;
      // Inside the footprint: over (or under) any slab, roof, space or room of the building at this point, on any level.
      // A rooftop unit over our own roof, or over the floors below it with no roof drawn, is inside; the site's slabs are not the building.
      if (!outsideFootprint(ctx, p.part.id, p.cx, p.cy)) return;
      // Bolted to the outside face of a wall (an eave bracket row, a pergola's ledger, a sunshade): the wall holds it up.
      if (bearsOnWall(ctx, p.part)) return;
      // Slabs and traced rooms can both be partial. Their nearest edge measures
      // the gap in modeled coverage, not the distance to a safe placement.
      const roomsOnly = band.every((s) => s.kind === "room" || s.kind === "space");
      // Only rooms to go on: a corridor nobody has traced is not proof of outside. The walls on its level say which it is.
      const byWalls = roomsOnly ? containmentByWalls(ctx, p.part, p.cx, p.cy, band) : null;
      if (byWalls?.kind === "inside") return;
      let nearest: Surface | null = null;
      let d = Infinity;
      for (const s of band) {
        const e = edgeDistance(p.cx, p.cy, s.outline);
        if (e < d) {
          d = e;
          nearest = s;
        }
      }
      const name = ctx.name(el.id);
      const distance = lengthText(d, unitSystemOf(ctx.model));
      const unconfirmed = byWalls?.kind === "unconfirmed" ? byWalls : null;
      const where = nearest ? surfaceLabel(nearest) : null;
      const text = unconfirmed
        ? `${name} can't be confirmed inside the building: it is outside every modeled room on its level, and ${unconfirmed.why === "gap" ? "the walls round it leave a gap" : "the walls round it touch no modeled room"}`
        : roomsOnly
          ? `${name} is outside every room on its level: ${distance} past ${where ?? "the nearest room"}`
          : `${name} is outside the modeled footprint, ${distance} past the edge of ${where ?? "the nearest floor or roof"}`;
      ctx.emit({
        rule: "outside-building",
        severity: unconfirmed ? "warning" : "error",
        elementIds: [el.id],
        ...(nearest?.linked ? { linked: [nearest.linked] } : {}),
        at: at(ctx, p),
        message: clip(text),
        fix: unconfirmed
          ? { tool: "bim_move_elements", hint: unconfirmed.why === "gap" ? "Close the gap in the walls round it, or trace the room it stands in, then recheck." : "Trace the room it stands in (Room from walls), or tie its walls to the building, then recheck." }
          : { tool: "bim_move_elements", hint: "Verify model coverage and alignment on this level before moving the equipment." },
      });
    },
  },
  {
    id: "floating-equipment",
    version: 4,
    pack: "placement",
    severity: "warning",
    title: "Standing equipment above the surface under it (or its stated host and curb), or with nothing under it",
    scope: "element",
    kinds: ["part"],
    reads: ["space"],
    run: (ctx, el) => {
      const hosted = hostFinding(ctx, el);
      if (hosted !== undefined) {
        if (hosted) ctx.emit(hosted);
        return;
      }
      const p = placed(ctx, el);
      if (!p || isSite(p.part, p.type) || mountingOf(p.part, p.type) !== "standing") return;
      if (bandSurfacesNear(ctx, p).length === 0) return;
      const tol = ctx.config.tolerance_in * MM_PER_IN;
      // Outside the footprint and bearing on a wall's outside face: the wall holds it up, as outside-building reads it.
      if (outsideFootprint(ctx, p.part.id, p.cx, p.cy) && bearsOnWall(ctx, p.part)) return;
      const host = hostUnder(ctx, p);
      if (host === "lower") return;
      const name = ctx.name(el.id);
      if (!host) {
        ctx.emit({ rule: "floating-equipment", severity: "warning", elementIds: [el.id], at: at(ctx, p), message: clip(`${name} has no floor, roof or curb under it`), fix: { tool: "bim_move_elements", hint: `move ${name} onto a roof or floor` } });
        return;
      }
      const gap = p.bottom - standsOn(host);
      if (gap <= tol) return;
      const units = unitSystemOf(ctx.model);
      const gapText = lengthText(gap, units);
      ctx.emit({
        rule: "floating-equipment",
        severity: "warning",
        elementIds: [el.id],
        ...(host.linked ? { linked: [host.linked] } : {}),
        at: at(ctx, p),
        message: clip(`${name} floats ${gapText} above ${surfaceLabel(host)} (top ${lengthText(standsOn(host), units)})`),
        fix: { tool: "bim_set_part_host", hint: clip(`stand ${name} on ${surfaceLabel(host)} with a ${gapText} curb, or lower it ${gapText}`, 120) },
      });
    },
  },
  {
    id: "buried-equipment",
    version: 1,
    pack: "placement",
    severity: "warning",
    title: "Standing equipment sunk into the surface under it",
    scope: "element",
    kinds: ["part"],
    run: (ctx, el) => {
      const p = placed(ctx, el);
      if (!p || isSite(p.part, p.type) || mountingOf(p.part, p.type) !== "standing") return;
      const tol = ctx.config.tolerance_in * MM_PER_IN;
      for (const s of ctx.surfacesAt(p.cx, p.cy)) {
        // Our roofs and decks: a unit set on a roof from its underside up stands on it (`faceHoldsUp`), so its thickness
        // is not a pit. This rule keeps to slabs and linked surfaces, as before roofs and decks were read.
        if (s.kind === "space" || s.kind === "room" || s.faceRole) continue;
        const sunk = s.top - p.bottom;
        if (sunk <= tol || sunk > BURIED_MAX_MM || s.bottom >= p.bottom + sunk) continue;
        const name = ctx.name(el.id);
        const units = unitSystemOf(ctx.model);
        const sunkText = lengthText(sunk, units);
        ctx.emit({
          rule: "buried-equipment",
          severity: "warning",
          elementIds: [el.id],
          ...(s.linked ? { linked: [s.linked] } : {}),
          at: at(ctx, p),
          message: clip(`${name} is sunk ${sunkText} into ${surfaceLabel(s)} (top ${lengthText(s.top, units)})`),
          fix: { tool: "bim_set_parameters", hint: `raise ${name} by ${sunkText} (offset)` },
        });
        return;
      }
    },
  },
  {
    id: "no-host",
    version: 1,
    pack: "placement",
    severity: "warning",
    title: "A ceiling air terminal with no ceiling at its height",
    scope: "element",
    kinds: ["part"],
    available: (ctx) => (ctx.hasNativeCeilings || ctx.linked.some((m) => m.elements.some((e) => e.kind === "covering")) ? null : "No ceilings in this model or its linked models to host terminals"),
    run: (ctx, el) => {
      const p = placed(ctx, el);
      if (!p || p.type.definition.category !== "air_terminal") return;
      const body = ctx.body(el.id);
      if (!body) return;
      const reach = 150;
      const linkedCeiling = ctx.bodiesNear(growAabb(body.box, reach)).some((b) => b.linkedKind === "covering");
      const level = p.part.partition?.level;
      const nativeCeiling = ctx.nativeCeilings().some((id) => {
        const e = ctx.model.elements[id];
        return e?.kind === "component" && (!level || e.partition?.level === level) && Math.abs(p.cx - e.position.x) <= e.size.x / 2 && Math.abs(p.cy - e.position.y) <= e.size.y / 2;
      });
      const hosted = linkedCeiling || nativeCeiling;
      if (hosted) return;
      const name = ctx.name(el.id);
      ctx.emit({ rule: "no-host", severity: "warning", elementIds: [el.id], at: at(ctx, p), message: clip(`${name} has no ceiling within ${lengthText(reach, unitSystemOf(ctx.model))} of it`), fix: { tool: "bim_set_parameters", hint: `set ${name}'s height to the ceiling's` } });
    },
  },
];
