import { qty, type Quantity } from "@permitzip/bim-units";
import { precastFamiliesText, precastSectionById, sectionKey, type PrecastSection } from "./sections-precast";

/**
 * A small wide-flange catalogue as type data. Values are the AISC Steel
 * Construction Manual, 16th Edition, Table 1-1 (W-shapes) dimensions and
 * properties, transcribed and not yet checked against the printed table
 * (`verified: false`, like an unverified space-use row).
 */

export interface WideFlangeSection {
  /** Catalogue key, as drawings write it ("W16X26"). */
  readonly id: string;
  readonly label: string;
  readonly depth: Quantity<"length">;
  readonly flangeWidth: Quantity<"length">;
  readonly webThickness: Quantity<"length">;
  readonly flangeThickness: Quantity<"length">;
  /** Nominal weight per length. Under standard gravity lb/ft of steel is lbf/ft of load, so it is a line load. */
  readonly weight: Quantity<"line_load">;
  readonly area: Quantity<"area">;
  /** Strong-axis second moment of area. */
  readonly ix: Quantity<"second_moment_of_area">;
  /** Strong-axis elastic section modulus. */
  readonly sx: Quantity<"section_modulus">;
  readonly source: string;
  readonly verified: boolean;
}

const AISC_TABLE_1_1 = "AISC Steel Construction Manual, 16th Ed., Table 1-1";

function w(
  id: string,
  depthIn: number,
  flangeWidthIn: number,
  webThicknessIn: number,
  flangeThicknessIn: number,
  weightPlf: number,
  areaIn2: number,
  ixIn4: number,
  sxIn3: number,
): WideFlangeSection {
  return Object.freeze({
    id,
    label: id.replace("X", "×"),
    depth: qty("length", depthIn, "in"),
    flangeWidth: qty("length", flangeWidthIn, "in"),
    webThickness: qty("length", webThicknessIn, "in"),
    flangeThickness: qty("length", flangeThicknessIn, "in"),
    weight: qty("line_load", weightPlf, "plf"),
    area: qty("area", areaIn2, "in2"),
    ix: qty("second_moment_of_area", ixIn4, "in4"),
    sx: qty("section_modulus", sxIn3, "in3"),
    source: AISC_TABLE_1_1,
    verified: false,
  });
}

export const WIDE_FLANGE_SECTIONS: readonly WideFlangeSection[] = Object.freeze([
  w("W8X31", 8.0, 8.0, 0.285, 0.435, 31, 9.13, 110, 27.5),
  w("W8X10", 7.89, 3.94, 0.17, 0.205, 10, 2.96, 30.8, 7.81),
  w("W10X33", 9.73, 7.96, 0.29, 0.435, 33, 9.71, 171, 35.0),
  w("W12X26", 12.2, 6.49, 0.23, 0.38, 26, 7.65, 204, 33.4),
  w("W14X22", 13.7, 5.0, 0.23, 0.335, 22, 6.49, 199, 29.0),
  w("W16X26", 15.7, 5.5, 0.25, 0.345, 26, 7.68, 301, 38.4),
  w("W18X35", 17.7, 6.0, 0.3, 0.425, 35, 10.3, 510, 57.6),
  w("W21X44", 20.7, 6.5, 0.35, 0.45, 44, 13.0, 843, 81.6),
  w("W24X55", 23.6, 7.01, 0.395, 0.505, 55, 16.2, 1350, 114),
]);

const BY_ID = new Map(WIDE_FLANGE_SECTIONS.map((s) => [s.id, s]));

/** "w16x26", "W16×26", " W16X26 " → the catalogue row; null for a section this catalogue lacks. */
export function sectionById(name: string): WideFlangeSection | null {
  const key = name.trim().toUpperCase().replace(/[×\s]/g, (c) => (c === "×" ? "X" : ""));
  return BY_ID.get(key) ?? null;
}

/** A member section from either catalogue: a rolled steel wide flange or a precast concrete shape. */
export type MemberSection = WideFlangeSection | PrecastSection;

/** True for a precast catalogue row. */
export function isPrecastSection(s: MemberSection | null | undefined): s is PrecastSection {
  return s !== null && s !== undefined && "family" in s;
}

/** The wide-flange or precast row a designation names ("W16X26", "12DT30", "IT32/20", "PC24X24"); null when neither catalogue has it. */
export function memberSectionById(name: string): MemberSection | null {
  return sectionById(name) ?? precastSectionById(name);
}

/**
 * Why a section name can't be used for a member, in words listing the
 * families available; null when it can. `member` narrows the precast
 * families to the ones that type that kind (a double tee is no column).
 */
export function sectionProblem(name: string, member: "beam" | "column"): string | null {
  const found = memberSectionById(name);
  if (found && (!isPrecastSection(found) || found.member === member)) return null;
  const steel = WIDE_FLANGE_SECTIONS.map((s) => s.id).join(", ");
  const what = found ? `"${sectionKey(name)}" is a precast ${found.member} section, not a ${member} section` : `"${name}" isn't a section in the Structural catalogue`;
  return `${what}. A ${member} takes a wide-flange steel section (${steel}) or ${precastFamiliesText(member)}.`;
}
