import { CLASS_SOLIDS_POINT, type CatalogueProfile } from "../kinds/class-solids-point";
import { activePackSet } from "../packs/scope";
import type { Beam, BimElement, Column, SectionPoint } from "../types";
import { elementTypeValue } from "./types";
import { sectionOutlineBox, sectionProperties } from "./member-section";

/**
 * Compare in section coordinates, before rotation, slope and placement. A view may
 * exaggerate thin flanges for legibility. It is never the catalogue of record.
 * Centre the arithmetic near the section to keep an off-axis outline precise.
 */
function signature(points: readonly SectionPoint[]) {
  const box = sectionOutlineBox(points);
  const local = points.map(({ x, y }) => ({ x: x - box.minX, y: y - box.minY }));
  const x = sectionProperties(local.map((p) => ({ x: p.y, y: p.x })));
  const y = sectionProperties(local);
  return {
    width: box.width, depth: box.depth, area: y.areaMm2,
    cx: x.cyMm / box.width, cy: y.cyMm / box.depth,
    rx2: x.ixMm4 / x.areaMm2, ry2: y.ixMm4 / y.areaMm2,
  };
}

/** Width/depth within 2 mm, catalogue area within 5% (fillets may be chords),
 * centroid within 5% of the box, both centroidal moments per unit area within
 * 10%. A block, channel, cross or Z cannot stand in for an I of the same size. */
function matches(outline: readonly SectionPoint[], profile: CatalogueProfile): boolean {
  // A single stored outline cannot represent any interior opening.
  if (profile.holes?.length) return false;
  const own = signature(outline);
  const ref = signature(profile.outline);
  return Math.abs(own.width - ref.width) <= 2 && Math.abs(own.depth - ref.depth) <= 2
    && Math.abs(own.area - (profile.areaMm2 ?? ref.area)) <= own.area * 0.05
    && Math.abs(own.cx - ref.cx) <= 0.05 && Math.abs(own.cy - ref.cy) <= 0.05
    && Math.abs(own.rx2 - ref.rx2) <= own.rx2 * 0.1 && Math.abs(own.ry2 - ref.ry2) <= own.ry2 * 0.1;
}

/** Only catalogues active for this model. No registry walk per edited member. */
export function memberCatalogues() {
  return activePackSet().memo("kernel.class_solids#catalogues", (set) =>
    set.items(CLASS_SOLIDS_POINT).flatMap((row) => row.sectionCatalogue ? [{ ...row.sectionCatalogue, classId: row.classId }] : []));
}

function catalogueName(el: Beam | Column, elements: Readonly<Record<string, BimElement>>, field: string, allowLabel = true): string {
  const value = elementTypeValue(elements, el, field);
  if (value !== undefined && typeof value !== "string") return "";
  return value?.trim() || (allowLabel && el.kind === "beam" ? el.sectionName.trim() : "");
}

/** A registered catalogue may still supply a drawing placeholder for an unknown name. */
export function hasSectionCatalogue(el: Beam | Column): boolean {
  return memberCatalogues().some((row) => row.kind === el.kind && row.classId === el.classId);
}

/** Whether an active catalogue has the section a stated value names, given the other values stated with it. */
export function namesCatalogueSection(field: string, name: string, values: Readonly<Record<string, unknown>>): boolean {
  return memberCatalogues().some((row) => row.field === field && row.lookup(name, (key) => values[key]) !== null);
}

/** The nominal profile in member coordinates. Never pick a winner between conflicting add-ons. */
export function catalogueSectionOf(el: Beam | Column, elements: Readonly<Record<string, BimElement>> = {}): (CatalogueProfile & { readonly name: string }) | null {
  let found: (CatalogueProfile & { readonly name: string }) | null = null;
  for (const catalogue of memberCatalogues()) {
    if (catalogue.kind !== el.kind) continue;
    // A plain beam can have an arbitrary drawing label. It only acquires a catalogue body from an
    // explicit field on the member or its type. Legacy labels belong to the catalogue's own class.
    const name = catalogueName(el, elements, catalogue.field, el.classId === catalogue.classId);
    const profile = name ? catalogue.lookup(name, (key) => elementTypeValue(elements, el, key)) : null;
    if (!profile) continue;
    if (found) return null;
    found = { ...profile, name };
  }
  return found;
}

/**
 * A plain or unclassed member can take its catalogue weight from a value, its
 * type or a beam label. Check the same sources on every write. A free label
 * that no catalogue recognises supplies no mass and can stay.
 */
export function incompatibleSection(el: Beam | Column, elements: Readonly<Record<string, BimElement>> = {}): { field: string; name: string } | null {
  if (!el.sectionOutline) return null;
  for (const catalogue of memberCatalogues()) {
    if (catalogue.kind !== el.kind) continue;
    const field = catalogue.field;
    const name = catalogueName(el, elements, field);
    if (!name) continue;
    const profile = catalogue.lookup(name, (key) => elementTypeValue(elements, el, key));
    // A void cannot inherit a solid catalogue profile's section properties or mass.
    if (profile && (el.sectionHole || !matches(el.sectionOutline, profile))) return { field, name };
  }
  return null;
}
