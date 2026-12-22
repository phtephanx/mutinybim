import type { BimElement, ElementId } from "@permitzip/bim-kernel";
import type { FieldPathInfo, FieldResolverDef } from "@permitzip/bim-pack/runtime";
import { elementTypeValue, readElementQuantityValue } from "@permitzip/bim-pack/runtime";
import { sectionNameOf } from "./frame";

/**
 * Structural fields a tag style can print (`{struct.section}`), as a row of
 * `FIELD_RESOLVER_POINT`. Dotted names, so no part's own parameter is shadowed.
 *
 * A field with no value answers nothing, so a style line or `[ … ]` group
 * around it drops with no gap. Nothing here is guessed: a missing section,
 * grade or camber is missing, never a default. A camber of 0 is a value (the
 * designer chose none): it stays stored but prints nothing, like an unset one.
 */

/** Legacy scripts wrote mm, library edits wrote inches. A nonzero unmarked value needs review. */
export function beamCamberInches(elements: Readonly<Record<string, BimElement>>, el: BimElement) {
  const value = readElementQuantityValue(elements, el, "struct.camber", "length", "in", ["camber"]);
  if (value === "unverified") return value;
  return value !== null && value > 0 && Math.round(value * 16) > 0 ? value : null;
}

const PATHS: readonly FieldPathInfo[] = [
  { path: "struct.section", label: "Member section", on: "class", classes: ["struct.beam_steel", "struct.column_steel", "struct.beam_precast", "struct.column_precast"], example: "W14X22" },
  { path: "struct.grade", label: "Steel grade as stored on the member", on: "class", classes: ["struct.beam_steel", "struct.column_steel"], example: "A992" },
  { path: "struct.camber", label: "Beam camber, inches (nothing when zero or unset)", on: "class", classes: ["struct.beam"], example: "3/4" },
  { path: "struct.reaction_start", label: "Reaction at the start end, kips", on: "class", classes: ["struct.beam_steel"], example: "15" },
  { path: "struct.reaction_end", label: "Reaction at the end end, kips", on: "class", classes: ["struct.beam_steel"], example: "15" },
  { path: "struct.studs", label: "Shear stud count", on: "class", classes: ["struct.beam_steel"], sourcePath: "struct.stud_count", example: "24" },
  { path: "struct.grade_note", label: "Special grade note you typed", on: "class", classes: ["struct.beam_steel", "struct.column_steel"], example: "65 KSI" },
];

export const N_PER_KIP = 4448.2216152605;

/** Kips as the shortest plain number: 15 → "15", 12.5 → "12.5", 7.349 → "7.3". Unit and load case stay out of it. */
export function kipsText(newtons: number): string {
  const kips = Math.round((newtons / N_PER_KIP) * 10) / 10;
  return String(Object.is(kips, -0) ? 0 : kips);
}

/** What this one member itself stores (reactions and notes belong to the member, never to its type). */
const ownValue = (el: BimElement, key: string): unknown => (el as { readonly values?: Readonly<Record<string, unknown>> }).values?.[key];

/** Inches to the nearest 1/16 as a plain fraction: 0.75 → "3/4", 1.5 → "1 1/2", 0 → "0". */
export function camberInchesText(inches: number): string {
  const sixteenths = Math.round(inches * 16);
  const whole = Math.trunc(sixteenths / 16);
  let n = sixteenths % 16;
  let d = 16;
  while (n !== 0 && n % 2 === 0) {
    n /= 2;
    d /= 2;
  }
  if (n === 0) return String(whole);
  return whole === 0 ? `${n}/${d}` : `${whole} ${n}/${d}`;
}

const textOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

function resolveStructuralTagField(elements: Readonly<Record<string, BimElement>>, elementId: string, path: string): { readonly value: string | number | null; readonly text: string } | null {
  const el = elements[elementId];
  if (!el || ("deleted" in el && el.deleted)) return null;
  if (el.kind !== "beam" && el.kind !== "column") return null;
  switch (path) {
    case "struct.section": {
      const name = sectionNameOf(elements, el);
      if (!name) return null;
      // The section as stored (W14X22), the way a drawing legend writes it, not the catalogue's typographic label (W14×22).
      return { value: name, text: name };
    }
    case "struct.grade": {
      const text = textOf(elementTypeValue(elements, el, "struct.grade"));
      return text ? { value: text, text } : null;
    }
    case "struct.camber": {
      if (el.kind !== "beam") return null;
      const inches = beamCamberInches(elements, el);
      if (inches === "unverified") return { value: null, text: "VERIFY UNITS" };
      if (inches === null) return null;
      return { value: inches, text: camberInchesText(inches) };
    }
    case "struct.reaction_start":
    case "struct.reaction_end": {
      if (el.kind !== "beam") return null;
      const raw = ownValue(el, path === "struct.reaction_start" ? "struct.reaction_start" : "struct.reaction_end");
      // Unknown stays unknown: only a number somebody stored prints, and a stored 0 is a real 0.
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return null;
      return { value: raw / N_PER_KIP, text: kipsText(raw) };
    }
    case "struct.studs": {
      if (el.kind !== "beam") return null;
      const raw = ownValue(el, "struct.stud_count");
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw <= 0) return null;
      return { value: raw, text: String(raw) };
    }
    case "struct.grade_note": {
      const text = textOf(ownValue(el, "struct.grade_note"));
      return text ? { value: text, text } : null;
    }
    default:
      return null;
  }
}

export const STRUCTURAL_TAG_FIELD_RESOLVER: FieldResolverDef = {
  id: "struct",
  resolveRank: 5,
  listRank: 30,
  paths: PATHS,
  resolve: (elements, elementId, path) => resolveStructuralTagField(elements, elementId, path),
  // Asked first: it answers only its own struct.* paths and passes on every other, so no row ahead of it can claim them with an empty answer.
  // The member's type holds defaults the tag reads through, so a type edit must refresh it.
  reads: (elements, elementId) => {
    const el = elements[elementId];
    return el && "typeId" in el && typeof el.typeId === "string" ? [el.typeId as ElementId] : [];
  },
};
