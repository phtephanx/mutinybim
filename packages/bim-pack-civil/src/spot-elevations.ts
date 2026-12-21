// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  asElementId, draftElements, finish, guard, isLiveElement, refuse, TrackedReader,
  type BimElement, type ElementKindItem, type PlanGraphic, type UnitSystem,
} from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { siteElevationText } from "./units-text";
import { civilElevationFrame, civilViewElevationFrame } from "./vertical-datum";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";

/**
 * Spot elevations as civil objects: one surveyed or designed point of ground
 * (finished grade, a meet-existing tie-in, a top of curb) with its own
 * elevation and label. A TIN takes each one as a vertex
 * (`civil.build_grading_surface`), and a civil plan prints it as a cross and
 * its label in the same elevation frame as its contours.
 *
 * The elevation is stored in model millimetres, like feature-line vertices.
 * A standalone tag uses a verified vertical tie. It names the
 * site's vertical datum when one is set and says "datum not set" when not.
 * `basis` says where the value came from (a survey shot or a design value);
 * it is never assumed.
 */

export const SPOT_ELEVATION_KIND = "civil.spot_elevation";
export const CREATE_SPOT_ELEVATION = "civil.create_spot_elevation";

export const SPOT_ELEVATION_ROLES = ["grade", "meet", "top_of_curb"] as const;
export type SpotElevationRole = (typeof SPOT_ELEVATION_ROLES)[number];

export const SPOT_ELEVATION_BASES = ["survey", "design"] as const;
export type SpotElevationBasis = (typeof SPOT_ELEVATION_BASES)[number];

/** The label a spot prints when none is given: finished grade, meet existing, top of curb. */
export const DEFAULT_SPOT_LABEL: Readonly<Record<SpotElevationRole, string>> = { grade: "FG", meet: "ME", top_of_curb: "TC" };

const id = z.string().trim().min(1).max(120);
const spotFields = {
  role: z.enum(SPOT_ELEVATION_ROLES),
  label: z.string().trim().min(1).max(24),
  xMm: z.number().finite(),
  yMm: z.number().finite(),
  /** Model elevation, mm. */
  elevationMm: z.number().finite(),
  basis: z.enum(SPOT_ELEVATION_BASES),
};
// Keep future role and source codes on read. Only commands select from today's lists.
const recordSchema = z.object({
  kind: z.literal(SPOT_ELEVATION_KIND), id, levelId: id.optional(), ...spotFields,
  role: z.string().trim().min(1), basis: z.string().trim().min(1),
});
const commandSchema = z
  .object({ type: z.literal(CREATE_SPOT_ELEVATION), id, levelId: id.optional(), ...spotFields, label: spotFields.label.optional() })
  .strict();

export type SpotElevation = Omit<z.output<typeof recordSchema>, "kind">;

/** One stored spot elevation, or null when the record is not a whole one. */
export function readSpotElevation(record: object): SpotElevation | null {
  const parsed = recordSchema.safeParse(record);
  if (!parsed.success) return null;
  const { kind: _kind, ...spot } = parsed.data;
  return spot;
}

/** Every whole spot elevation in the model, in id order. */
export function readSpotElevations(elements: Readonly<Record<string, BimElement>>): SpotElevation[] {
  const out: SpotElevation[] = [];
  for (const el of Object.values(elements)) {
    if (!isLiveElement(el) || String(el.kind) !== SPOT_ELEVATION_KIND) continue;
    const spot = readSpotElevation(el);
    if (spot) out.push(spot);
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The spot's elevation on the site datum (mm) and the datum's name, or null when the site sets none. */
export function spotSiteElevation(
  spot: Pick<SpotElevation, "xMm" | "yMm" | "elevationMm">,
  elements: Readonly<Record<string, BimElement>>,
): { readonly elevationMm: number; readonly datum: string | null } {
  const frame = civilElevationFrame(elements, "datum");
  return { elevationMm: spot.elevationMm + frame.offsetMm, datum: frame.datum };
}

function labelAt(label: string, elevationMm: number, units: UnitSystem): string {
  return label + " " + siteElevationText(convert(elevationMm, "mm", "ft"), units);
}

/** A standalone spot label in the verified site datum, or project elevations if untied. */
export function spotElevationText(spot: SpotElevation, elements: Readonly<Record<string, BimElement>>, units: UnitSystem = "imperial"): string {
  return labelAt(spot.label, spotSiteElevation(spot, elements).elevationMm, units);
}

function spotPlanGraphics(spot: SpotElevation, elevationMm: number, scale: number, units: UnitSystem): PlanGraphic[] {
  // The same cross and label the grading annotations draw (`grading-annotations.ts`).
  const r = 1.5 * scale;
  const at = { x: spot.xMm, y: spot.yMm };
  return [
    { form: "line", a: { x: at.x - r, y: at.y }, b: { x: at.x + r, y: at.y }, pen: "thin" },
    { form: "line", a: { x: at.x, y: at.y - r }, b: { x: at.x, y: at.y + r }, pen: "thin" },
    { form: "text", at: { x: at.x + 2.2 * scale, y: at.y + 0.6 * scale }, text: labelAt(spot.label, elevationMm, units), heightMm: 2.0, rotationDeg: 0, anchor: "start" },
  ];
}

export const SPOT_ELEVATION_KIND_ROW: ElementKindItem = {
  kind: SPOT_ELEVATION_KIND,
  label: "Spot elevation",
  // A value at a point, not a built thing: never an IFC product (a survey point annotation is a later step).
  nature: "intent",
  upgrade: { newForOlderPeers: true },
  shape: {
    fields: [
      { name: "levelId", form: "text", optional: true },
      { name: "role", form: "text", authored: true },
      { name: "label", form: "text", authored: true },
      { name: "xMm", form: "number", authored: true },
      { name: "yMm", form: "number", authored: true },
      { name: "elevationMm", form: "number", authored: true },
      { name: "basis", form: "text", authored: true },
    ],
    accepts: (record) => readSpotElevation(record) !== null,
    points: (el) => {
      const spot = readSpotElevation(el);
      return spot ? [{ x: spot.xMm, y: spot.yMm }] : [];
    },
  },
  anchor: (el) => {
    const spot = readSpotElevation(el);
    return spot ? { x: spot.xMm, y: spot.yMm } : null;
  },
  read: (record) => readSpotElevation(record)
    ? { ok: true }
    : { ok: false, reason: "A spot elevation needs a role (grade, meet or top of curb), a label, a plan point, an elevation and where the elevation came from (survey or design)." },
  tagText: (el, elements, units = "imperial") => {
    const spot = readSpotElevation(el);
    if (!spot) return null;
    const { elevationMm, datum } = spotSiteElevation(spot, elements);
    return `${labelAt(spot.label, elevationMm, units)} (${datum ?? "datum not set"}, ${spot.basis})`;
  },
  pickShape: (el) => {
    const spot = readSpotElevation(el);
    return spot ? { form: "segment", a: { x: spot.xMm - 150, y: spot.yMm }, b: { x: spot.xMm + 150, y: spot.yMm }, halfWidthMm: 150 } : null;
  },
  planGraphics: (el, ctx) => {
    if (ctx.lookingUp) return [];
    if (ctx.discipline !== undefined && ctx.discipline !== "civil" && ctx.discipline !== "site") return [];
    const mode = ctx.viewHints?.civilSite?.mode;
    if (mode !== undefined && mode !== "grading" && mode !== "site_plan") return [];
    const spot = readSpotElevation(el);
    if (!spot) return null;
    const frame = civilViewElevationFrame(ctx.elements, ctx.viewHints?.civilSite);
    return spotPlanGraphics(spot, spot.elevationMm + frame.offsetMm, ctx.scale, ctx.unitSystem ?? "imperial");
  },
};

export const CREATE_SPOT_ELEVATION_COMMAND: PackCommandDef = {
  type: CREATE_SPOT_ELEVATION,
  schema: commandSchema,
  execute(model, command) {
    return guard(() => {
      const parsed = commandSchema.safeParse(command);
      if (!parsed.success) {
        refuse("invalid_value", "Give the spot an id, a role (grade, meet or top_of_curb), a plan point and an elevation in millimetres, and say whether the elevation is from a survey or the design.");
      }
      const { type: _type, ...given } = parsed.data;
      const reader = new TrackedReader(model);
      const spotId = asElementId(given.id);
      if (reader.find(spotId)) refuse("already_exists", `Element ${spotId} already exists. Choose another spot elevation ID.`, [spotId]);
      let partition: { level: string; zone: string; discipline: string } | undefined;
      if (given.levelId !== undefined) {
        const level = reader.get(asElementId(given.levelId));
        if (level.kind !== "level") refuse("wrong_kind", "Choose a level for this spot elevation.", [level.id]);
        partition = { level: level.name, zone: "Z1", discipline: "civil" };
      }
      const working = draftElements(model.elements);
      working[spotId] = {
        ...given,
        label: given.label ?? DEFAULT_SPOT_LABEL[given.role],
        kind: SPOT_ELEVATION_KIND,
        id: spotId,
        version: 0,
        authoredRev: {},
        ...(partition ? { partition } : {}),
      } as unknown as BimElement;
      return finish(reader, working, [spotId], [], () => [], {
        summary: [`Placed spot elevation ${spotId} (${given.role}, ${given.basis}).`],
      });
    });
  },
};
