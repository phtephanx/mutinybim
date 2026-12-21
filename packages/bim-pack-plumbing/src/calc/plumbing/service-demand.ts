import { convert } from "@permitzip/bim-units";
import { connectionTypeOf, elementsOfKind, nominalSizeText, PIPE_DESIGN_DEFAULTS, PIPE_MATERIALS, PIPE_SPEC_IDS, pipeSpec, resolveLoadTemplate, spaceAreaM2, starterConnectionType, type BimElement, type ConnectionTypeEntry, type ModelState, type Space } from "@permitzip/bim-kernel";
import { defineCalc, HARMON_PEAKING_CITE, HARMON_PEAKING_MIN, HARMON_PEAKING_MAX, harmonPeakingFactor, methodCite, nominalLabel, round, type CalcIssue, type CalcStep, type CalcValue, type Citation } from "@permitzip/bim-calc";
import { z } from "zod";
import { ASHRAE_CURVES, BUILDING_TYPES, readCurve, type DemandCurve } from "../packs/hunter/curves";
import { PLUMBING_STARTER_CONNECTION_TYPES } from "../../library/plumbing";
import { curveById, DEMAND_CURVE_IDS } from "./settings";

/**
 * Domestic water demand and sewer flow for a utility service-availability
 * letter, from a project's unit mix and amenities (`plumbing.service_demand`).
 *
 * Water: water supply fixture units per dwelling type and amenity, totalled
 * and read as peak gpm on a demand curve (ASHRAE Curve C for apartments by
 * default, or the firm's IPC Appendix E import), then the meter and the
 * service line that carry that peak. Sewer: average daily flow by bedroom
 * count and amenity use from a rate table (default: Virginia's sewage flow
 * table, 12VAC5-610-670 Table 5.1), the Harmon peak factor and the peak flow.
 *
 * Every rate is a parameter with a cited default, because the utility's own
 * rates govern: a jurisdiction overrides the sewer rates, the meter schedule
 * or the peak factor and the citation says so. Fixture units come from the
 * project's own data (a typical-unit load template, its connection types) or
 * the starter connection types; the code's private-use fixture unit table
 * (IPC Table E103.3(2)) is not in the code library, so nothing here invents
 * one. Preliminary, for coordination: a licensed engineer reviews the result
 * before it goes to a utility.
 */

export const SERVICE_DEMAND_PRELIMINARY_NOTE = "PRELIMINARY, FOR COORDINATION ONLY. Not for permit or construction; a licensed engineer reviews these values before they are sent to a utility.";
export const SERVICE_DEMAND_UTILITY_NOTE = "The utility's own design flow rates, meter schedule and peaking method govern. Replace the defaults with the utility's published values where they differ.";

export const SERVICE_AMENITY_KINDS = ["pool", "clubhouse", "fitness", "retail", "other"] as const;
export type ServiceAmenityKind = (typeof SERVICE_AMENITY_KINDS)[number];

/** How a use's sewer rate is counted. */
export const SEWER_RATE_BASES = ["swimmer", "person", "per_1000_ft2", "each"] as const;
export type SewerRateBasis = (typeof SEWER_RATE_BASES)[number];

export interface SewerUseRate {
  readonly gpd: number;
  readonly per: SewerRateBasis;
  /** The table row it comes from. */
  readonly clause: string;
}

/** A sewer design-flow rate table: dwellings by bedroom, amenities by use. */
export interface SewerRateTable {
  readonly id: string;
  readonly title: string;
  readonly gpdPerPerson: number;
  readonly personsPerBedroom: number;
  /** Bedrooms a studio (efficiency) unit is counted as. */
  readonly studioBedrooms: number;
  readonly uses: Readonly<Partial<Record<ServiceAmenityKind, SewerUseRate>>>;
  readonly cite: Citation;
  readonly note: string;
}

const VA_TABLE_5_1_CITE: Citation = {
  source: "code",
  code: "Virginia Sewage Handling and Disposal Regulations",
  edition: "12VAC5-610",
  clause: "12VAC5-610-670, Table 5.1 (sewage flows)",
  detail: "dwelling 75 gpd per person, two persons per bedroom (footnote 1); swimming pools 10 gpd per swimmer; shopping centers 200–300 gpd per 1,000 sq. ft. of ultimate floor space (upper value used)",
  text: "12VAC5-610-670 Table 5.1 sewage flows (Virginia Sewage Handling and Disposal Regulations)",
};

/**
 * The default sewer rates: a state onsite-sewage rule's design flow table
 * (Virginia, 12VAC5-610-670 Table 5.1, read 2026-12-17 from the Virginia
 * Administrative Code). Design flows, typically above metered use. The table
 * has no clubhouse or fitness row: those default to no added flow (the
 * residents are already counted by bedroom) with a warning to give a rate.
 */
export const VA_SEWER_RATES: SewerRateTable = {
  id: "va_12vac5_610_670_table_5_1",
  title: "12VAC5-610-670 Table 5.1",
  gpdPerPerson: 75,
  personsPerBedroom: 2,
  studioBedrooms: 1,
  uses: {
    pool: { gpd: 10, per: "swimmer", clause: "Table 5.1, swimming pools: 10 gpd per swimmer" },
    retail: { gpd: 300, per: "per_1000_ft2", clause: "Table 5.1, shopping centers: 200–300 gpd per 1,000 sq. ft. (300 used)" },
  },
  cite: VA_TABLE_5_1_CITE,
  note: "A studio is counted as one bedroom (the table rates dwellings by bedroom; set studio_bedrooms where the utility differs).",
};

/** One meter in a schedule: its size and the most flow the utility lets it carry. */
export interface MeterRating {
  readonly size: string;
  readonly sizeIn: number;
  readonly maxGpm: number;
}

/**
 * Default meter schedule: displacement meters to AWWA C700, maximum operating
 * flow by size, as utilities publish it in their meter-sizing tables. Larger
 * services take a compound or turbine meter from the utility's own schedule
 * (give meter_schedule). Verify against the serving utility's schedule.
 */
export const AWWA_C700_METERS: readonly MeterRating[] = [
  { size: '5/8"', sizeIn: 0.625, maxGpm: 20 },
  { size: '3/4"', sizeIn: 0.75, maxGpm: 30 },
  { size: '1"', sizeIn: 1, maxGpm: 50 },
  { size: '1-1/2"', sizeIn: 1.5, maxGpm: 100 },
  { size: '2"', sizeIn: 2, maxGpm: 160 },
];

const AWWA_C700_CITE: Citation = {
  source: "design_criteria",
  code: "AWWA C700 displacement meters",
  edition: null,
  clause: "maximum operating flow by meter size",
  detail: "5/8 in. 20, 3/4 in. 30, 1 in. 50, 1-1/2 in. 100, 2 in. 160 gpm, as utilities publish them; the serving utility's meter schedule governs",
  text: "AWWA C700 displacement meter maximum operating flows (verify against the utility's meter schedule)",
};

const GIVEN: Citation = methodCite("Given", "input value");
const MIN_PER_DAY = 1440;
const FT2_PER_M2 = convert(1, "m2", "ft2");

// ------------------------------------------------------------------ input

const fixtureCounts = z.record(z.string().trim().min(1).max(20), z.number().int().min(0).max(10_000)).describe('Fixtures by connection type designator and count, e.g. { "WC-FT": 2, "LAV": 2 }. Each designator\'s fixture units come from the project\'s connection types, else the starter types.');

const unitTypeSchema = z
  .object({
    bedrooms: z.number().int().min(0).max(20).optional().describe("Bedrooms in this unit type; read from its name (1BR, 2 Bedroom, Studio) when absent."),
    wsfu: z.number().min(0).max(10_000).optional().describe("Total water supply fixture units for one unit (the firm's value)."),
    fixtures: fixtureCounts.optional(),
    template_key: z.string().trim().min(1).max(40).optional().describe("The project's load template for one unit (default UNIT-<type>, e.g. UNIT-1BR)."),
    sewer_gpd: z.number().min(0).max(100_000).optional().describe("The utility's flat sewer rate for one unit (gpd); overrides the per-bedroom rate."),
  })
  .strict();

const amenitySchema = z
  .object({
    kind: z.enum(SERVICE_AMENITY_KINDS),
    label: z.string().trim().min(1).max(80).optional(),
    area_ft2: z.number().min(0).max(10_000_000).optional(),
    persons: z.number().min(0).max(100_000).optional().describe("Swimmers per day for a pool; users per day for a clubhouse or fitness room."),
    count: z.number().int().min(0).max(10_000).optional(),
    wsfu: z.number().min(0).max(10_000).optional(),
    fixtures: fixtureCounts.optional(),
    template_key: z.string().trim().min(1).max(40).optional(),
    sewer_gpd: z.number().min(0).max(1_000_000).optional().describe("Average sewer flow for this use (gpd), overriding the rate table."),
    water_gpd: z.number().min(0).max(1_000_000).optional().describe("Average water use (gpd) beyond its sewer flow, e.g. pool make-up or irrigation."),
  })
  .strict();

const useRateSchema = z.object({ gpd: z.number().min(0).max(100_000), per: z.enum(SEWER_RATE_BASES), clause: z.string().trim().min(1).max(160).optional() }).strict();

const sewerRatesSchema = z
  .object({
    source: z.string().trim().min(1).max(200).describe("Source for the supplied rates, cited where used: \"City utility design standards, Table 3\"."),
    gpd_per_person: z.number().positive().max(1_000).optional(),
    persons_per_bedroom: z.number().positive().max(10).optional(),
    gpd_per_bedroom: z.number().positive().max(5_000).optional().describe("Overrides persons × gpd per person."),
    studio_bedrooms: z.number().min(0).max(5).optional(),
    uses: z.partialRecord(z.enum(SERVICE_AMENITY_KINDS), useRateSchema).optional(),
  })
  .strict();

const meterSchema = z.object({ size: z.string().trim().min(1).max(20), size_in: z.number().positive().max(48), max_gpm: z.number().positive().max(100_000) }).strict();

export const serviceDemandInput = z
  .object({
    unit_mix: z.record(z.string().trim().min(1).max(40), z.number().int().min(0).max(100_000)).optional().describe('Dwelling units by type, e.g. { "1BR": 120, "2BR": 80, "3BR": 16 }. Absent: read from the model\'s spaces.'),
    space_ids: z.array(z.string().min(1)).min(1).max(100_000).optional().describe("Read only these dwelling and amenity spaces. Duplicate IDs count once."),
    read_model_spaces: z.boolean().optional().describe("Read the unit mix (spaces named Unit 1BR, 2 Bedroom, Studio…) and amenity spaces (pool, clubhouse, fitness, retail) from the model. Default: when unit_mix is absent."),
    unit_types: z.record(z.string().trim().min(1).max(40), unitTypeSchema).optional(),
    amenities: z.array(amenitySchema).max(100).default([]),
    sewer_rates: sewerRatesSchema.optional(),
    peak_factor: z.number().min(1).max(10).optional().describe("The utility's sewer peak factor; default Harmon's."),
    water_to_sewer_ratio: z.number().min(0.5).max(3).default(1).describe("Average-day water use per gallon of design sewer flow (default 1: domestic water taken equal to the design sewage flow)."),
    curve: z.enum(DEMAND_CURVE_IDS).optional(),
    building_type: z.enum(BUILDING_TYPES).default("apartment").describe("Picks the demand curve when curve is not given (apartment → ASHRAE Curve C)."),
    firm_curve_points: z.array(z.object({ wsfu: z.number().min(0).max(100_000), gpm: z.number().min(0).max(100_000) }).strict()).min(2).max(200).optional(),
    firm_curve_note: z.string().trim().min(1).max(300).optional(),
    meter_schedule: z.array(meterSchema).min(1).max(30).optional().describe("The utility's meters and the most flow each may carry; default AWWA C700 displacement meters 5/8–2 in."),
    meter_schedule_source: z.string().trim().min(1).max(200).optional(),
    service_material: z.enum(PIPE_MATERIALS).default("copper"),
    service_spec: z.enum(PIPE_SPEC_IDS).optional().describe("Default type K for copper."),
    max_velocity_fps: z.number().positive().max(20).optional().describe("Service line velocity limit; default the PermitZIP design default (8 ft/s)."),
  })
  .strict();

export type ServiceDemandInput = z.output<typeof serviceDemandInput>;

// ------------------------------------------------------------------ report

export interface ServiceDemandRow {
  readonly kind: "dwelling" | ServiceAmenityKind;
  readonly label: string;
  /** Where the row came from: "given", or "model: 12 spaces". */
  readonly source: string;
  readonly spaceIds: readonly string[];
  readonly count: number;
  readonly bedrooms: number | null;
  /** Fixture units for one (a unit, a use); null when none were found. */
  readonly wsfuEach: number | null;
  readonly wsfu: number;
  readonly wsfuSource: string;
  readonly sewerGpd: number;
  readonly sewerBasis: string;
  readonly waterGpd: number;
  readonly cites: readonly string[];
}

export interface ServiceDemandReport {
  readonly rows: readonly ServiceDemandRow[];
  readonly dwellingUnits: number;
  readonly bedrooms: number;
  readonly water: {
    readonly totalWsfu: number;
    readonly curve: string;
    readonly peakGpm: number;
    readonly beyondCurve: boolean;
    readonly averageDayGpd: number;
    readonly averageDayGpm: number;
    readonly meter: { readonly size: string; readonly maxGpm: number; readonly source: string } | null;
    readonly service: { readonly size: string; readonly nominalIn: number; readonly material: string; readonly velocityFps: number; readonly maxVelocityFps: number; readonly governs: string } | null;
  };
  readonly sewer: {
    readonly averageGpd: number;
    readonly averageGpm: number;
    readonly population: number;
    readonly peakFactor: number;
    readonly peakFactorMethod: string;
    readonly peakGpd: number;
    readonly peakGpm: number;
    readonly rates: string;
  };
  readonly citations: readonly string[];
  readonly notes: readonly string[];
  /** Static-table rows for a "Utility demand summary" on a sheet. */
  readonly table: {
    readonly columns: ReadonlyArray<{ readonly key: string; readonly label: string; readonly align?: "left" | "center" | "right" }>;
    readonly rows: ReadonlyArray<Readonly<Record<string, string>>>;
    readonly footerNotes: readonly string[];
  };
}

// ------------------------------------------------------------------ helpers

/** Bedrooms a unit-type name says: "1BR", "2 Bedroom", "3-bed", "Studio", "Efficiency"; null when it says none. */
export function bedroomsOfUnitType(name: string): number | "studio" | null {
  const s = name.toLowerCase();
  if (/\b(studio|efficiency|0\s*-?\s*br)\b/.test(s)) return "studio";
  const m = /\b(\d{1,2})\s*-?\s*(br|bd|bdr|bed(room)?s?)\b/.exec(s) ?? /\b(one|two|three|four|five)\s*-?\s*(bed(room)?s?)\b/.exec(s);
  if (!m || m[1] === undefined) return null;
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  return words[m[1]] ?? Number(m[1]);
}

/** The unit-type key a space's name or use names ("Unit 2BR-A" → "2BR", "Studio 104" → "Studio"); null when it names none. */
export function unitTypeOfSpace(text: string): string | null {
  const b = bedroomsOfUnitType(text);
  if (b === null) return null;
  return b === "studio" ? "Studio" : `${b}BR`;
}

/** The amenity a space's name or use names, or null. */
export function amenityKindOfSpace(text: string): ServiceAmenityKind | null {
  const s = text.toLowerCase();
  if (/\b(pool|natatorium|bath\s*house)\b/.test(s)) return "pool";
  if (/\b(clubhouse|club\s*room|club\s*house|community\s*room|amenity\s*lounge|leasing)\b/.test(s)) return "clubhouse";
  if (/\b(fitness|gym|exercise|yoga)\b/.test(s)) return "fitness";
  if (/\b(retail|shop|store|tenant\s*space|commercial)\b/.test(s)) return "retail";
  return null;
}

function totalWsfuOf(q: { readonly wsfu_total?: number; readonly wsfu_cold?: number; readonly wsfu_hot?: number } | undefined): number | null {
  if (!q) return null;
  if (typeof q.wsfu_total === "number" && q.wsfu_total > 0) return q.wsfu_total;
  const sum = (q.wsfu_cold ?? 0) + (q.wsfu_hot ?? 0);
  return sum > 0 ? sum : null;
}

interface FixtureLookup {
  readonly wsfu: number;
  readonly from: string;
}

function fixtureWsfu(elements: Readonly<Record<string, BimElement>> | null, designator: string): FixtureLookup | null {
  const project = elements ? connectionTypeOf(elements, designator) : null;
  const projectWsfu = totalWsfuOf(project?.quantities);
  if (project && projectWsfu !== null) return { wsfu: projectWsfu, from: `project connection type ${project.designator}` };
  // The starter types of the add-ons in force, else Plumbing's own list (a host that loaded no add-on).
  const starter: ConnectionTypeEntry | undefined = starterConnectionType(designator) ?? PLUMBING_STARTER_CONNECTION_TYPES.find((c) => c.designator.toUpperCase() === designator.trim().toUpperCase());
  const starterWsfu = totalWsfuOf(starter?.quantities);
  if (starter && starterWsfu !== null) return { wsfu: starterWsfu, from: `starter connection type ${starter.designator} (verify for permit work)` };
  return null;
}

interface WsfuResolution {
  readonly each: number | null;
  readonly source: string;
  readonly problems: readonly string[];
}

function resolveWsfu(model: ModelState | null, label: string, spec: { readonly wsfu?: number; readonly fixtures?: Readonly<Record<string, number>>; readonly template_key?: string }, templateKeys: readonly string[]): WsfuResolution {
  if (spec.wsfu !== undefined) return { each: spec.wsfu, source: "given", problems: [] };
  if (spec.fixtures && Object.keys(spec.fixtures).length > 0) {
    let total = 0;
    const parts: string[] = [];
    const problems: string[] = [];
    for (const [designator, n] of Object.entries(spec.fixtures)) {
      if (n === 0) continue;
      const f = fixtureWsfu(model?.elements ?? null, designator);
      if (!f) {
        problems.push(`${label}: no fixture units for connection type "${designator}" in the project or the starter types; give its wsfu or add the type to the project.`);
        continue;
      }
      total += n * f.wsfu;
      parts.push(`${n} ${designator} × ${f.wsfu} (${f.from})`);
    }
    return { each: problems.length > 0 && total === 0 ? null : total, source: `fixtures: ${parts.join(", ")}`, problems };
  }
  if (model) {
    const keys = spec.template_key ? [spec.template_key] : templateKeys;
    for (const key of keys) {
      const t = resolveLoadTemplate(model.elements, key);
      if (!t) continue;
      const wsfu = t.totals.wsfu_total > 0 ? t.totals.wsfu_total : t.totals.wsfu_cold + t.totals.wsfu_hot;
      if (wsfu > 0) return { each: wsfu, source: `project load template ${t.entry.key} (${t.entry.name})`, problems: [] };
      return { each: null, source: `project load template ${t.entry.key}`, problems: [`${label}: load template ${t.entry.key} carries no water fixture units.`] };
    }
    if (spec.template_key) return { each: null, source: "none", problems: [`${label}: the project has no load template ${spec.template_key}.`] };
  }
  return { each: null, source: "none", problems: [] };
}

function spaceText(s: Space): string {
  return `${s.use?.name ?? ""} ${s.use?.useId ?? ""} ${s.name} ${s.number}`;
}

// ------------------------------------------------------------------ run

export function runServiceDemand(input: ServiceDemandInput, model: ModelState | null): { values: CalcValue[]; steps: CalcStep[]; issues: CalcIssue[]; detail: ServiceDemandReport | null } {
  const issues: CalcIssue[] = [];
  const steps: CalcStep[] = [];

  // Keep the citation with the input it describes. A pool rate alone says
  // nothing about occupancy, dwelling flow or the equivalent population.
  const given = input.sewer_rates;
  const defaults = VA_SEWER_RATES.cite;
  const utility: Citation | undefined = given && {
    source: "design_criteria", code: given.source, edition: null, clause: "sewer design flow rates",
    detail: "utility or jurisdiction rates given for this project", text: `${given.source} (sewer design flow rates)`,
  };
  const rate = (value: number | undefined, fallback: number) =>
    value !== undefined && utility ? { value, cite: utility } : { value: fallback, cite: defaults };
  const person = rate(given?.gpd_per_person, VA_SEWER_RATES.gpdPerPerson);
  const occupancy = rate(given?.persons_per_bedroom, VA_SEWER_RATES.personsPerBedroom);
  const flatRate = given?.gpd_per_bedroom;
  const gpdPerBedroom = flatRate ?? person.value * occupancy.value;
  const bedroomCites = flatRate !== undefined && utility ? [utility] : [...new Set([person.cite, occupancy.cite])];
  const studioBedrooms = given?.studio_bedrooms ?? VA_SEWER_RATES.studioBedrooms;
  const studioCite = given?.studio_bedrooms !== undefined && utility ? utility : methodCite("Studio assumption", VA_SEWER_RATES.note);
  const title = (c: Citation) => c === defaults ? VA_SEWER_RATES.title : c.code;
  const factorSource = (c: Citation) => bedroomCites.length > 1 ? ` (${title(c)})` : "";
  const bedroomBasis = flatRate !== undefined ? `${flatRate} gpd per bedroom` :
    `${person.value} gpd per person${factorSource(person.cite)} × ${occupancy.value} persons per bedroom${factorSource(occupancy.cite)} = ${round(gpdPerBedroom, 2)} gpd per bedroom`;
  const sources = new Map<string, Citation>();
  const citeRates = (refs: Citation[]) => {
    for (const ref of refs) sources.set(ref.text, ref);
    return [...new Set(refs.map(c => c.text))];
  };
  let usedBedroomRate = false;

  // Unit mix: given, or read from the model's spaces.
  if (input.space_ids && input.read_model_spaces === false) {
    return { values: [], steps, issues: [{ severity: "error", message: "Cannot select space_ids with read_model_spaces disabled.", cite: [] }], detail: null };
  }
  const readSpaces = input.read_model_spaces ?? (input.space_ids !== undefined || input.unit_mix === undefined);
  const mix = new Map<string, { count: number; spaceIds: string[]; source: string }>();
  const modelAmenities: Array<{ kind: ServiceAmenityKind; label: string; areaFt2: number; persons: number | null; spaceIds: string[] }> = [];
  for (const [type, count] of Object.entries(input.unit_mix ?? {})) mix.set(type, { count, spaceIds: [], source: "given" });
  if (readSpaces) {
    if (!model) {
      issues.push({ severity: "error", message: "Reading the unit mix from spaces needs a model; give unit_mix instead.", cite: [] });
    } else {
      const spaces: Space[] = [];
      if (input.space_ids) {
        for (const id of new Set(input.space_ids)) {
          const space = model.elements[id];
          if (space?.kind !== "space") {
            issues.push({ severity: "error", message: `Selected space ${id} is missing or unreadable. Check the selection before calculating demand.`, cite: [] });
            return { values: [], steps, issues, detail: null };
          }
          spaces.push(space);
        }
      } else {
        for (const space of elementsOfKind(model.elements, "space")) spaces.push(space);
      }
      spaces.sort((a, b) => a.id.localeCompare(b.id));
      let unitSpaces = 0;
      for (const s of spaces) {
        const text = spaceText(s);
        const type = unitTypeOfSpace(text);
        if (type && input.unit_mix === undefined) {
          const row = mix.get(type) ?? { count: 0, spaceIds: [], source: "model" };
          row.count += 1;
          row.spaceIds.push(s.id);
          mix.set(type, row);
          unitSpaces += 1;
          continue;
        }
        const kind = type ? null : amenityKindOfSpace(text);
        if (!kind) continue;
        const areaM2 = spaceAreaM2(model.elements, s);
        const existing = modelAmenities.find((a) => a.kind === kind);
        const areaFt2 = areaM2 !== null && areaM2 > 0 ? areaM2 * FT2_PER_M2 : 0;
        const persons = typeof s.occupants === "number" && s.occupants > 0 ? s.occupants : null;
        if (existing) {
          existing.areaFt2 += areaFt2;
          existing.persons = persons === null ? existing.persons : (existing.persons ?? 0) + persons;
          existing.spaceIds.push(s.id);
        } else modelAmenities.push({ kind, label: [s.number, s.name].filter((x) => x.trim() !== "").join(" ") || kind, areaFt2, persons, spaceIds: [s.id] });
      }
      for (const row of mix.values()) if (row.source === "model") row.source = `model: ${row.spaceIds.length} space${row.spaceIds.length === 1 ? "" : "s"}`;
      steps.push({ label: "Read from the model", detail: `${unitSpaces} dwelling-unit spaces by name or use${modelAmenities.length > 0 ? `; amenity spaces: ${modelAmenities.map((a) => `${a.label} (${a.kind})`).join(", ")}` : ""}`, cite: [] });
      if (input.unit_mix === undefined && unitSpaces === 0) issues.push({ severity: "error", message: "No space in the model names a unit type (Unit 1BR, 2 Bedroom, Studio…). Name the unit spaces, or give unit_mix.", cite: [] });
    }
  }
  if (mix.size === 0 && input.amenities.length === 0 && modelAmenities.length === 0) {
    issues.push({ severity: "error", message: 'Give unit_mix ({ "1BR": 120, "2BR": 80 }) or amenities, or name the model\'s unit spaces.', cite: [] });
    return { values: [], steps, issues, detail: null };
  }

  const rows: ServiceDemandRow[] = [];
  const fixtureCites = new Set<string>();

  // Dwellings.
  for (const [type, m] of [...mix.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))) {
    const t = input.unit_types?.[type] ?? {};
    const parsed = bedroomsOfUnitType(type);
    const bedrooms = t.bedrooms ?? (parsed === "studio" ? 0 : parsed);
    const sewerBedrooms = bedrooms === null ? null : bedrooms === 0 ? studioBedrooms : bedrooms;
    const keyName = type.replace(/\s+/g, "").toUpperCase();
    const w = resolveWsfu(model, `Unit type ${type}`, t, [`UNIT-${keyName}`, `UNIT-${type}`, type]);
    for (const p of w.problems) issues.push({ severity: "error", message: p, cite: [] });
    if (w.each === null && w.problems.length === 0) issues.push({ severity: "error", message: `Unit type ${type}: no water fixture units. Give unit_types["${type}"].wsfu or fixtures, or add a load template UNIT-${keyName} to the project (the code's private-use fixture unit table, IPC Table E103.3(2), is not in the code library).`, cite: [] });
    let sewerEach: number;
    let sewerBasis: string;
    let cites: string[] = [];
    if (t.sewer_gpd !== undefined) {
      sewerEach = t.sewer_gpd;
      cites = citeRates([GIVEN]);
      sewerBasis = `${t.sewer_gpd} gpd per unit (given)`;
    } else if (sewerBedrooms === null) {
      sewerEach = 0;
      sewerBasis = "bedrooms unknown";
      issues.push({ severity: "error", message: `Unit type ${type}: its bedrooms aren't in its name; give unit_types["${type}"].bedrooms or sewer_gpd.`, cite: [] });
    } else {
      sewerEach = sewerBedrooms * gpdPerBedroom;
      cites = citeRates(bedrooms === 0 ? [...bedroomCites, studioCite] : bedroomCites);
      if (!usedBedroomRate) {
        const prefix = bedroomCites.length === 1 ? `${title(bedroomCites[0]!)}: ` : "";
        steps.push({ label: "Sewer rates", detail: prefix + bedroomBasis, cite: bedroomCites });
        usedBedroomRate = true;
      }
      sewerBasis = `${sewerBedrooms} bedroom${sewerBedrooms === 1 ? "" : "s"} a unit${bedrooms === 0 ? " (studio)" : ""} × ${round(gpdPerBedroom, 1)} gpd per bedroom`;
    }
    if (w.source.startsWith("fixtures")) fixtureCites.add("fixtures");
    rows.push({
      kind: "dwelling",
      label: `${type} unit`,
      source: m.source,
      spaceIds: m.spaceIds,
      count: m.count,
      bedrooms,
      wsfuEach: w.each,
      wsfu: round((w.each ?? 0) * m.count, 3),
      wsfuSource: w.source,
      sewerGpd: sewerEach * m.count,
      sewerBasis,
      waterGpd: sewerEach * m.count * input.water_to_sewer_ratio,
      cites,
    });
  }

  // Amenities: given ones, then the model's of a kind not given.
  const amenities = [
    ...input.amenities.map((a) => ({ ...a, source: "given", spaceIds: [] as string[] })),
    ...modelAmenities
      .filter((m) => !input.amenities.some((a) => a.kind === m.kind))
      .map((m) => ({ kind: m.kind, label: m.label, area_ft2: round(m.areaFt2, 0), ...(m.persons !== null ? { persons: m.persons } : {}), source: `model: ${m.spaceIds.length} space${m.spaceIds.length === 1 ? "" : "s"}`, spaceIds: m.spaceIds }) as z.output<typeof amenitySchema> & { source: string; spaceIds: string[] }),
  ];
  for (const a of amenities) {
    const label = a.label ?? a.kind.charAt(0).toUpperCase() + a.kind.slice(1);
    const w = resolveWsfu(model, label, a, [`AMENITY-${a.kind.toUpperCase()}`]);
    for (const p of w.problems) issues.push({ severity: "error", message: p, cite: [] });
    if (w.each === null && w.problems.length === 0) issues.push({ severity: "warning", message: `${label}: no water fixture units given (wsfu, fixtures or a load template AMENITY-${a.kind.toUpperCase()}); it adds no peak water demand.`, cite: [] });
    if (w.source.startsWith("fixtures")) fixtureCites.add("fixtures");
    const count = a.count ?? 1;
    let sewer = 0;
    let basis = "no sewer flow";
    const supplied = given?.uses?.[a.kind];
    const rate = supplied ?? VA_SEWER_RATES.uses[a.kind];
    const reference = supplied && utility ? utility : defaults;
    const useCite = supplied?.clause ? { ...reference, clause: supplied.clause, text: `${reference.text}, ${supplied.clause}` } : reference;
    let cites: string[] = [];
    if (a.sewer_gpd !== undefined) {
      sewer = a.sewer_gpd;
      cites = citeRates([GIVEN]);
      basis = `${a.sewer_gpd} gpd (given)`;
    } else if (rate) {
      cites = citeRates([useCite]);
      const qty = rate.per === "swimmer" || rate.per === "person" ? a.persons : rate.per === "per_1000_ft2" ? (a.area_ft2 !== undefined ? a.area_ft2 / 1000 : undefined) : count;
      if (qty === undefined) issues.push({ severity: "warning", message: `${label}: the rate is ${rate.gpd} gpd per ${rate.per === "per_1000_ft2" ? "1,000 sq. ft." : rate.per}; give ${rate.per === "per_1000_ft2" ? "area_ft2" : rate.per === "each" ? "count" : "persons"} or sewer_gpd. Counted as no flow.`, cite: [useCite] });
      else {
        sewer = qty * rate.gpd;
        basis = rate.per === "per_1000_ft2" ? `${round(convert(a.area_ft2 ?? 0, "ft2", "m2"), 2)} m². ${round(qty, 4)} × ${rate.gpd} gpd per thousand square feet` : `${qty} ${rate.per === "swimmer" ? "swimmers" : rate.per === "person" ? "persons" : "each"} × ${rate.gpd} gpd`;
      }
    } else {
      issues.push({ severity: "warning", message: `${label}: ${VA_SEWER_RATES.title} has no ${a.kind} rate, so it adds no sewer flow (taken as the residents' own use, already counted by bedroom). Give sewer_gpd or a rate if the utility counts it.`, cite: [defaults] });
      basis = "no table rate (residents' use)";
    }
    rows.push({
      kind: a.kind,
      label,
      source: a.source,
      spaceIds: a.spaceIds,
      count,
      bedrooms: null,
      wsfuEach: w.each,
      wsfu: round((w.each ?? 0) * count, 3),
      wsfuSource: w.source,
      sewerGpd: sewer,
      sewerBasis: basis,
      waterGpd: sewer * input.water_to_sewer_ratio + (a.water_gpd ?? 0),
      cites,
    });
  }

  // Water: fixture units → peak gpm on the curve.
  const curve: DemandCurve | { reason: string } = input.curve ? curveById(input.curve, input.firm_curve_points, input.firm_curve_note) : (Object.values(ASHRAE_CURVES).find((c) => c.appliesTo.includes(input.building_type)) ?? { reason: `No default curve for building type "${input.building_type}"; give curve.` });
  const totalWsfu = round(rows.reduce((s, r) => s + r.wsfu, 0), 3);
  let peakGpm = 0;
  let beyond = false;
  if ("reason" in curve) issues.push({ severity: "error", message: curve.reason, cite: [] });
  else {
    const reading = readCurve(curve, totalWsfu);
    peakGpm = reading.gpm;
    beyond = reading.beyondRange;
    if (beyond) issues.push({ severity: "warning", message: `${round(totalWsfu, 1)} WSFU is past the last point of ${curve.label} (${reading.maxWsfu} WSFU); the peak is held at the curve's end and understates the demand. Give the firm's IPC Appendix E points (curve "ipc_e_tank" with firm_curve_points) or the utility's demand method.`, cite: [curve.cite] });
    steps.push({ label: "Peak water demand", detail: `${round(totalWsfu, 1)} WSFU on ${curve.label}: ${round(peakGpm, 1)} gpm`, cite: [curve.cite] });
  }
  const sewerAvg = rows.reduce((s, r) => s + r.sewerGpd, 0);
  const waterAvg = rows.reduce((s, r) => s + r.waterGpd, 0);
  const waterCite = methodCite("Average-day water", `design sewer flow × ${input.water_to_sewer_ratio}`, "domestic water taken from the design sewage flow; irrigation and process water added only where given");
  steps.push({ label: "Average-day water", detail: `${round(sewerAvg, 0)} gpd sewer × ${input.water_to_sewer_ratio}${rows.some((r) => r.waterGpd !== r.sewerGpd * input.water_to_sewer_ratio) ? " + amenity water given" : ""} = ${round(waterAvg, 0)} gpd`, cite: [waterCite] });

  // Meter: smallest in the schedule that carries the peak.
  const schedule: readonly MeterRating[] = input.meter_schedule ? input.meter_schedule.map((m) => ({ size: m.size, sizeIn: m.size_in, maxGpm: m.max_gpm })) : AWWA_C700_METERS;
  const meterCite: Citation = input.meter_schedule ? { source: "design_criteria", code: input.meter_schedule_source ?? "Utility meter schedule", edition: null, clause: "meter maximum flow", text: `${input.meter_schedule_source ?? "Utility meter schedule"} (as given)` } : AWWA_C700_CITE;
  const sorted = [...schedule].sort((a, b) => a.maxGpm - b.maxGpm);
  const canSize = peakGpm > 0 && !beyond && rows.every(r => r.wsfuEach !== null);
  const meter = canSize ? (sorted.find((m) => m.maxGpm >= peakGpm - 1e-9) ?? null) : null;
  if (canSize && !meter) issues.push({ severity: "error", message: `${round(peakGpm, 1)} gpm is over the largest meter in the schedule (${sorted[sorted.length - 1]?.size ?? "none"}, ${sorted[sorted.length - 1]?.maxGpm ?? 0} gpm). Give the utility's compound or turbine meter schedule (meter_schedule).`, cite: [meterCite] });
  if (meter) steps.push({ label: "Meter", detail: `${round(peakGpm, 1)} gpm peak: ${meter.size} meter (up to ${meter.maxGpm} gpm)`, cite: [meterCite] });

  // Service line: smallest pipe within the velocity limit, never smaller than the meter.
  const serviceSpec = input.service_spec ?? (input.service_material === "copper" ? "type_k" : undefined);
  const spec = pipeSpec(input.service_material, serviceSpec);
  const vmax = input.max_velocity_fps ?? PIPE_DESIGN_DEFAULTS.maxVelocityFps;
  const speed = (fps: number) => `${round(convert(fps, "ft/s", "m/s"), 3)} m/s`;
  const velCite = methodCite("Cold water velocity limit", speed(vmax), input.max_velocity_fps ? "as given" : "design default, verify before use");
  let service: ServiceDemandReport["water"]["service"] = null;
  if (!spec || !spec.services.includes("water")) issues.push({ severity: "error", message: `${input.service_material} is not a water pipe product in the pipe catalog.`, cite: [] });
  else if (meter) {
    const sizes = [...spec.sizes].sort((a, b) => a.nominalIn - b.nominalIn);
    const fpsOf = (idMm: number) => peakGpm / 448.831 / ((Math.PI * (idMm / 25.4 / 12) ** 2) / 4);
    const byVelocity = sizes.find((s) => fpsOf(s.idMm) <= vmax + 1e-9);
    const atLeastMeter = sizes.find((s) => s.nominalIn + 1e-9 >= (meter?.sizeIn ?? 0) && fpsOf(s.idMm) <= vmax + 1e-9);
    const chosen = atLeastMeter ?? null;
    if (!chosen) issues.push({ severity: "error", message: `No ${spec.name} size carries ${round(peakGpm, 1)} gpm within ${vmax} ft/s.`, cite: [velCite] });
    else {
      const governs = byVelocity && byVelocity.nominalIn < chosen.nominalIn ? "meter size" : "velocity";
      service = { size: `${nominalLabel(chosen.nominalIn)}"`, nominalIn: chosen.nominalIn, material: spec.name, velocityFps: round(fpsOf(chosen.idMm), 2), maxVelocityFps: vmax, governs };
      steps.push({ label: "Service line", detail: `${round(peakGpm, 1)} gpm: ${service.size} ${spec.name} at ${service.velocityFps} ft/s (${governs} governs)`, cite: [velCite] });
    }
  }

  // Sewer peak.
  const population = sewerAvg / person.value;
  const harmon = harmonPeakingFactor(population);
  const peakFactor = input.peak_factor ?? harmon.clamped;
  const peakCite = input.peak_factor !== undefined ? methodCite("Peak factor", `${input.peak_factor}`, "the utility's, as given") : HARMON_PEAKING_CITE;
  const peakGpd = sewerAvg * peakFactor;
  const peakRefs = input.peak_factor === undefined ? [peakCite, person.cite] : [peakCite];
  steps.push({ label: "Sewer peak", detail: `${round(sewerAvg, 0)} gpd average, ${round(population, 0)} persons equivalent (${person.value} gpd each, ${title(person.cite)}): peak factor ${round(peakFactor, 2)}${input.peak_factor === undefined ? ` (Harmon ${round(harmon.raw, 2)})` : " (given)"}, ${round(peakGpd, 0)} gpd = ${round(peakGpd / MIN_PER_DAY, 1)} gpm`, cite: peakRefs });

  const dwellingUnits = rows.filter((r) => r.kind === "dwelling").reduce((s, r) => s + r.count, 0);
  const bedrooms = rows.filter((r) => r.kind === "dwelling").reduce((s, r) => s + r.count * (r.bedrooms ?? 0), 0);
  const curveLabel = "reason" in curve ? "none" : curve.label;
  const curveCite = "reason" in curve ? [] : [curve.cite];
  const fixtureCite = fixtureCites.size > 0 ? [methodCite("Fixture units", "per connection type", "the project's connection types, else the starter types (verify for permit work)")] : [];
  const rateCites = [...sources.values()];
  const citations = [...new Set([...rateCites, ...curveCite, meterCite, velCite, ...peakRefs, waterCite, ...fixtureCite].map(c => c.text))];
  // The same key appears in the row and the printed source list even when
  // a long utility name would not fit the row.
  const rateKeys = new Map(rateCites.map((c, i) => [c.text, `[R${i + 1}]`]));
  const keysFor = (refs: readonly string[]) => refs.map(s => rateKeys.get(s)).join(" ");
  const notes = [SERVICE_DEMAND_PRELIMINARY_NOTE, SERVICE_DEMAND_UTILITY_NOTE];
  if (citations.includes(defaults.text)) notes.push("Virginia Table 5.1 covers subsurface soil absorption. Confirm the utility accepts this design basis.");
  if (input.peak_factor === undefined) notes.push(`Equivalent population uses ${person.value} gpd per person (${title(person.cite)}). The study limits the Harmon factor to ${HARMON_PEAKING_MIN}–${HARMON_PEAKING_MAX}.`);
  if (usedBedroomRate) notes.push(`Dwelling rate ${keysFor(bedroomCites.map(c => c.text))} ${bedroomBasis}`);
  if (beyond) notes.push("Demand exceeds the curve. The endpoint is a lower bound. Meter and service sizing withheld.");
  if (rows.some(r => r.wsfuEach === null)) notes.push("Missing fixture units. Peak water demand is incomplete. Meter and service sizing withheld.");

  const fmt = (n: number, d = 0) => round(n, d).toLocaleString("en-US");
  // Static snapshots cannot reformat after a model unit switch. Retain the
  // published US flow basis alongside SI equivalents and catalogue sizes.
  const litres = (gpm: number) => `${fmt(convert(gpm, "gpm", "L/s"), 3)} L/s`;
  const serviceLabel = service && nominalSizeText({
    shape: "pipe", nominalMm: convert(service.nominalIn, "in", "mm"), material: input.service_material,
    ...(serviceSpec ? { spec: serviceSpec } : {}),
  }, "metric");
  const tableRows: Array<Record<string, string>> = [
    ...rows.map((r) => ({
      item: r.label,
      qty: r.kind === "dwelling" ? `${fmt(r.count)} unit${r.count === 1 ? "" : "s"}` : r.count === 1 ? "1" : fmt(r.count),
      source: r.source,
      wsfu: r.wsfuEach === null ? "—" : fmt(r.wsfu, 1),
      sewer: fmt(r.sewerGpd),
      basis: [keysFor(r.cites), r.sewerBasis].filter(Boolean).join(" "),
    })),
    { item: "Total", qty: `${fmt(dwellingUnits)} unit${dwellingUnits === 1 ? "" : "s"}, ${fmt(bedrooms)} BR`, source: "", wsfu: fmt(totalWsfu, 1), sewer: fmt(sewerAvg), basis: "" },
    { item: "Peak water demand", qty: `${beyond ? "≥ " : ""}${fmt(peakGpm, 1)} gpm`, source: curveLabel, wsfu: "", sewer: "", basis: `${beyond ? "≥ " : ""}${litres(peakGpm)}` },
    { item: "Average-day water", qty: `${fmt(waterAvg)} gpd`, source: `${input.water_to_sewer_ratio} × sewer flow`, wsfu: "", sewer: "", basis: litres(waterAvg / MIN_PER_DAY) },
    // Meter and service sizes are trade sizes; the service row names its material with the size.
    { item: "Water meter", qty: meter ? `${meter.maxGpm} gpm max` : "—", source: meter ? (input.meter_schedule ? "given schedule" : "AWWA C700") : "", wsfu: "", sewer: "", basis: meter ? `Nominal meter size (inches) ${meter.sizeIn}. Maximum flow ${litres(meter.maxGpm)}` : "" },
    {
      item: "Water service",
      qty: service ? service.material : "—",
      source: service ? `${service.governs} governs` : "",
      wsfu: "",
      sewer: "",
      basis: service ? `${serviceLabel}. Nominal size (inches) ${service.nominalIn}. Peak velocity ${speed(service.velocityFps)}. Limit ${speed(service.maxVelocityFps)}` : "",
    },
    { item: "Peak sewer flow", qty: `${fmt(peakGpd)} gpd (${fmt(peakGpd / MIN_PER_DAY, 1)} gpm)`, source: `peak factor ${round(peakFactor, 2)}`, wsfu: "", sewer: "", basis: `${input.peak_factor === undefined ? "Harmon" : "given"}. ${litres(peakGpd / MIN_PER_DAY)}` },
  ];

  const detail: ServiceDemandReport = {
    rows,
    dwellingUnits,
    bedrooms,
    water: {
      totalWsfu: round(totalWsfu, 2),
      curve: curveLabel,
      peakGpm: round(peakGpm, 1),
      beyondCurve: beyond,
      averageDayGpd: round(waterAvg, 0),
      averageDayGpm: round(waterAvg / MIN_PER_DAY, 2),
      meter: meter ? { size: meter.size, maxGpm: meter.maxGpm, source: meterCite.text } : null,
      service,
    },
    sewer: {
      averageGpd: round(sewerAvg, 0),
      averageGpm: round(sewerAvg / MIN_PER_DAY, 2),
      population: round(population, 1),
      peakFactor: round(peakFactor, 2),
      peakFactorMethod: input.peak_factor === undefined ? "Harmon (Ten States Standards §11.243)" : "given",
      peakGpd: round(peakGpd, 0),
      peakGpm: round(peakGpd / MIN_PER_DAY, 1),
      rates: [...sources.keys()].join(" | "),
    },
    citations,
    notes,
    table: {
      columns: [
        { key: "item", label: "Item" },
        { key: "qty", label: "Quantity", align: "right" },
        { key: "source", label: "Source" },
        { key: "wsfu", label: "WSFU", align: "right" },
        { key: "sewer", label: "Avg. sewer (gpd)", align: "right" },
        { key: "basis", label: "Sewer basis" },
      ],
      rows: tableRows,
      footerNotes: [...notes, ...citations.map(c => `Basis: ${c}${rateKeys.has(c) ? " " + rateKeys.get(c) : ""}`)],
    },
  };

  const values: CalcValue[] = [
    { key: "total_wsfu", label: "Water supply fixture units", value: detail.water.totalWsfu, unit: "wsfu", cite: [...fixtureCite, GIVEN] },
    { key: "peak_gpm", label: "Peak water demand", value: detail.water.peakGpm, unit: "gpm", cite: curveCite },
    { key: "water_avg_gpd", label: "Average-day water", value: detail.water.averageDayGpd, unit: "gpd", cite: [waterCite, ...rateCites] },
    { key: "meter_size", label: "Recommended meter", value: meter?.size ?? null, unit: null, cite: [meterCite] },
    { key: "service_size", label: "Service line", value: service?.size ?? null, unit: null, cite: [velCite, meterCite] },
    { key: "sewer_avg_gpd", label: "Average daily sewer flow", value: detail.sewer.averageGpd, unit: "gpd", cite: rateCites },
    { key: "sewer_peak_factor", label: "Sewer peak factor", value: detail.sewer.peakFactor, unit: "ratio", cite: peakRefs },
    { key: "sewer_peak_gpd", label: "Peak sewer flow", value: detail.sewer.peakGpd, unit: "gpd", cite: [...new Set([...peakRefs, ...rateCites])] },
    { key: "sewer_peak_gpm", label: "Peak sewer flow", value: detail.sewer.peakGpm, unit: "gpm", cite: [...new Set([...peakRefs, ...rateCites])] },
    { key: "dwelling_units", label: "Dwelling units", value: dwellingUnits, unit: "ea", cite: [GIVEN] },
    { key: "bedrooms", label: "Bedrooms", value: bedrooms, unit: "ea", cite: [GIVEN] },
  ];
  issues.push({ severity: "info", message: SERVICE_DEMAND_PRELIMINARY_NOTE, cite: [] });
  return { values, steps, issues, detail };
}

export const serviceDemandCalc = defineCalc({
  id: "plumbing.service_demand",
  version: "1.0.0",
  domain: "plumbing",
  title: "Utility service demand (water and sewer, for a service-availability letter)",
  summary: "Domestic water and sewer demand for a utility service-availability letter from a unit mix (1BR/2BR/3BR counts, or the model's unit spaces) and amenities (pool, clubhouse, fitness, retail): total fixture units read as peak gpm on a demand curve, average-day gpd, the meter and service size, and sewer average gpd by bedroom and use with the peak factor and peak flow. Every rate is a parameter with a cited default (sewer: 12VAC5-610-670 Table 5.1; meters: AWWA C700); the utility's own rates govern. Preliminary, for coordination.",
  codeFamily: null,
  needsModel: true,
  modelKinds: ["space", "room", "service_catalog"],
  input: serviceDemandInput,
  example: {
    unit_mix: { "1BR": 24, "2BR": 16, "3BR": 4 },
    unit_types: { "1BR": { wsfu: 5.2 }, "2BR": { wsfu: 7.4 }, "3BR": { wsfu: 9.6 } },
    amenities: [
      { kind: "pool", persons: 40, fixtures: { HB: 1 } },
      { kind: "clubhouse", fixtures: { "WC-FT": 2, LAV: 2, SK1: 1 } },
    ],
  },
  run: (input, ctx) => runServiceDemand(input, ctx.model),
});
