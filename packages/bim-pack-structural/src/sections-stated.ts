// SPDX-License-Identifier: Apache-2.0
import { lengthText, sectionProperties, symmetricISectionOutline, type SectionPoint, type UnitSystem } from "@permitzip/bim-kernel";
import { qty, STANDARD_GRAVITY, to, type Quantity } from "@permitzip/bim-units";
import { z } from "zod";
import type { WideFlangeSection } from "./sections";
import { parseHssDesignation } from "./hss-designation";
import { sectionKey } from "./sections-precast";

/**
 * A wide-flange section given with a member instead of taken from the
 * catalogue: a rolled shape the catalogue has no row for, or one read off an
 * old drawing or an out-of-print handbook.
 *
 * `struct.section` stays the member's section name. `struct.section_definition`
 * beside it, on the member or on its element type, holds that name again with
 * the published dimensions and where they came from, as compact JSON in mm,
 * N/m, mm², mm⁴ and mm³. A definition counts only for the name it carries, so
 * a member re-sectioned by name alone can never be drawn with the dimensions
 * of the section it had before.
 *
 * Area, Ix and Sx are optional. A property nobody gave is null here, never
 * worked out from the plates and passed off as published: the takeoff measures
 * the drawn outline, and a calculation that needs the property says it is missing.
 */

export const SECTION_DEFINITION_KEY = "struct.section_definition";
/** The longest stored definition (every text value's limit). */
export const SECTION_DEFINITION_MAX_LENGTH = 400;
export const SECTION_NAME_MAX_LENGTH = 40;
export const SECTION_SOURCE_MAX_LENGTH = 140;
/** The largest depth or flange width taken, mm: well past any rolled shape, short of a value typed in the wrong unit. */
const MAX_SIZE_MM = 2000;
/** Input sanity check against ideal plates, not a fabrication tolerance or design acceptance criterion. */
const AGREES_WITHIN = 0.1;
/** Structural steel, kg/m³. Only checks that a weight and its dimensions belong together. */
const STEEL_DENSITY = 7850;

/** A wide-flange section as its author gives it. */
export interface WideFlangeDefinition {
  /** As the drawing writes it ("W12X65"). */
  readonly name: string;
  readonly depth: Quantity<"length">;
  readonly flangeWidth: Quantity<"length">;
  readonly webThickness: Quantity<"length">;
  readonly flangeThickness: Quantity<"length">;
  /** Weight per length, as the source prints it. */
  readonly weight: Quantity<"line_load">;
  readonly area?: Quantity<"area">;
  /** Strong-axis second moment of area. */
  readonly ix?: Quantity<"second_moment_of_area">;
  /** Strong-axis elastic section modulus. */
  readonly sx?: Quantity<"section_modulus">;
  /** Where the dimensions were read ("Handbook, 1953 edition, p. 41"). */
  readonly source: string;
}

/** A section read from a definition: a catalogue row's shape, with null for each property nobody gave. */
export interface StatedWideFlangeSection extends Omit<WideFlangeSection, "area" | "ix" | "sx" | "verified"> {
  readonly area: Quantity<"area"> | null;
  readonly ix: Quantity<"second_moment_of_area"> | null;
  readonly sx: Quantity<"section_modulus"> | null;
  /** Nobody has checked it against its source here. */
  readonly verified: false;
  readonly stated: true;
}

const positive = z.number().finite().positive();
const storedDefinition = z.looseObject({
  name: z.string(),
  depth: positive,
  flangeWidth: positive,
  webThickness: positive,
  flangeThickness: positive,
  weight: positive,
  area: positive.optional(),
  ix: positive.optional(),
  sx: positive.optional(),
  source: z.string(),
});

/** An I section's corners from its plates, mm: centred across `x`, its top at `y = 0`. No root fillets. */
export function wideFlangeOutline(sec: Pick<WideFlangeSection, "depth" | "flangeWidth" | "webThickness" | "flangeThickness">): readonly SectionPoint[] {
  const outline = symmetricISectionOutline({
    verticalDatum: "top", widthMm: to(sec.flangeWidth, "mm"), depthMm: to(sec.depth, "mm"), webMm: to(sec.webThickness, "mm"), flangeMm: to(sec.flangeThickness, "mm"),
  });
  // Both the catalogue and sectionDefinitionProblem validate the plate dimensions before use.
  if (!outline) throw new RangeError("Invalid wide-flange dimensions");
  return outline;
}

const shown = (v: number): string => String(Number(v.toPrecision(3)));

/** Why a definition can't be a wide-flange section, in words; null when it can. */
export function sectionDefinitionProblem(def: WideFlangeDefinition, units?: UnitSystem): string | null {
  const name = def.name.trim();
  if (!name) return "a section given with its own dimensions needs the name its drawing or table uses";
  if (name.length > SECTION_NAME_MAX_LENGTH) return `a section name can have at most ${SECTION_NAME_MAX_LENGTH} characters`;
  if (parseHssDesignation(name)) return `"${name}" names a hollow section. Give the wide flange a name of its own`;
  const source = def.source.trim();
  if (!source) return `say where "${name}"'s dimensions come from (source: the handbook, its edition and page, or the drawing)`;
  if (source.length > SECTION_SOURCE_MAX_LENGTH) return `"${name}"'s source can have at most ${SECTION_SOURCE_MAX_LENGTH} characters`;
  const given = [["depth", def.depth], ["flangeWidth", def.flangeWidth], ["webThickness", def.webThickness], ["flangeThickness", def.flangeThickness], ["weight", def.weight], ["area", def.area], ["ix", def.ix], ["sx", def.sx]] as const;
  for (const [key, value] of given) if (value !== undefined && !(Number.isFinite(value) && value > 0)) return `"${name}"'s ${key} must be greater than zero`;
  const d = to(def.depth, "mm");
  const b = to(def.flangeWidth, "mm");
  if (d > MAX_SIZE_MM || b > MAX_SIZE_MM) return `"${name}" would be ${lengthText(d, units)} deep and ${lengthText(b, units)} wide. The largest accepted dimension is ${lengthText(MAX_SIZE_MM, units, { round: "down" })}. Please check the units.`;
  if (2 * def.flangeThickness >= def.depth) return `"${name}"'s two flanges are thicker than its depth; check flangeThickness and depth`;
  if (def.webThickness >= def.flangeWidth) return `"${name}"'s web is as thick as its flange is wide; check webThickness and flangeWidth`;
  // A number typed in the wrong unit or column shows up as one that doesn't belong to the plates drawn.
  const plates = sectionProperties(wideFlangeOutline(def));
  const plf = (kgPerM: number) => to(qty("line_load", kgPerM * STANDARD_GRAVITY, "N/m"), "plf");
  const kgPerM = (plates.areaMm2 / 1e6) * STEEL_DENSITY;
  const off = (value: number, plate: number) => Math.abs(value - plate) > plate * AGREES_WITHIN;
  const weight = to(def.weight, "N/m") / STANDARD_GRAVITY;
  if (off(weight, kgPerM)) return `"${name}"'s dimensions make about ${shown(plf(kgPerM))} lb/ft (${shown(kgPerM)} kg/m) of steel, not the ${shown(plf(weight))} lb/ft (${shown(weight)} kg/m) given; check the dimensions, the weight and their units`;
  const checks = [
    ["area", def.area === undefined ? undefined : to(def.area, "mm2"), plates.areaMm2, "mm²"],
    ["ix", def.ix === undefined ? undefined : to(def.ix, "mm4"), plates.ixMm4, "mm⁴"],
    ["sx", def.sx === undefined ? undefined : to(def.sx, "mm3"), plates.ixMm4 / (d / 2), "mm³"],
  ] as const;
  for (const [key, value, plate, unit] of checks) {
    if (value !== undefined && off(value, plate)) return `"${name}"'s ${key} is ${shown(value)} ${unit}, and its dimensions make about ${shown(plate)} ${unit}; check it, its unit and that it is the strong axis`;
  }
  return null;
}

const kept = (v: number): number => Number(v.toPrecision(9));

/** A checked definition as `struct.section_definition` stores it. */
export function encodeSectionDefinition(def: WideFlangeDefinition): string {
  return JSON.stringify({
    name: def.name.trim(),
    depth: kept(to(def.depth, "mm")),
    flangeWidth: kept(to(def.flangeWidth, "mm")),
    webThickness: kept(to(def.webThickness, "mm")),
    flangeThickness: kept(to(def.flangeThickness, "mm")),
    weight: kept(to(def.weight, "N/m")),
    ...(def.area === undefined ? {} : { area: kept(to(def.area, "mm2")) }),
    ...(def.ix === undefined ? {} : { ix: kept(to(def.ix, "mm4")) }),
    ...(def.sx === undefined ? {} : { sx: kept(to(def.sx, "mm3")) }),
    source: def.source.trim(),
  });
}

/** What a stored definition is: the section, or why it can't be used. */
export type SectionDefinitionReading = { readonly section: StatedWideFlangeSection } | { readonly problem: string };

function parse(text: string): SectionDefinitionReading {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { problem: "it isn't a section definition" };
  }
  const read = storedDefinition.safeParse(json);
  if (!read.success) return { problem: `its ${read.error.issues[0]?.path.join(".") || "record"} is missing or isn't a usable value` };
  const s = read.data;
  const def: WideFlangeDefinition = {
    name: s.name.trim(),
    depth: qty("length", s.depth, "mm"),
    flangeWidth: qty("length", s.flangeWidth, "mm"),
    webThickness: qty("length", s.webThickness, "mm"),
    flangeThickness: qty("length", s.flangeThickness, "mm"),
    weight: qty("line_load", s.weight, "N/m"),
    ...(s.area === undefined ? {} : { area: qty("area", s.area, "mm2") }),
    ...(s.ix === undefined ? {} : { ix: qty("second_moment_of_area", s.ix, "mm4") }),
    ...(s.sx === undefined ? {} : { sx: qty("section_modulus", s.sx, "mm3") }),
    source: s.source.trim(),
  };
  const problem = sectionDefinitionProblem(def);
  if (problem) return { problem };
  const { name, area = null, ix = null, sx = null, ...rest } = def;
  // Labelled as a catalogue row is: "W12X65" prints W12×65. A name written any other way stays as written.
  return { section: Object.freeze({ ...rest, id: name, label: name.replace(/(\d)[xX](?=\d)/g, "$1×"), area, ix, sx, verified: false as const, stated: true as const }) };
}

/** Definitions already read, by their text: members of one section share one text, and views ask for it on every draw. */
const READ = new Map<string, SectionDefinitionReading>();
const READ_LIMIT = 1024;

/** A stored `struct.section_definition`, or null when none is stored. */
export function readSectionDefinition(value: unknown): SectionDefinitionReading | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return { problem: "it isn't a section definition" };
  const hit = READ.get(value);
  if (hit) return hit;
  const out = parse(value);
  if (READ.size >= READ_LIMIT) READ.clear();
  READ.set(value, out);
  return out;
}

/** The section a stored definition gives for the member's section name; null when it gives none, or one for another name. */
export function statedSectionNamed(name: string, definition: unknown): StatedWideFlangeSection | null {
  const read = readSectionDefinition(definition);
  return read && "section" in read && sectionKey(read.section.id) === sectionKey(name) ? read.section : null;
}
