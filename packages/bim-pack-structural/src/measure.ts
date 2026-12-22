import { rectangularTube } from "./hss-designation";
import { catalogueSectionOf, columnVerticalSpan, lineLengthsMm, elementsOfKind, memberSectionAreaMm2, QTO_MASS_PER_LENGTH_KEY, QTO_UNIT_MASS_KEY, sectionProperties, type BimElement, type MeasureDef, type MeasureRuleDef } from "@permitzip/bim-kernel";
import { elementTypeValue } from "@permitzip/bim-pack/runtime";
import { to } from "@permitzip/bim-units";
import { footingButtReads, footingFootprintMm2, footingMeasuredAreaMm2, footingThicknessMm, footingVolumeMm3, pedestalHeightMm, pedestalIsRound, pileLengthMm, precastBlockoutsOf, precastSectionOf, statedFootingThicknessMm } from "./bodies";
import { blockedOutVolumeMm3 } from "./blockouts";
import { sectionNameOf, steelSectionOf, STANDARD_GRAVITY } from "./frame";
import { wideFlangeOutline } from "./sections-stated";

/**
 * The Structural add-on's measure rules (`kernel.measure_rule`): what a
 * member's section and a footing's thickness add to the takeoff. The kernel's
 * own beam rule measures a plain beam as width × depth; these rules, chosen
 * by class before it, measure a sectioned member by its section.
 *
 * - Steel beams and columns: volume = section area × length, weight = section
 *   weight × length. A section given with its own dimensions but no published
 *   area is measured by its plates, without fillets.
 * - A plain beam (no steel or precast class) whose section name, its own or
 *   its type's `struct.section`, is in either catalogue: measured by that
 *   section, as its class would be, not by its width × depth box. Any other
 *   plain beam falls through to the kernel's rectangle.
 * - Precast beams and columns: volume = catalogue profile area × plan span or height (the
 *   same outline the 3D body extrudes), weight = volume × the row's unit weight. A
 *   precast beam's blockouts (`struct.blockouts`) come off both, as the body leaves them out.
 * - Pad footings: volume = width × depth × thickness.
 * - Other footings: the same, from a stated thickness only.
 *
 * A type's own `qto.mass_per_length` / `qto.unit_mass` still wins for weight.
 * Values are SI (m, m², m³, ea, kg), as every measure rule's are.
 */

type Elements = Readonly<Record<string, BimElement>>;

const MM_PER_M = 1000;
const MM2_PER_M2 = 1e6;
const MM3_PER_M3 = 1e9;

const COUNT: MeasureDef = { key: "qto.count", kind: "count", unit: "ea", from: "one per element", label: "Count" };
const VOLUME_SECTION: MeasureDef = { key: "qto.volume", kind: "volume", unit: "m3", from: "section area × length (its own outline's area, else its catalogue section's; a section given with its own dimensions and no area counts its plates without fillets; plan span for a plumb precast profile)", label: "Volume" };
const MASS_SECTION: MeasureDef = { key: "qto.mass", kind: "mass", unit: "kg", from: `section weight × length (or the type's ${QTO_MASS_PER_LENGTH_KEY})`, label: "Weight" };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Section area (m²) and weight (kg per m) of a member's catalogue section, steel or precast; null when it names none. `plumb` marks a precast profile, swept with plumb ends. */
function sectionAreaAndMass(elements: Elements, el: BimElement): { readonly areaM2: number; readonly kgPerM: number | null; readonly plumb: boolean } | null {
  // A member with its own outline (from an IFC file) is drawn from it, so it is measured by it too: its area, swept
  // with plumb ends. Its weight is its named steel section's, when it names one (the importer names one only when the
  // outline's size matches it); a precast or unnamed outline has no weight here.
  const ownMm2 = memberSectionAreaMm2(el);
  if (ownMm2 !== null) {
    const steel = steelSectionOf(elements, el);
    return { areaM2: ownMm2 / 1e6, kgPerM: steel ? to(steel.weight, "N/m") / STANDARD_GRAVITY : null, plumb: true };
  }
  const precast = precastSectionOf(elements, el);
  if (precast) return { areaM2: to(precast.area, "m2"), kgPerM: to(precast.area, "m2") * to(precast.density, "kg/m3"), plumb: true };
  // A free label on an unprofiled plain beam does not turn its rectangular body into a steel shape.
  // Use the same explicit instance/type selection as exchange. Classified steel retains its legacy name.
  const tube = el.kind === "column" ? rectangularTube(sectionNameOf(elements, el)) : null;
  if (tube) return { areaM2: tube.areaMm2 / MM2_PER_M2, kgPerM: null, plumb: true };
  const steel = el.kind === "beam" && el.classId !== "struct.beam_steel" && !catalogueSectionOf(el, elements) ? null : steelSectionOf(elements, el);
  // A section given without its published area is measured by its drawn plates, as a member with its own outline is.
  if (steel) return { areaM2: steel.area === null ? sectionProperties(wideFlangeOutline(steel)).areaMm2 / MM2_PER_M2 : to(steel.area, "m2"), kgPerM: to(steel.weight, "N/m") / STANDARD_GRAVITY, plumb: false };
  return null;
}

function withMass(out: Record<string, number>, elements: Elements, el: BimElement, lengthM: number, kgPerM: number | null, sweepM = lengthM): void {
  const perLength = num(elementTypeValue(elements, el, QTO_MASS_PER_LENGTH_KEY));
  if (perLength !== null) out["qto.mass"] = perLength * lengthM;
  else if (kgPerM !== null) out["qto.mass"] = kgPerM * sweepM;
}

const BEAM_SECTION_MEASURES: readonly MeasureDef[] = [{ key: "qto.length", kind: "length", unit: "m", from: "centreline length", label: "Length", primary: true }, COUNT, VOLUME_SECTION, MASS_SECTION];

function measureSectionedBeam(el: BimElement, elements: Elements): Readonly<Record<string, number>> {
  if (el.kind !== "beam") return {};
  const { planMm, lengthMm } = lineLengthsMm(el);
  const length = lengthMm / MM_PER_M;
  const out: Record<string, number> = { "qto.length": length, "qto.count": 1 };
  const sec = sectionAreaAndMass(elements, el);
  // The tee mesh has plumb ends. Its density applies to its enclosed volume.
  // A specified mass per metre and rolled steel weights follow the actual line.
  const sweepM = el.classId === "struct.beam_precast" || sec?.plumb === true ? planMm / MM_PER_M : length;
  const precast = el.classId === "struct.beam_precast" ? precastSectionOf(elements, el) : null;
  const blockouts = precast ? precastBlockoutsOf(el, precast) : null;
  if (precast && blockouts && sweepM > 0) {
    // What the blocked-out body holds: each stretch's section area × its plan length. Its weight is that volume's.
    const volumeM3 = blockedOutVolumeMm3(precast.profile, blockouts, planMm) / MM3_PER_M3;
    out["qto.volume"] = volumeM3;
    withMass(out, elements, el, length, (to(precast.density, "kg/m3") * volumeM3) / sweepM, sweepM);
    return out;
  }
  if (sec) out["qto.volume"] = sec.areaM2 * sweepM;
  withMass(out, elements, el, length, sec?.kgPerM ?? null, sweepM);
  return out;
}

export const SECTIONED_BEAM_MEASURE_RULE: MeasureRuleDef = {
  id: "struct.beam_section",
  label: "Steel and precast beams",
  classes: ["struct.beam_steel", "struct.beam_precast"],
  measures: BEAM_SECTION_MEASURES,
  measure: measureSectionedBeam,
};

/**
 * A plain beam that names a catalogue section (an inverted tee drawn as a
 * plain beam with a type whose `struct.section` is "IT42/24"): its section's
 * area, not the width × depth box around it. `appliesTo` leaves every other
 * plain beam to the kernel's rectangle (`kernel.beam`), so a beam with no
 * catalogue section keeps that basis and one with no size still has no volume.
 */
export const NAMED_SECTION_BEAM_MEASURE_RULE: MeasureRuleDef = {
  id: "struct.beam_named_section",
  label: "Beams that name a catalogue section",
  classes: ["struct.beam"],
  appliesTo: (el, elements) => el.kind === "beam" && sectionAreaAndMass(elements, el) !== null,
  measures: BEAM_SECTION_MEASURES,
  measure: measureSectionedBeam,
};

export const SECTIONED_COLUMN_MEASURE_RULE: MeasureRuleDef = {
  id: "struct.column_section",
  label: "Steel and precast columns",
  classes: ["struct.column_steel", "struct.column_precast"],
  measures: [{ ...COUNT, primary: true }, { key: "qto.length", kind: "length", unit: "m", from: "column height (base offset to top constraint or height)", label: "Length" }, { ...VOLUME_SECTION, from: "section area × height (its own outline's area, else its catalogue section's; width × depth when it has neither)" }, MASS_SECTION],
  reads(_el, elements) {
    return elementsOfKind(elements, "level").map((l) => l.id);
  },
  measure(el, elements) {
    if (el.kind !== "column") return {};
    const lvl = el.placement?.levelId ? elements[el.placement.levelId] : undefined;
    const span = columnVerticalSpan(elements, el, lvl?.kind === "level" ? lvl.elevationMm : 0);
    const length = span.heightMm / MM_PER_M;
    const out: Record<string, number> = { "qto.count": 1, "qto.length": length };
    const sec = sectionAreaAndMass(elements, el);
    const areaM2 = sec?.areaM2 ?? (el.size.x > 0 && el.size.y > 0 ? (el.size.x * el.size.y) / MM2_PER_M2 : null);
    if (areaM2 !== null && length > 0) out["qto.volume"] = areaM2 * length;
    const unit = num(elementTypeValue(elements, el, QTO_UNIT_MASS_KEY));
    if (unit !== null) out["qto.mass"] = unit;
    else withMass(out, elements, el, length, sec?.kgPerM ?? null);
    return out;
  },
};

export const PAD_FOOTING_MEASURE_RULE: MeasureRuleDef = {
  id: "struct.pad_footing",
  label: "Pad footings",
  classes: ["struct.footing_pad"],
  measures: [
    { ...COUNT, primary: true },
    { key: "qto.area", kind: "area", unit: "m2", from: "plan footprint", label: "Footprint" },
    { key: "qto.volume", kind: "volume", unit: "m3", from: `plan footprint (width × depth, or the exact outline area) × thickness (struct.footing_thickness_mm, else 18 in.); a stepped bottom is the sum of its depth slabs; a strip that butts to pads counts only the concrete outside them`, label: "Volume" },
    { key: "qto.mass", kind: "mass", unit: "kg", from: `count × the type's unit weight (${QTO_UNIT_MASS_KEY})`, label: "Weight" },
  ],
  reads: (el, elements) => footingButtReads(elements, el),
  measure(el, elements) {
    if (el.kind !== "component") return {};
    const footprint = footingFootprintMm2(el);
    if (footprint === null) return {};
    const areaM2 = footingMeasuredAreaMm2(elements, el, footprint) / MM2_PER_M2;
    const volumeMm3 = footingVolumeMm3(elements, el, footingThicknessMm(elements, el));
    const out: Record<string, number> = { "qto.count": 1, "qto.area": areaM2, ...(volumeMm3 !== null ? { "qto.volume": volumeMm3 / MM3_PER_M3 } : {}) };
    const unit = num(elementTypeValue(elements, el, QTO_UNIT_MASS_KEY));
    if (unit !== null) out["qto.mass"] = unit;
    return out;
  },
};

/** A draft pile still has a plan symbol, but no billable quantity until its shaft is defined. */
const PILE_MEASURE_RULE: MeasureRuleDef = {
  id: "struct.pile",
  label: "Round piles",
  classes: ["struct.pile"],
  measures: [
    { ...COUNT, primary: true },
    { key: "qto.length", kind: "length", unit: "m", from: "shaft length", label: "Length" },
    { key: "qto.area", kind: "area", unit: "m2", from: "circular footprint", label: "Footprint" },
    { ...VOLUME_SECTION, from: "circular footprint × shaft length" },
    { ...MASS_SECTION, from: "specified unit weight or weight per metre × shaft length" },
  ],
  measure(el, elements) {
    if (el.kind !== "component" || !Number.isFinite(el.size.x) || el.size.x <= 0) return {};
    const mm = pileLengthMm(elements, el);
    if (mm === null) return {};
    const length = mm / MM_PER_M;
    const area = Math.PI * (el.size.x / (2 * MM_PER_M)) ** 2;
    const out: Record<string, number> = { "qto.count": 1, "qto.length": length, "qto.area": area, "qto.volume": area * length };
    const unit = num(elementTypeValue(elements, el, QTO_UNIT_MASS_KEY));
    if (unit !== null) out["qto.mass"] = unit;
    else withMass(out, elements, el, length, null);
    return out;
  },
};

/** Foundation pedestals: count, footprint, volume and height from the stated height only; none is assumed. */
export const PEDESTAL_MEASURE_RULE: MeasureRuleDef = {
  id: "struct.pedestal",
  label: "Foundation pedestals",
  classes: ["struct.pedestal"],
  measures: [
    { ...COUNT, primary: true },
    { key: "qto.height", kind: "length", unit: "m", from: "struct.pedestal_height_mm", label: "Height" },
    { key: "qto.area", kind: "area", unit: "m2", from: "plan footprint (width × depth, or a circle of the width as diameter)", label: "Footprint" },
    { key: "qto.volume", kind: "volume", unit: "m3", from: "footprint × height", label: "Volume" },
    { key: "qto.mass", kind: "mass", unit: "kg", from: `count × the type's unit weight (${QTO_UNIT_MASS_KEY})`, label: "Weight" },
  ],
  measure(el, elements) {
    if (el.kind !== "component") return {};
    const heightMm = pedestalHeightMm(elements, el);
    const round = pedestalIsRound(elements, el);
    const areaM2 = round ? (Math.PI * (el.size.x / 2) ** 2) / MM2_PER_M2 : (Math.abs(el.size.x) * Math.abs(el.size.y)) / MM2_PER_M2;
    if (heightMm === null || !(areaM2 > 0) || !Number.isFinite(areaM2)) return {};
    const height = heightMm / MM_PER_M;
    const out: Record<string, number> = { "qto.count": 1, "qto.height": height, "qto.area": areaM2, "qto.volume": areaM2 * height };
    const unit = num(elementTypeValue(elements, el, QTO_UNIT_MASS_KEY));
    if (unit !== null) out["qto.mass"] = unit;
    return out;
  },
};

/** Every other footing: its volume from a stated thickness only, as its body (`FOOTING_BODY`). */
export const FOOTING_MEASURE_RULE: MeasureRuleDef = {
  id: "struct.footing",
  label: "Footings",
  classes: ["struct.footing"],
  measures: [
    { ...COUNT, primary: true },
    { key: "qto.area", kind: "area", unit: "m2", from: "plan footprint", label: "Footprint" },
    { key: "qto.volume", kind: "volume", unit: "m3", from: "plan footprint (width × depth, or the exact outline area) × thickness (struct.footing_thickness_mm, when stated); a stepped bottom is the sum of its depth slabs; a strip that butts to pads counts only the concrete outside them", label: "Volume" },
    { key: "qto.mass", kind: "mass", unit: "kg", from: `count × the type's unit weight (${QTO_UNIT_MASS_KEY})`, label: "Weight" },
  ],
  reads: (el, elements) => footingButtReads(elements, el),
  measure(el, elements) {
    if (el.kind !== "component") return {};
    const footprint = footingFootprintMm2(el);
    if (footprint === null) return {};
    const areaM2 = footingMeasuredAreaMm2(elements, el, footprint) / MM2_PER_M2;
    const volumeMm3 = footingVolumeMm3(elements, el, statedFootingThicknessMm(elements, el));
    const out: Record<string, number> = { "qto.count": 1, "qto.area": areaM2, ...(volumeMm3 !== null ? { "qto.volume": volumeMm3 / MM3_PER_M3 } : {}) };
    const unit = num(elementTypeValue(elements, el, QTO_UNIT_MASS_KEY));
    if (unit !== null) out["qto.mass"] = unit;
    return out;
  },
};

export const STRUCTURAL_MEASURE_RULES: readonly MeasureRuleDef[] = [SECTIONED_BEAM_MEASURE_RULE, NAMED_SECTION_BEAM_MEASURE_RULE, SECTIONED_COLUMN_MEASURE_RULE, PAD_FOOTING_MEASURE_RULE, FOOTING_MEASURE_RULE, PILE_MEASURE_RULE, PEDESTAL_MEASURE_RULE];
