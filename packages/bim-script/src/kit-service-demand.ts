import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { documents } from "./kit-documents";

/**
 * `plumbing.serviceDemand`: domestic water and sewer demand for a utility
 * service-availability letter, from a unit mix and amenities (the Plumbing
 * add-on's `plumbing.service_demand` calc), with an optional "Utility demand
 * summary" static table placed on a sheet. The kit imports no add-on: it
 * sends the calc's inputs and reads its report back.
 */

export type ServiceAmenityKind = "pool" | "clubhouse" | "fitness" | "retail" | "other";
export type SewerRateBasis = "swimmer" | "person" | "per_1000_ft2" | "each";

/** One dwelling type's overrides; any left out come from its name (bedrooms) and the project (its `UNIT-<type>` load template). */
export interface ServiceUnitTypeSpec {
  readonly bedrooms?: number;
  /** Water supply fixture units for one unit (the firm's value). */
  readonly wsfu?: number;
  /** Fixtures by connection type designator: `{ "WC-FT": 1, LAV: 1 }`. */
  readonly fixtures?: Readonly<Record<string, number>>;
  /** The project's load template for one unit (default `UNIT-<type>`). */
  readonly templateKey?: string;
  /** The utility's flat sewer rate for one unit (gpd). */
  readonly sewerGpd?: number;
}

export interface ServiceAmenitySpec {
  readonly kind: ServiceAmenityKind;
  readonly label?: string;
  /** Floor area: an area measure (`units.of("area", 2400, "ft2")`) or square feet. */
  readonly area?: Measure | number;
  /** Swimmers per day for a pool; users per day for a clubhouse or fitness room. */
  readonly persons?: number;
  readonly count?: number;
  readonly wsfu?: number;
  readonly fixtures?: Readonly<Record<string, number>>;
  readonly templateKey?: string;
  /** Average sewer flow for this use (gpd), overriding the rate table. */
  readonly sewerGpd?: number;
  /** Average water use beyond its sewer flow (gpd): pool make-up, irrigation. */
  readonly waterGpd?: number;
}

/** A jurisdiction's or utility's sewer rates; `source` is cited for the supplied rates. Unspecified rates keep their own source. */
export interface ServiceSewerRatesSpec {
  readonly source: string;
  readonly gpdPerPerson?: number;
  readonly personsPerBedroom?: number;
  readonly gpdPerBedroom?: number;
  readonly studioBedrooms?: number;
  readonly uses?: Partial<Record<ServiceAmenityKind, { readonly gpd: number; readonly per: SewerRateBasis; readonly clause?: string }>>;
}

export interface ServiceDemandSpec {
  /** Dwelling units by type: `{ "1BR": 120, "2BR": 80, "3BR": 16 }`. Absent: read from the model's unit spaces. */
  readonly unitMix?: Readonly<Record<string, number>>;
  /** Read the unit mix and amenity spaces from the model (default: when `unitMix` is absent). */
  readonly fromSpaces?: boolean;
  /** Restrict the model read to these dwelling and amenity spaces. Missing IDs are refused. */
  readonly spaceIds?: readonly string[];
  readonly unitTypes?: Readonly<Record<string, ServiceUnitTypeSpec>>;
  readonly amenities?: readonly ServiceAmenitySpec[];
  /** The utility's sewer rates (default: 12VAC5-610-670 Table 5.1). */
  readonly sewerRates?: ServiceSewerRatesSpec;
  /** The utility's sewer peak factor (default: Harmon's). */
  readonly peakFactor?: number;
  /** Average-day water per gallon of design sewer flow (default 1). */
  readonly waterToSewerRatio?: number;
  /** Demand curve: `ashrae_a`…`ashrae_d`, `ipc_e_tank` / `ipc_e_valve` / `firm` with `curvePoints`. Default: `buildingType`'s. */
  readonly curve?: "ashrae_a" | "ashrae_b" | "ashrae_c" | "ashrae_d" | "ipc_e_tank" | "ipc_e_valve" | "firm" | "legacy_fit";
  /** Picks the curve when `curve` is absent (default `apartment`, ASHRAE Curve C). */
  readonly buildingType?: "restaurant" | "hospital" | "nursing_home" | "dormitory" | "hotel" | "motel" | "apartment" | "office" | "school" | "other";
  readonly curvePoints?: readonly { readonly wsfu: number; readonly gpm: number }[];
  readonly curveNote?: string;
  /** The utility's meter schedule (default AWWA C700 displacement meters 5/8–2 in.). */
  readonly meterSchedule?: readonly { readonly size: string; readonly sizeIn: number; readonly maxGpm: number }[];
  readonly meterScheduleSource?: string;
  readonly serviceMaterial?: string;
  readonly serviceSpec?: string;
  readonly maxVelocityFps?: number;
  /** Place a "Utility demand summary" static table on this sheet (sheet id or number; `at` is paper mm from the top-left). Its view is named `UTILITY DEMAND SUMMARY (<sheet number>)` unless `name` is given; view names are unique in a model. */
  readonly table?: { readonly sheet: string; readonly at: { readonly x: Measure; readonly y: Measure }; readonly name?: string; readonly id?: string };
}

export interface ServiceDemandRow {
  readonly kind: "dwelling" | ServiceAmenityKind;
  readonly label: string;
  /** "given", or "model: 12 spaces". */
  readonly source: string;
  readonly spaceIds: readonly string[];
  readonly count: number;
  readonly bedrooms: number | null;
  readonly wsfuEach: number | null;
  readonly wsfu: number;
  readonly wsfuSource: string;
  readonly sewerGpd: number;
  readonly sewerBasis: string;
  readonly waterGpd: number;
  readonly cites: readonly string[];
}

export interface ServiceDemandReport {
  readonly ok: boolean;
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
  readonly issues: readonly { readonly severity: "error" | "warning" | "info"; readonly message: string }[];
  readonly table: {
    readonly columns: ReadonlyArray<{ readonly key: string; readonly label: string; readonly align?: "left" | "center" | "right" }>;
    readonly rows: ReadonlyArray<Readonly<Record<string, string>>>;
    readonly footerNotes: readonly string[];
  };
  /** The static table's view id and its viewport, when `table` was given. */
  readonly tableViewId: string | null;
  readonly viewportId: string | null;
}

const fixturesIn = (f: Readonly<Record<string, number>> | undefined) => (f ? { fixtures: { ...f } } : {});

function areaFt2(value: Measure | number | undefined, what: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) throw new ScriptRunError(`${what} must be a non-negative area in square feet.`);
    return value;
  }
  if (value.kind !== "area") throw new ScriptRunError(`${what} must be an area measure, got ${value.kind}.`);
  return measureIn(value, "ft2");
}

/** The calc's snake_case inputs for a spec. */
export function serviceDemandInputs(spec: ServiceDemandSpec): Record<string, unknown> {
  const r = spec.sewerRates;
  return {
    ...(spec.unitMix !== undefined ? { unit_mix: { ...spec.unitMix } } : {}),
    ...(spec.spaceIds !== undefined ? { space_ids: [...spec.spaceIds] } : {}),
    ...(spec.fromSpaces !== undefined ? { read_model_spaces: spec.fromSpaces } : {}),
    ...(spec.unitTypes !== undefined
      ? {
          unit_types: Object.fromEntries(
            Object.entries(spec.unitTypes).map(([k, t]) => [
              k,
              {
                ...(t.bedrooms !== undefined ? { bedrooms: t.bedrooms } : {}),
                ...(t.wsfu !== undefined ? { wsfu: t.wsfu } : {}),
                ...fixturesIn(t.fixtures),
                ...(t.templateKey !== undefined ? { template_key: t.templateKey } : {}),
                ...(t.sewerGpd !== undefined ? { sewer_gpd: t.sewerGpd } : {}),
              },
            ]),
          ),
        }
      : {}),
    amenities: (spec.amenities ?? []).map((a, i) => {
      const area = areaFt2(a.area, `amenities[${i}].area`);
      return {
        kind: a.kind,
        ...(a.label !== undefined ? { label: a.label } : {}),
        ...(area !== undefined ? { area_ft2: area } : {}),
        ...(a.persons !== undefined ? { persons: a.persons } : {}),
        ...(a.count !== undefined ? { count: a.count } : {}),
        ...(a.wsfu !== undefined ? { wsfu: a.wsfu } : {}),
        ...fixturesIn(a.fixtures),
        ...(a.templateKey !== undefined ? { template_key: a.templateKey } : {}),
        ...(a.sewerGpd !== undefined ? { sewer_gpd: a.sewerGpd } : {}),
        ...(a.waterGpd !== undefined ? { water_gpd: a.waterGpd } : {}),
      };
    }),
    ...(r !== undefined
      ? {
          sewer_rates: {
            source: r.source,
            ...(r.gpdPerPerson !== undefined ? { gpd_per_person: r.gpdPerPerson } : {}),
            ...(r.personsPerBedroom !== undefined ? { persons_per_bedroom: r.personsPerBedroom } : {}),
            ...(r.gpdPerBedroom !== undefined ? { gpd_per_bedroom: r.gpdPerBedroom } : {}),
            ...(r.studioBedrooms !== undefined ? { studio_bedrooms: r.studioBedrooms } : {}),
            ...(r.uses !== undefined ? { uses: Object.fromEntries(Object.entries(r.uses).map(([k, u]) => [k, { gpd: u.gpd, per: u.per, ...(u.clause !== undefined ? { clause: u.clause } : {}) }])) } : {}),
          },
        }
      : {}),
    ...(spec.peakFactor !== undefined ? { peak_factor: spec.peakFactor } : {}),
    ...(spec.waterToSewerRatio !== undefined ? { water_to_sewer_ratio: spec.waterToSewerRatio } : {}),
    ...(spec.curve !== undefined ? { curve: spec.curve } : {}),
    ...(spec.buildingType !== undefined ? { building_type: spec.buildingType } : {}),
    ...(spec.curvePoints !== undefined ? { firm_curve_points: spec.curvePoints.map((p) => ({ wsfu: p.wsfu, gpm: p.gpm })) } : {}),
    ...(spec.curveNote !== undefined ? { firm_curve_note: spec.curveNote } : {}),
    ...(spec.meterSchedule !== undefined ? { meter_schedule: spec.meterSchedule.map((m) => ({ size: m.size, size_in: m.sizeIn, max_gpm: m.maxGpm })) } : {}),
    ...(spec.meterScheduleSource !== undefined ? { meter_schedule_source: spec.meterScheduleSource } : {}),
    ...(spec.serviceMaterial !== undefined ? { service_material: spec.serviceMaterial } : {}),
    ...(spec.serviceSpec !== undefined ? { service_spec: spec.serviceSpec } : {}),
    ...(spec.maxVelocityFps !== undefined ? { max_velocity_fps: spec.maxVelocityFps } : {}),
  };
}

type ReportBody = Omit<ServiceDemandReport, "ok" | "issues" | "tableViewId" | "viewportId">;

function isReportBody(v: unknown): v is ReportBody {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return Array.isArray(r.rows) && typeof r.water === "object" && typeof r.sewer === "object" && typeof r.table === "object";
}

export function serviceDemand(ctx: ScriptContext, spec: ServiceDemandSpec): ServiceDemandReport {
  const res = ctx.calc({ calc: "plumbing.service_demand", inputs: serviceDemandInputs(spec) });
  if (!res.ok) throw new ScriptRunError(`plumbing.serviceDemand: ${res.reason}`);
  const issues = res.run.issues.map((i) => ({ severity: i.severity, message: i.message }));
  const detail = res.run.detail;
  if (!isReportBody(detail)) throw new ScriptRunError(`plumbing.serviceDemand: ${issues.filter((i) => i.severity === "error").map((i) => i.message).join(" ") || "the calc returned no report"}`);
  let tableViewId: string | null = null;
  let viewportId: string | null = null;
  if (spec.table) {
    tableViewId = documents.staticTable(ctx, {
      ...(spec.table.id !== undefined ? { id: spec.table.id } : {}),
      // View names are unique in a model: the default names the sheet, so another sheet's summary never collides.
      name: spec.table.name ?? `UTILITY DEMAND SUMMARY (${documents.inspectSheet(ctx, spec.table.sheet).number})`,
      columns: detail.table.columns.map((c) => ({ key: c.key, label: c.label, ...(c.align !== undefined ? { align: c.align } : {}) })),
      rows: detail.table.rows,
      footerNotes: detail.table.footerNotes,
    });
    viewportId = documents.place(ctx, spec.table.sheet, tableViewId, spec.table.at);
  }
  return { ...detail, ok: issues.every((i) => i.severity !== "error"), issues, tableViewId, viewportId };
}
