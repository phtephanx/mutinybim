import { moistAirInputKJPerKg } from "./moist-air-input";
import { DAMPER_LABELS, roundDamperType, type DamperKind } from "@permitzip/bim-library";
import {
  isReadonlyArray,
  asElementId,
  builtinPartType,
  elementsOfKind,
  insertPartOnRun,
  insulationLabel,
  len3,
  lengthText,
  MARK_MAX_LENGTH,
  parameterUnitForKind,
  paramsOfDims,
  resolveDim,
  resolveConnectors,
  runFacePlacement,
  runInsulationSchema,
  runNeighbours,
  sameInsulation,
  segmentAxis,
  siteBarometricPressurePa,
  siteOf,
  sub3,
  unitSystemOf,
  type Command,
  type DiagramHints,
  type DuctMaterial,
  type LinerSurface,
  type MepSystem,
  type ModelState,
  type PartInstance,
  type PartTypeDefinition,
  type QuantityBag,
  type RunInsulation,
  type RunSegment,
  type RunSize,
  type SheetTableGraphics,
  type SystemKind,
  type UnitSystem,
} from "@permitzip/bim-kernel";
import type { ProvisionSet, ProvisionSetInput } from "@permitzip/bim-calc";
import {
  DEFAULT_COOLING_SUPPLY_DELTA_T_C,
  DEFAULT_HEATING_SUPPLY_DELTA_T_C,
  DEHUMIDIFICATION_SETPOINT_PARAM,
  SELECTION_BASIS_PARAM_DEFS,
  designHumidity,
  selectionBasisParam,
  thermalLoadBag,
  thermalLoadTargets,
  type SelectionBasisKey,
} from "@permitzip/bim-pack-thermal";
import { convert, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { editElementValues } from "./output";
import type { PlacedPart } from "./kit-building";
import { energyCodeValues, type EnergyCodeData, type HvacRatings } from "./kit-parts";
import { levelOf } from "./levels";
import { resolveSheetElement } from "./sheet-reference";
import { airLinkMembers, isAirSource } from "./link-members";
import { onCompleteWorking, onWorking, sliceOf } from "./working";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { ductAcoustics, roomCrosstalk, type DuctAcousticsResult, type DuctAcousticsSpec, type RoomCrosstalkResult, type RoomCrosstalkSpec } from "./kit-duct-acoustics";
import { unitFlows, type UnitFlowsOptions, type UnitFlowsReport } from "./kit-unit-flow";

/**
 * `mechanical`: cross-MEP HVAC scripting helpers for duct system design,
 * automated duct sizing, building pressurization / air balance, inline dampers &
 * accessories, and air terminal connections.
 *
 * Keeps `@permitzip/bim-script` free of Mechanical pack imports by issuing
 * ordinary kernel commands (`set_system_design`, `resize_stretch`, `connect_into`,
 * `set_parameters`, `place_run_accessory`, `insertPartOnRun`) and invoking
 * registered Mechanical pack calcs/reads (`mechanical.duct_size`,
 * `mech.pressurization`, `mech.duct_system_pressure`, `mech.ventilation_outdoor_air`).
 */

const MM_PER_IN = 25.4;

function lengthMm(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return Math.round(value * 1000) / 1000;
  }
  if (value.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value.kind}.`);
  return Math.round(measureIn(value, "mm") * 1000) / 1000;
}

function altitudeMeters(value: Measure | number): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError("Altitude must be a finite number.");
    return value;
  }
  if (value.kind !== "length") throw new ScriptRunError(`Altitude must be a length measure, got ${value.kind}.`);
  return Math.round(measureIn(value, "m") * 1000) / 1000;
}

function resolveDuctSystem(model: ModelState, ref: string): MepSystem {
  const exact = model.elements[ref];
  if (exact?.kind === "mep_system" && exact.domain === "duct") return exact;
  const low = ref.trim().toLowerCase();
  const byName = elementsOfKind(model.elements, "mep_system").find(
    (s) => s.domain === "duct" && (s.id.toLowerCase() === low || s.name.trim().toLowerCase() === low),
  );
  if (byName) return byName;
  throw new ScriptRunError(`No duct system "${ref}" found in the working model. Route a duct on that system first or pass its system id.`);
}

function resolveStationMm(
  seg: RunSegment,
  spec: { readonly at?: Measure | number; readonly fromEnd?: Measure | number; readonly fraction?: number },
  what: string,
  units: UnitSystem,
): number {
  const totalMm = len3(sub3(seg.end, seg.start));
  if (spec.at !== undefined) return lengthMm(spec.at, `${what} station (at)`);
  if (spec.fromEnd !== undefined) {
    const dist = lengthMm(spec.fromEnd, `${what} offset from end (fromEnd)`);
    const station = Math.round((totalMm - dist) * 1000) / 1000;
    if (!(station > 0 && station < totalMm)) {
      throw new ScriptRunError(`${what} fromEnd (${lengthText(dist, units)}) falls outside segment ${seg.id} (length ${lengthText(totalMm, units)}).`);
    }
    return station;
  }
  const frac = spec.fraction ?? 0.5;
  if (!(Number.isFinite(frac) && frac > 0 && frac < 1)) {
    throw new ScriptRunError(`${what} fraction must be strictly between 0 and 1 (got ${frac}).`);
  }
  return Math.round(totalMm * frac * 1000) / 1000;
}

function sameRunSize(a: RunSize, b: RunSize): boolean {
  if (a.shape !== b.shape) return false;
  if (a.shape === "round" && b.shape === "round") return Math.abs(a.diameter - b.diameter) < 1;
  if ((a.shape === "rect" && b.shape === "rect") || (a.shape === "oval" && b.shape === "oval")) {
    return Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
  }
  return false;
}

/** Whether a link's design says it is a control signal, written flat or under `mechanical`. */
function isControlDesign(design: LinkMechanicalSystemsSpec["design"]): boolean {
  const raw = asRecord(design);
  const kind = (asRecord(raw?.mechanical) ?? raw)?.kind;
  return kind === "control" || kind === "signal";
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** `mech.unit_selection` returns null when it could not read the unit. */
function isSelectionDetail(v: unknown): v is Omit<UnitSelectionReport, "ok"> {
  const d = asRecord(v);
  return d !== null && typeof d.verdict === "string" && typeof d.summary === "string" && Array.isArray(d.checks) && Array.isArray(d.states) && Array.isArray(d.issues);
}

/** `mech.energy_code_check` returns null when it could not read the units. */
function isEnergyCodeDetail(v: unknown): v is Omit<EnergyCodeReport, "ok" | "openItems" | "issues"> {
  const d = asRecord(v);
  return d !== null && typeof d.climateZoneNote === "string" && Array.isArray(d.units) && Array.isArray(d.overall) && asRecord(d.code) !== null && asRecord(d.tables) !== null;
}

// ------------------------------------------------------------------ types

type SetSystemDesignCmd = Extract<Command, { type: "set_system_design" }>;

export interface DuctInsulationSpec {
  readonly kind: "wrap" | "liner";
  readonly thickness: Measure | number;
  readonly material?: string;
  readonly rValue?: number;
  readonly surface?: LinerSurface;
}

export interface DuctSizingCriteriaSpec {
  /** Target equal-friction rate in in. w.c. per 100 ft (e.g. `0.08`). */
  readonly frictionInPer100Ft?: number;
  /** Maximum air velocity in feet per minute (fpm). */
  readonly maxVelocityFpm?: number;
  /** Maximum rectangular aspect ratio width/height (e.g. `4`). */
  readonly maxAspectRatio?: number;
}

export interface MechanicalSystemDesignSpec {
  readonly name?: string;
  /** Site elevation (`units.ft(5280)` or meters). */
  readonly altitude?: Measure | number;
  /** Air temperature in °F (converted to °C for the kernel). */
  readonly temperatureF?: number;
  /** Air temperature in °C. */
  readonly temperatureC?: number;
  readonly material?: DuctMaterial;
  readonly frictionMethod?: "colebrook" | "altshul_tsal";
  /**
   * Duct wrap or liner insulation for the system (`null`: none). It goes on
   * every duct and fitting of the system already drawn, and is the default
   * new runs get. With `existing: "keep"` only the default changes.
   */
  readonly insulation?: DuctInsulationSpec | null;
  /** `"apply"` (the default): `insulation` also goes on the system's ducts already drawn. `"keep"`: they stay as they are. */
  readonly existing?: "apply" | "keep";
  /** Equal-friction and velocity sizing criteria (`null` resets to defaults). */
  readonly sizing?: DuctSizingCriteriaSpec | null;
  readonly fittingDefaults?: SetSystemDesignCmd["fittingDefaults"];
}

export interface SizeDuctsSpec {
  /** Duct system id or name (sizes all segments carrying airflow in that system). */
  readonly system?: string;
  /** Explicit duct segment ids to size. */
  readonly segments?: readonly string[];
  /** Explicit airflow in CFM (for standalone sizing without routed segments, or overriding segment flow). */
  readonly cfm?: number;
  /** Target duct cross-section shape (`"rect"` or `"round"`). */
  readonly shape?: "rect" | "round";
  /** System kind for standalone sizing when neither `system` nor `segments` is given (default `"supply_air"`). */
  readonly systemKind?: SystemKind;
  /** Hold rectangular duct height (`Measure` or mm, e.g. `units.in(12)` for ceiling plenum clearance). */
  readonly holdHeight?: Measure | number;
  readonly frictionInPer100Ft?: number;
  readonly maxVelocityFpm?: number;
  readonly maxAspectRatio?: number;
  /** Apply proposed sizes via `resize_stretch` (default `false` — propose only). */
  readonly apply?: boolean;
  /** Rethrow on unresizable short-stub refusals instead of skipping them cleanly (default `false`). */
  readonly strict?: boolean;
  /** Optional deterministic id prefix for `resize_stretch`. */
  readonly idPrefix?: string;
}

export interface DuctSizeProposal {
  readonly segmentId: string | null;
  readonly cfm: number;
  readonly shape: "rect" | "round";
  readonly current: RunSize | null;
  readonly suggested: RunSize;
  readonly changed: boolean;
  readonly applied: boolean;
  readonly velocityFpm: number | null;
  readonly frictionInPer100Ft: number | null;
}

export interface SizeDuctsResult {
  readonly systemId: string | null;
  readonly applied: boolean;
  readonly appliedCount: number;
  readonly segments: readonly DuctSizeProposal[];
  readonly skipped: readonly { readonly segmentId: string; readonly reason: string }[];
}

export interface AirBalanceSpec {
  /** Pressurization scope (`"model"`, `"level"`, or `"zone"`). */
  readonly scope?: "model" | "level" | "zone";
  /** Level id or name when `scope: "level"`. */
  readonly level?: string;
  /** Zone id when `scope: "zone"`. */
  readonly zoneId?: string;
  /** Optional duct system id or name to also compute `mech.duct_system_pressure` (fan ESP). */
  readonly system?: string;
}

export interface AirBalanceResult {
  readonly ok: boolean;
  readonly scope: "model" | "level" | "zone";
  readonly building: {
    readonly netCfm: number | null;
    readonly exhaustCfm: number | null;
    readonly makeupCfm: number | null;
    readonly outdoorCfm: number | null;
    readonly state: string | null;
  } | null;
  readonly zones: readonly unknown[];
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly pressure?: {
    readonly systemId: string;
    /** External static pressure for a connected fan. Without a fan this is null. Read totalPa and issues for the provisional path loss. */
    readonly requiredEspInWc: number | null;
    readonly totalPa: number | null;
    readonly criticalEnd: string | null;
    /** The critical path from the fan to its end, one step per duct, fitting and part that adds to it. */
    readonly criticalPath: readonly AirPressureStep[];
    /** Inline parts and terminals with no pressure drop entered: the total leaves them out. Empty when the total is complete. */
    readonly partsWithoutDrop: readonly { readonly elementId: string; readonly label: string }[];
    readonly issues: readonly { readonly severity: string; readonly message: string }[];
  };
  readonly raw: unknown;
}

/** One step of a duct system's critical path (`AirBalanceResult.pressure.criticalPath`). */
export interface AirPressureStep {
  readonly elementId: string;
  /** What it is: "14x10 duct", "VD-3 volume damper", "S-101 ceiling diffuser". */
  readonly label: string;
  /** `"part"` for an inline part or a terminal, counted from the pressure drop entered for it. */
  readonly kind: "duct" | "fitting" | "part";
  /** What it adds along this path, and the running total from the fan, in. w.g. */
  readonly lossInWc: number;
  readonly cumulativeInWc: number;
}

export interface SetPressureDropSpec {
  /** Placed parts (ids or `equipment.place` results): dampers, attenuators, filters, coils, diffusers, grilles, registers, louvers. */
  readonly parts: string | PlacedPart | readonly (string | PlacedPart)[];
  /** The pressure drop: a pressure measure, or a number in inches of water. `null` clears this placement's own drop and rated airflow. */
  readonly drop?: Measure | number | null;
  /** The airflow `drop` is rated at, CFM. Leave it out when the drop is already at the part's design airflow; `null` clears it. */
  readonly atCfm?: number | null;
  /** Loss coefficient C on the velocity pressure at the part's fan-side duct connector, used when the part has no drop. `null` clears it. */
  readonly lossCoefficient?: number | null;
}
export interface SetPressureDropResult {
  readonly partIds: readonly string[];
  /** The values written, by parameter key (`mechanical.pressure_drop` in in. w.g., `mechanical.pressure_drop_airflow` in CFM, `mechanical.loss_coefficient`). */
  readonly updated: Readonly<Record<string, number | null>>;
}

export type { DamperKind } from "@permitzip/bim-library";

/** The Mechanical add-on's air pressure drop parameters (bim-pack-mechanical fields/air-pressure-drop.ts). */
const PRESSURE_DROP_KEYS = { drop: "mechanical.pressure_drop", ratedAirflow: "mechanical.pressure_drop_airflow", lossCoefficient: "mechanical.loss_coefficient" } as const;
/** No real product sits above these; a value beyond them is a typing slip. */
const MAX_PART_DROP_IN_WC = 10;
const MAX_PART_LOSS_COEFFICIENT = 1000;
const PA_PER_IN_WC = 249.0889;

/** The duct pressure report's critical path (`mech.duct_system_pressure` detail) as script-facing steps in inches of water. */
function airPressureSteps(report: Record<string, unknown> | null): AirPressureStep[] {
  const path = Array.isArray(report?.criticalPath) ? (report.criticalPath as readonly unknown[]) : [];
  const elements = asRecord(report?.elements) ?? {};
  const inWc = (pa: unknown) => (typeof pa === "number" ? Math.round((pa / PA_PER_IN_WC) * 10_000) / 10_000 : 0);
  const steps: AirPressureStep[] = [];
  for (const raw of path) {
    const s = asRecord(raw);
    if (!s || typeof s.elementId !== "string") continue;
    const kind = asRecord(elements[s.elementId])?.kind;
    steps.push({ elementId: s.elementId, label: typeof s.label === "string" ? s.label : s.elementId, kind: kind === "part" ? "part" : kind === "fitting" ? "fitting" : "duct", lossInWc: inWc(s.lossPa), cumulativeInWc: inWc(s.cumulativePa) });
  }
  return steps;
}

function partsWithoutDrop(report: Record<string, unknown> | null): { readonly elementId: string; readonly label: string }[] {
  const list = Array.isArray(report?.partsWithoutDrop) ? (report.partsWithoutDrop as readonly unknown[]) : [];
  const out: { elementId: string; label: string }[] = [];
  for (const raw of list) {
    const p = asRecord(raw);
    if (p && typeof p.elementId === "string") out.push({ elementId: p.elementId, label: typeof p.label === "string" ? p.label : p.elementId });
  }
  return out;
}

export interface MountRegisterSpec {
  readonly segment: string;
  readonly typeId: string;
  readonly face: "left" | "right" | "top" | "bottom";
  readonly at?: Measure | number;
  readonly fromEnd?: Measure | number;
  readonly fraction?: number;
  readonly id?: string;
  readonly mark?: string;
  readonly values?: Readonly<Record<string, number | string | boolean>>;
}
export interface MountedRegister {
  readonly id: string;
  readonly fittingId: string;
  readonly segmentId: string;
  readonly atMm: number;
}

export interface PlaceDamperSpec {
  /** Straight duct segment id. */
  readonly segment: string;
  /** Damper type (`"volume"`, `"fire"`, `"smoke"`, `"fire_smoke"`, `"backdraft"`). Default `"volume"`. */
  readonly kind?: DamperKind;
  /** Distance from segment start (`Measure` or mm). */
  readonly at?: Measure | number;
  /** Distance back from segment end (`Measure` or mm). */
  readonly fromEnd?: Measure | number;
  /** Fractional position along segment in `(0, 1)` when `at` and `fromEnd` are omitted (default `0.5`). */
  readonly fraction?: number;
  /** Optional explicit damper `part_type` id (otherwise auto-creates/reuses an inline damper matching the duct size and air service). */
  readonly typeId?: string;
  /** Optional damper mark (e.g. `"FD-1"`, `"VD-3"`). */
  readonly mark?: string;
  /** Flip flow orientation along the duct. */
  readonly flip?: boolean;
  /** Optional deterministic id prefix. */
  readonly id?: string;
}

export interface PlaceMechanicalAccessorySpec {
  /** Straight duct or pipe segment id. */
  readonly segment: string;
  /** Inline part type id (inserted via `insertPartOnRun`), or omit when passing a pipe fitting `family`. */
  readonly typeId?: string;
  /** Optional part type definition if `typeId` is not yet in the model or built-in library. */
  readonly partType?: PartTypeDefinition;
  /** Optional pipe fitting family id (for `place_run_accessory` on hydronic/condensate pipe segments). */
  readonly family?: string;
  readonly params?: Readonly<Record<string, number | string>>;
  /** Distance from segment start (`Measure` or mm). */
  readonly at?: Measure | number;
  /** Distance back from segment end (`Measure` or mm). */
  readonly fromEnd?: Measure | number;
  /** Fractional position along segment in `(0, 1)` when `at` and `fromEnd` are omitted (default `0.5`). */
  readonly fraction?: number;
  readonly mark?: string;
  readonly flip?: boolean;
  readonly id?: string;
}

export interface PlaceMechanicalAccessoryResult {
  readonly id: string;
  readonly segmentId: string;
  readonly atMm: number;
  readonly mode: "inline_part" | "accessory";
  readonly typeId?: string;
  readonly family?: string;
}

export type DiffuserRef =
  | string
  | PlacedPart
  | { readonly elementId: string; readonly port?: string; readonly cfm?: number }
  | { readonly part: PlacedPart; readonly port?: string; readonly cfm?: number };

export interface ConnectDiffusersSpec {
  /** Air terminals (ids, `PlacedPart` handles, or `{ elementId/part, port?, cfm? }`). `cfm` is the design airflow (0 or more). */
  readonly from: readonly DiffuserRef[];
  /** Target duct trunk segment id, or `"nearest"`. */
  readonly into: string;
  /** Default terminal connector id (default `"neck"`). */
  readonly port?: string;
  /** Optional deterministic id prefix for `connect_into`. */
  readonly id?: string;
}

export interface ConnectDiffusersResult {
  readonly idPrefix: string;
  readonly connectedCount: number;
  readonly terminals: readonly { readonly elementId: string; readonly port: string; readonly cfm?: number }[];
}

export interface PsychrometricAirInput {
  /** Dry-bulb temperature (`units.of("temperature", 95, "degF")` or °C number). */
  readonly dryBulb: Measure | number;
  /** Relative humidity in `%` (0–100). */
  readonly relativeHumidityPct?: number;
  /** Wet-bulb temperature (`Measure` or °C number). */
  readonly wetBulb?: Measure | number;
  /** Dew-point temperature (`Measure` or °C number). */
  readonly dewPoint?: Measure | number;
  /** Humidity ratio (`Measure` of `humidity_ratio` or kg/kg number). */
  readonly humidityRatio?: Measure | number;
  /** Specific enthalpy (`Measure` of `specific_enthalpy` or kJ/kg number, SI 0 °C datum). */
  readonly enthalpy?: Measure | number;
  /** ASHRAE chart value in Btu/lb of dry air (0 °F datum). Omit enthalpy when using this. */
  readonly enthalpyBtuLb?: number;
}

export interface PsychrometricPressureInput {
  /** Override site barometric pressure (`Measure` of `pressure` or Pa number). Omit to use the model's site elevation automatically. */
  readonly barometricPressure?: Measure | number;
  /** Override site elevation (`Measure` of `length` or meters number). Omit to use the model's site elevation automatically. */
  readonly elevation?: Measure | number;
}

export type PsychrometricsSpec =
  | (PsychrometricAirInput & PsychrometricPressureInput & { readonly op: "state" })
  | (PsychrometricPressureInput & {
      readonly op: "siteCondition";
      /** Design condition `id` (e.g. `"summer-0.4-enthalpy"`) or `basis` (e.g. `"peak_enthalpy"`, `"cooling_dry_bulb"`, `"heating_dry_bulb"`). */
      readonly idOrBasis: string;
    })
  | (PsychrometricPressureInput & {
      readonly op: "mix";
      readonly streams: readonly (PsychrometricAirInput & {
        readonly label?: string;
        /** Volumetric airflow (`Measure` of `flow_air` or cfm number). */
        readonly airflow: Measure | number;
      })[];
    })
  | (PsychrometricPressureInput & {
      readonly op: "coil";
      readonly entering: PsychrometricAirInput;
      readonly leaving: PsychrometricAirInput;
      /** Volumetric airflow (`Measure` of `flow_air` or cfm number). */
      readonly airflow: Measure | number;
    })
  | (PsychrometricPressureInput & {
      readonly op: "erv";
      readonly outdoor: PsychrometricAirInput;
      readonly exhaust: PsychrometricAirInput;
      /** Volumetric airflow (`Measure` of `flow_air` or cfm number). */
      readonly airflow: Measure | number;
      readonly sensibleEffectiveness: number;
      readonly latentEffectiveness?: number;
    });

export interface PsychrometricsResult {
  readonly ok: boolean;
  readonly op: PsychrometricsSpec["op"];
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
  readonly detail: unknown;
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly raw: unknown;
}

/** `mechanical.selectUnit`: a unit with published cooling capacity tables and the design load it must carry. */
export interface UnitSelectionSpec {
  /** The placed unit's id or mark, or a part type id. */
  readonly unit: string;
  /** Outdoor cooling condition. Omit to use the site's cooling design condition (dry bulb with its wet bulb). */
  readonly outdoor?: { readonly dryBulb: Measure; readonly wetBulb: Measure };
  readonly room: {
    readonly dryBulb: Measure;
    readonly relativeHumidityPct: number;
    /** The highest room humidity the design accepts. Without it, too little moisture removal fails. */
    readonly maxRelativeHumidityPct?: number;
    /** Humidity that calls for the unit's subcooling or hot gas reheat. Default: `maxRelativeHumidityPct`, else `relativeHumidityPct`. */
    readonly humiditySetpointPct?: number;
    /** Change in the room's own sensible load per °F it warms, Btu/h per °F. It only sizes the temperature drift (default 0). */
    readonly uaBtuhPerF?: number;
  };
  /** Outdoor airflow (`flow_air` measure or cfm). */
  readonly outdoorAir: Measure | number;
  /** The room's own loads (`thermal_power` measures or Btu/h): no outdoor air, plenum or fan heat. */
  readonly roomLoad: { readonly sensible: Measure | number; readonly latent: Measure | number };
  /** Heat the return air picks up in a ceiling plenum (`thermal_power` measure or Btu/h). */
  readonly plenumHeat?: Measure | number;
  /** Indoor fan power into the airstream at full airflow, W, and which side of the cooling coil it is on. */
  readonly fan: {
    readonly watts: number;
    readonly position: "blow_through" | "draw_through";
    /** Project fan heat in watts at other published stages. */
    readonly stageWatts?: readonly { readonly stage: number; readonly watts: number }[];
  };
  /** Published pressure range of this exact capacity table. Supply already corrected capacities where required. */
  readonly tablePressure?: { readonly minPa: number; readonly maxPa: number; readonly source: string };
  readonly heating?: {
    /** Omit to use the site's heating design condition. */
    readonly outdoorDryBulb?: Measure;
    readonly roomDryBulb: Measure;
    /** The room's heat loss without outdoor air (`thermal_power` measure or Btu/h). */
    readonly roomLoss: Measure | number;
    /** The heating coil's output at this outdoor temperature (`thermal_power` measure or Btu/h). */
    readonly capacity: Measure | number;
    readonly outdoorAir?: Measure | number;
    readonly airflow?: Measure | number;
  };
  /**
   * Also keep the cooling conditions, loads and humidity setpoint on the placed
   * unit (its `design_*` values). An `hvac_system_schematic` then draws the
   * unit's air states and airflows, solved again each time it is drawn.
   */
  readonly saveToUnit?: boolean;
}

export type UnitSelectionStatus = "pass" | "fail" | "not_verified";

export interface UnitSelectionReport {
  /** False when the check could not run (`summary` says why). */
  readonly ok: boolean;
  readonly verdict: UnitSelectionStatus;
  readonly summary: string;
  readonly source: string | null;
  readonly checks: readonly {
    readonly id: "cooling_total" | "cooling_sensible" | "cooling_latent" | "heating";
    readonly label: string;
    readonly status: UnitSelectionStatus;
    readonly requiredBtuh: number;
    readonly availableBtuh: number | null;
    /** Negative is the shortfall. */
    readonly marginBtuh: number | null;
    readonly marginPct: number | null;
    readonly note?: string;
  }[];
  readonly states: readonly {
    readonly point: string;
    readonly label: string;
    readonly airflowCfm: number;
    readonly dryBulbF: number;
    readonly wetBulbF: number;
    readonly relativeHumidityPct: number;
    readonly humidityRatio: number;
    readonly enthalpyKJPerKg: number;
  }[];
  readonly stages: readonly {
    readonly stage: number;
    readonly airflowCfm: number;
    readonly requiredTotalBtuh: number | null;
    readonly requiredSensibleBtuh: number | null;
    readonly requiredLatentBtuh: number | null;
    readonly availableTotalBtuh: number | null;
    readonly availableSensibleBtuh: number | null;
    readonly availableLatentBtuh: number | null;
    readonly reason?: string;
  }[];
  readonly balance: { readonly runtimeFraction: number | null; readonly roomRelativeHumidityPct: number | null; readonly note: string } | null;
  /** A unit with published subcooling or hot gas reheat capacity: how long each mode runs, the air leaving it, and the room temperature drift. */
  readonly dehumidification: {
    readonly setpointPct: number;
    readonly called: boolean;
    readonly holdsBoth: boolean;
    readonly roomDrift: { readonly dryBulbF: number; readonly driftF: number } | null;
    readonly note: string;
    readonly modes: readonly {
      readonly mode: "cooling" | "subcooling" | "hot_gas_reheat";
      readonly label: string;
      readonly totalBtuh: number | null;
      /** Negative: the mode heats the air. */
      readonly sensibleBtuh: number | null;
      readonly latentBtuh: number | null;
      readonly leaving: { readonly dryBulbF: number; readonly wetBulbF: number; readonly relativeHumidityPct: number } | null;
      readonly runShare: number | null;
      readonly reason?: string;
    }[];
  } | null;
  readonly heating: { readonly mixedDryBulbF: number; readonly riseF: number; readonly leavingDryBulbF: number; readonly requiredLeavingDryBulbF: number } | null;
  readonly issues: readonly string[];
}

/** `mechanical.energyCodeCheck`: which units, and what the model can't say about the project. */
export interface EnergyCodeCheckSpec {
  /** Placed units by id or mark, or part type ids. Default: every placed fan cooling unit. */
  readonly units?: readonly string[];
  /** A code by id: "iecc_2021", or one saved with `mechanical.saveEnergyCode`. Default: the project's energy code of record. With neither, the check doesn't run. */
  readonly code?: string;
  /** Such as "4A", as the code names it. Default: the site's stated zone; an estimated one is never used. */
  readonly climateZone?: string;
  /** Left out: checked as `all_other`, and the report says it was assumed. */
  readonly occupancy?: "all_other" | "group_r";
  readonly storiesAboveGrade?: number;
  readonly ventilationHoursPerYear?: number;
  /** Values for the project facts the code declares itself (`facts` with `of: "project"`). */
  readonly project?: Readonly<Record<string, number | string | boolean>>;
  /** Values for a unit the model doesn't hold yet, by the unit's id or mark. They win over the part's. */
  readonly given?: Readonly<Record<string, EnergyCodeGiven>>;
}

export interface EnergyCodeGiven extends EnergyCodeData, Omit<Partial<HvacRatings>, keyof EnergyCodeData> {
  /** Values for the unit facts the code declares itself, by parameter name. */
  readonly declared?: Readonly<Record<string, number | string | boolean>>;
}

export interface EnergyCodeProvisionResult {
  /** The provision's id in the code. */
  readonly id: string;
  readonly label: string;
  readonly requirement: "required" | "not_required" | "unknown";
  /** Whether the selected product provides it; `unknown` when its data doesn't say. */
  readonly provided: "yes" | "no" | "unknown";
  readonly section: string;
  readonly input: string;
  readonly reason: string;
  /** The local changes this answer rests on, each with its reason. */
  readonly amendments: readonly string[];
}

/** `mechanical.energyCode`: a code as data, to read or to amend. */
export interface EnergyCodeRecord {
  /** Every code this model can use, by id. */
  readonly codes: readonly string[];
  /** The code with its amendments applied: parameters, tables, exceptions and provisions. Null when it can't be used. */
  readonly code: ProvisionSet | null;
  readonly amendments: readonly string[];
  readonly problem: string | null;
  /** What a formula in a code may read about a unit and the project. */
  readonly vocabulary: readonly { readonly name: string; readonly label: string; readonly type: "quantity" | "text" | "boolean"; readonly unit?: string }[];
}

/** Columns and rows ready for `documents.staticTable(ctx, table)`. */
export interface EnergyCodeTable {
  readonly name: string;
  readonly columns: readonly { readonly key: string; readonly label: string; readonly widthMm: number; readonly align?: "left" | "center" | "right" }[];
  readonly rows: readonly Readonly<Record<string, string>>[];
  readonly footerNotes: readonly string[];
}

export interface EnergyCodeReport {
  /** False when the check could not run (`issues` says why). It is not a verdict. */
  readonly ok: boolean;
  /** The code used, why it was chosen, and every local change it holds. */
  readonly code: { readonly id: string; readonly label: string; readonly jurisdiction: string | null; readonly source: string | null; readonly chosen: "named" | "code_of_record"; readonly notes: readonly string[]; readonly amendments: readonly string[] } | null;
  readonly climateZone: string | null;
  readonly climateZoneNote: string;
  readonly occupancy: "all_other" | "group_r";
  readonly occupancyAssumed: boolean;
  readonly units: readonly { readonly id: string; readonly label: string; readonly typeName: string; readonly checks: readonly EnergyCodeProvisionResult[] }[];
  /** Required and not provided, required and not stated, or unknown. */
  readonly openItems: readonly { readonly unit: string; readonly provision: string; readonly requirement: "required" | "unknown"; readonly provided: "no" | "unknown" | "yes"; readonly section: string; readonly reason: string }[];
  /** Provisions over all the units together, such as the building's cooling without economizers. */
  readonly overall: readonly EnergyCodeProvisionResult[];
  readonly skipped: readonly string[];
  readonly notChecked: readonly string[];
  /** `comcheck` holds the values to type into COMcheck by hand. Nothing is sent there. */
  readonly tables: { readonly requirements: EnergyCodeTable; readonly openItems: EnergyCodeTable; readonly comcheck: EnergyCodeTable } | null;
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
}

export interface MultiZoneVentilationZoneSpec {
  readonly zoneId: string;
  readonly name: string;
  /** Zone outdoor airflow Voz (`Measure` of `flow_air` or cfm number). */
  readonly voz: Measure | number;
  /** Zone primary airflow Vpz (`Measure` of `flow_air` or cfm number). */
  readonly primaryAirflow: Measure | number;
  /** Optional discharge airflow Vdz (`Measure` of `flow_air` or cfm number). */
  readonly dischargeAirflow?: Measure | number;
  readonly ez?: number;
  readonly primaryAirFractionEp?: number;
  readonly localRecirculationEr?: number;
  readonly rpPzCfm?: number;
  readonly raAzCfm?: number;
}

export interface VentilationMultiZoneSpec {
  /** Serving unit element id in the model. Omit when passing explicit `zones`. */
  readonly unitId?: string;
  readonly systemLabel?: string;
  readonly standard?: "ashrae_62_1" | "imc";
  readonly method?: "simplified" | "appendix_a";
  readonly occupantDiversityD?: number;
  /** Override system primary airflow Vps (`Measure` of `flow_air` or cfm number). */
  readonly systemPrimaryAirflow?: Measure | number;
  readonly unitOutdoorAir?: Measure | number | null;
  readonly unitMinOutdoorAir?: Measure | number | null;
  readonly unitExhaust?: Measure | number | null;
  /** Optional explicit zones for standalone multi-zone evaluation. */
  readonly zones?: readonly MultiZoneVentilationZoneSpec[];
}

export interface VentilationMultiZoneResult {
  readonly ok: boolean;
  readonly ev: number | null;
  readonly xs: number | null;
  readonly vouCfm: number | null;
  readonly vpsCfm: number | null;
  readonly votCfm: number | null;
  readonly criticalZoneName: string | null;
  readonly unitComparison: string;
  readonly conflicts: readonly string[];
  /**
   * Model mode (`unitId`): whether air from rooms that must be exhausted (art rooms, science labs, locker rooms, shops)
   * can come back in this unit's supply beyond their use's limit. Null when the unit serves no such room or zones were
   * given by hand. `over` also puts a warning in `issues`.
   */
  readonly recirculation: VentilationRecirculationCheck | null;
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly detail: unknown;
  readonly raw: unknown;
}

export interface VentilationRecirculationCheck {
  /** `not_applicable`: the air stays among such rooms, or the unit supplies outdoor air only. */
  readonly status: "not_applicable" | "within" | "over";
  /** One entry per limit: the rooms it covers, the supply to their zones, the exhaust their use requires, the exhaust counted (only exhaust modeled in a zone that holds nothing but such rooms, each zone capped at its own supply; required exhaust is a target, not a credit), and the share of the unit's supply that can be their air. */
  readonly groups: readonly { readonly maxSupplyFraction: number; readonly spaceIds: readonly string[]; readonly suppliedCfm: number; readonly requiredExhaustCfm: number; readonly exhaustCfm: number; readonly returnedCfm: number; readonly share: number; readonly within: boolean }[];
}

// ------------------------------------------------------------------ damper part builder

function buildInlineDamperDefinition(kind: DamperKind, segment: RunSegment, systemKind: SystemKind, flip: boolean): { readonly typeId: string; readonly definition: PartTypeDefinition } {
  const { size } = segment;
  const meta = DAMPER_LABELS[kind];
  const L = meta.lengthMm;
  const halfL = L / 2;

  if (size.shape === "round") {
    const z = segmentAxis(segment).z;
    // Inline placement can spin a level part in plan but cannot turn it upside down.
    const direction = Math.abs(z) > 0.99 ? ((z > 0) !== flip ? 1 : -1) : 0;
    return roundDamperType(kind, size.diameter, systemKind, direction);
  }

  const w = size.shape === "rect" || size.shape === "oval" ? size.width : 300;
  const h = size.shape === "rect" || size.shape === "oval" ? size.height : 300;
  const wIn = Math.round((w / MM_PER_IN) * 10) / 10;
  const hIn = Math.round((h / MM_PER_IN) * 10) / 10;
  const typeId = `mutiny.damper.${kind}.${Math.round(w)}x${Math.round(h)}`;
  const definition: PartTypeDefinition = {
    familyName: meta.family,
    typeName: `${wIn}"x${hIn}"`,
    category: "duct_accessory",
    description: `Inline ${meta.family.toLowerCase()} sized to match ${wIn}"x${hIn}" rectangular duct.`,
    typeParams: [
      { name: "length", label: "Length", kind: "length", unit: "mm", min: 50 },
      { name: "width", label: "Width", kind: "length", unit: "mm", min: 50 },
      { name: "height", label: "Height", kind: "length", unit: "mm", min: 50 },
      { name: "damper_kind", label: "Damper kind", kind: "text" },
    ],
    typeValues: { length: L, width: w, height: h, damper_kind: kind },
    instanceParams: [],
    connectors: [
      { id: "in", label: "Inlet", domain: "duct", systemKind, position: [-halfL, 0, 0], direction: [-1, 0, 0], shape: "rect", width: { param: "width" }, height: { param: "height" }, endType: "mechanical.slip", flowDirection: "in" },
      { id: "out", label: "Outlet", domain: "duct", systemKind, position: [halfL, 0, 0], direction: [1, 0, 0], shape: "rect", width: { param: "width" }, height: { param: "height" }, endType: "mechanical.slip", flowDirection: "out" },
    ],
    geometry: [
      { kind: "box", center: [0, 0, 0], size: [{ param: "length" }, { param: "width" }, { param: "height" }] },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [{ param: "length" }, { param: "width" }] },
      { kind: "line", from: [-halfL, { param: "width", scale: -0.5 }], to: [halfL, { param: "width", scale: 0.5 }] },
    ],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1" },
  };
  return { typeId, definition };
}

// ------------------------------------------------------------------ public API


export interface DeliveryAirState { readonly dryBulbC: number; readonly relativeHumidity: number }
export interface DeliveryAirStream { readonly dryAirKgPerS: number; readonly leaving: DeliveryAirState | "untreated" }
export interface OutdoorAirDeliverySpec {
  readonly spaceId: string;
  readonly conditionId: string;
  readonly destination: "room" | "return";
  readonly room: DeliveryAirState;
  readonly primaryDryAirKgPerS: number;
  readonly fanHeatW: number;
  readonly supply: DeliveryAirStream | readonly (DeliveryAirStream & { readonly hour: number })[];
}
export interface AirDeliveryLoad { readonly sensibleW: number; readonly latentW: number; readonly totalW: number }
export interface AirDeliveryHour {
  readonly hour: number;
  readonly spaceLoad: AirDeliveryLoad;
  readonly residual: AirDeliveryLoad;
  readonly upstream: AirDeliveryLoad & { readonly waterKgPerS: number };
  readonly delivery: AirDeliveryLoad & { readonly waterKgPerS: number };
  readonly coil: AirDeliveryLoad;
  readonly coilWaterKgPerS: number;
  readonly offCoil: { readonly dryBulbC: number; readonly humidityRatioKgPerKg: number } | null;
  readonly warnings: readonly string[];
  readonly netW: number;
  readonly roomSupplyKgPerS: number;
  readonly exhaustKgPerS: number;
  readonly recirculatedKgPerS: number;
  readonly inletDryBulbC: number;
  readonly inletHumidityRatio: number;
  readonly outdoorDryBulbC: number;
  readonly outdoorHumidityRatio: number;
  readonly deliveredDryBulbC: number;
  readonly deliveredHumidityRatio: number;
}
export interface OutdoorAirDeliveryReport {
  readonly spaceId: string;
  readonly conditionId: string;
  readonly destination: "room" | "return";
  readonly fanHeatW: number;
  readonly barometricPa: number;
  readonly rows: readonly AirDeliveryHour[];
  readonly upstreamPeak: AirDeliveryHour;
  readonly coilPeak: AirDeliveryHour;
  readonly netPeak: AirDeliveryHour;
}

/** Options for `mechanical.designDayLoads(ctx, spec?)`. */
export interface DesignDayLoadsSpec {
  /** Optional space IDs to evaluate (defaults to conditioned/zoned spaces). */
  readonly spaceIds?: readonly string[];
  /** Optional HVAC unit ID whose served zones/spaces to evaluate. */
  readonly unitId?: string;
  /** Indoor cooling setpoint (°F). Default 75 °F. */
  readonly indoorCoolingF?: number;
  /** Indoor heating setpoint (°F). Default 70 °F. */
  readonly indoorHeatingF?: number;
  /** Indoor relative humidity (%). Default 50%. */
  readonly indoorRhPct?: number;
  /** Room air less supply air in cooling (°F). It sizes room airflow, not the load. Default 20 °F: 55 °F supply into a 75 °F room. Packaged units often supply 60 to 62 °F, so use 13 to 15. */
  readonly supplyDeltaTF?: number;
  /** Supply air less room air in heating (°F). It sizes room airflow, not the load. Default 34 °F: 104 °F supply into a 70 °F room. */
  readonly heatingSupplyDeltaTF?: number;
  /** Infiltration for every exposed room (ACH). Omit to keep each room's own rate. */
  readonly infiltrationAch?: number;
  /** Include unconditioned / unzoned spaces (default false when zones exist). */
  readonly includeUnconditioned?: boolean;
  /** When true, writes/updates deterministic `basis: "calc"` thermal `load_point` elements for every solved space. */
  readonly apply?: boolean;
}

/** One unit's cooling load at its own peak hour, from `designDayLoads().units`. */
export interface UnitPeakLoad {
  readonly unitId: string;
  readonly mark: string;
  readonly spaceIds: readonly string[];
  /** The design day and the solar hour (0 to 24) of the peak. */
  readonly conditionId: string;
  readonly hour: number;
  readonly roomSensibleBtuh: number;
  readonly roomLatentBtuh: number;
  /** The unit's outdoor air at the coil, after any energy recovery. */
  readonly outdoorAirSensibleBtuh: number;
  readonly outdoorAirLatentBtuh: number;
  readonly fanHeatBtuh: number;
  readonly sensibleBtuh: number;
  readonly latentBtuh: number;
  /** Estimated gross coil load including fan heat. Check design-condition capacity separately. */
  readonly totalBtuh: number;
  /** Sum of individual room peaks. These may occur at different hours. */
  readonly sumOfRoomPeaksBtuh: number;
  readonly supplyCfm: number;
  readonly outdoorAirCfm: number;
  /** Air entering the unit before relief. Only the remainder reaches the mixer. */
  readonly returnAirCfm: number;
  readonly reliefAirCfm: number;
  /** An open return assumes room conditions and omits plenum heat pickup. */
  readonly openReturn: boolean;
  /** Nameplate net rating or nominal tons, for reference only. */
  readonly ratedBtuh: number | null;
  readonly ratedFrom: "net_rating" | "nominal_tons" | null;
  /** True when at least one fan input uses a default (600 Pa or 62% efficiency). */
  readonly fanAssumed: boolean;
}

export interface IncompleteUnitLoad {
  readonly unitId: string;
  readonly mark: string;
  readonly spaceIds: readonly string[];
  readonly reason: string;
  /** Same-hour room demand only. Excludes ventilation and fan heat. */
  readonly roomPeak: {
    readonly conditionId: string;
    readonly hour: number;
    readonly sensibleBtuh: number;
    readonly latentBtuh: number;
    readonly totalBtuh: number;
  } | null;
}

export interface DesignDayLoadsResult {
  readonly ok: boolean;
  readonly coolingTotalBtuh: number;
  readonly coolingTons: number;
  readonly coolingSensibleBtuh: number;
  readonly coolingLatentBtuh: number;
  readonly heatingTotalBtuh: number;
  /** Sum of the room airflows, each from the room's own load without outdoor air. */
  readonly supplyCfm: number;
  /** The supply air differences the airflows assume (°F). Not the output of a selected unit. */
  readonly supplyDeltaTF: number;
  readonly heatingSupplyDeltaTF: number;
  readonly ft2PerTon: number | null;
  readonly appliedLoadPoints: number;
  readonly spaces: readonly Record<string, unknown>[];
  /** Preliminary coil loads for units with verified intake paths. Check equipment data at design conditions. */
  readonly units: readonly UnitPeakLoad[];
  readonly incompleteUnits: readonly IncompleteUnitLoad[];
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly detail: unknown;
  readonly raw: ReturnType<ScriptContext["calc"]>;
}

/** Options for `mechanical.loadCalculationReport(ctx, spec?)`. */
export interface LoadCalculationReportSpec {
  /** Report one level or one zone, by id. The whole building when neither is given. */
  readonly levelId?: string;
  readonly zoneId?: string;
  /** Report only these rooms. */
  readonly spaceIds?: readonly string[];
  readonly indoorCoolingF?: number;
  readonly indoorHeatingF?: number;
  readonly indoorRhPct?: number;
  /** Room air less supply air in cooling (°F). Default 20. */
  readonly supplyDeltaTF?: number;
  /** Supply air less room air in heating (°F). Default 34. */
  readonly heatingSupplyDeltaTF?: number;
}

/** Room-only peaks exclude ventilation and fan heat. The separate design-day reference includes untreated outdoor air. */
export interface LoadReportRoom {
  readonly spaceId: string;
  readonly label: string;
  readonly zoneName: string | null;
  readonly unitMarks: readonly string[];
  readonly floorAreaFt2: number;
  /** Room load at its own peak hour, before outdoor air and fan heat. */
  readonly roomCoolingPeak: IncompleteUnitLoad["roomPeak"];
  readonly roomHeatingBtuh: number;
  /** Design-day reference values with untreated outdoor air, for comparison with saved loads. */
  readonly coolingSensibleBtuh: number;
  readonly coolingLatentBtuh: number;
  readonly coolingTotalBtuh: number;
  readonly heatingTotalBtuh: number;
  readonly supplyCfm: number;
  readonly airflowGovernedBy: "cooling" | "heating" | "ventilation";
  readonly oaCfm: number;
  /** The loads saved on the room, or null when none are. */
  readonly savedCoolingBtuh: number | null;
  readonly savedHeatingBtuh: number | null;
}

/** What `mechanical.loadCalculationReport` returns: the numbers the load report sheet tables print. */
export interface LoadCalculationReportResult {
  readonly ok: boolean;
  /** Why there is no report, in words. Null when `ok`. */
  readonly problem: string | null;
  readonly scopeLabel: string;
  readonly building: {
    readonly roomCount: number;
    readonly floorAreaFt2: number;
    /** Noncoincident sum of room-only peaks, before ventilation and fan heat. */
    readonly roomOnly: {
      readonly sensibleBtuh: number | null;
      readonly latentBtuh: number | null;
      readonly coolingBtuh: number | null;
      readonly heatingBtuh: number;
    };
    /** Reference sum with untreated outdoor air at each room’s own peak. */
    readonly sumOfRoomPeaksBtuh: number;
    readonly sensibleBtuh: number;
    readonly latentBtuh: number;
    readonly heatingBtuh: number;
    readonly supplyCfm: number;
    readonly outdoorAirCfm: number;
    readonly coolingBtuhPerFt2: number | null;
    readonly heatingBtuhPerFt2: number | null;
    readonly ft2PerTon: number | null;
  } | null;
  /** Each unit's coil load at its own peak hour, for units whose outdoor air path is known. Check product data before selecting. */
  readonly units: readonly UnitPeakLoad[];
  /** Units whose coil load can't be worked, with the reason and what their rooms need at one hour. */
  readonly incompleteUnits: readonly IncompleteUnitLoad[];
  readonly rooms: readonly LoadReportRoom[];
  /** What makes up the reference peaks including untreated outdoor air. */
  readonly parts: readonly { readonly part: string; readonly coolingBtuh: number | null; readonly heatingBtuh: number | null }[];
  /** Whether the loads saved in the model agree with this calculation. */
  readonly savedLoads: { readonly status: "agree" | "differ" | "incomplete" | "not_saved" | "another_engine"; readonly message: string } | null;
  /** Every input the model does not state, and everything left out, with the rooms or units it touches. Show it to the engineer. */
  readonly toConfirm: readonly { readonly topic: string; readonly message: string; readonly where: readonly string[] }[];
  /** How many sheet tables each list needs, for `placeLoadReport` `page`. */
  readonly pages: { readonly rooms: number; readonly assumptions: number };
  readonly raw: ReturnType<ScriptContext["calc"]>;
}

/** Options for `mechanical.placeLoadReport(ctx, sheetRef, options)`. */
export interface PlaceLoadReportOptions {
  /** Paper position from the sheet's top-left corner. */
  readonly at: { readonly x: Measure; readonly y: Measure };
  readonly section: "summary" | "rooms" | "assumptions";
  /** Which page of a long list, from 1. `loadCalculationReport().pages` says how many there are. */
  readonly page?: number;
  readonly levelId?: string;
  readonly zoneId?: string;
  readonly title?: string;
  readonly textSize?: Measure;
  readonly graphics?: SheetTableGraphics;
  readonly id?: string;
}

export interface BuildingEnvelopeScheduleSpec {
  /** Retain source precision for net assembly areas and U-values in SI and for air flows used in later calculations. */
  readonly sourcePrecision?: boolean;
  readonly spaceIds?: readonly string[];
  readonly unitId?: string;
  readonly indoorCoolingF?: number;
  readonly indoorHeatingF?: number;
  /** Code the compliance column checks against: `"ashrae_90_1_2019"` (default) or `"iecc_2021"` (Tables C402.1.4 / C402.4). Every row keeps its 90.1 limit as `ashrae901Limit`. */
  readonly codeBasis?: "ashrae_90_1_2019" | "iecc_2021";
  /** IECC column: `"group_r"` for residential Group R (multifamily), else `"all_other"` (default, with a warning). */
  readonly occupancy?: "group_r" | "all_other";
  /** Check against this climate zone instead of the site's (reported as source `"override"`). */
  readonly climateZone?: string;
  /** IECC wall row for walls that are not mass walls (default `"wood_framed_and_other"`). */
  readonly framedWallClass?: "metal_building" | "metal_framed" | "wood_framed_and_other";
  /** IECC roof row (default `"insulation_above_deck"`). */
  readonly roofClass?: "insulation_above_deck" | "metal_building" | "attic_and_other";
  /** The building has daylight-responsive controls (IECC C402.4.1.1: 40 % WWR in climate zones 0 to 6). */
  readonly daylightResponsiveControls?: boolean;
}

/** One room's inputs to the load calculation, each with where it came from. */
export interface SpaceLoadAssumption extends Readonly<Record<string, unknown>> {
  readonly spaceId: string;
  readonly spaceNumber: string;
  readonly spaceName: string;
  readonly occupants: number;
  readonly occupantSource: string;
  readonly lpdWPerFt2: number;
  readonly lightingSource: string;
  readonly epdWPerFt2: number;
  readonly equipmentSource: string;
  /**
   * When its people, lights and equipment run. `coolingDay` is the cooling design day in words: "06:00–21:00 (20–100%)", "All day" or "Off".
   * `source` is "room" (own or inherited from a suite), "unit" (serving unit) or "none" (full all day).
   * A fallback indicates an unusable schedule or a missing cooling day rule. Both use full gains all day.
   */
  readonly gainHours: { readonly scheduleKey: string | null; readonly scheduleName: string | null; readonly source: "room" | "unit" | "none"; readonly inheritedFromSpaceId?: string; readonly fallback?: "unusable_schedule" | "no_cooling_rule"; readonly coolingDay: string };
}

export interface BuildingEnvelopeScheduleResult {
  readonly ok: boolean;
  readonly grossExtWallFt2: number;
  readonly glazingFt2: number;
  readonly overallWwrPct: number;
  readonly roofFt2: number;
  readonly groundSlabFt2: number;
  readonly totalUaBtuhPerF: number;
  readonly assemblies: readonly Record<string, unknown>[];
  readonly byOrientation: readonly Record<string, unknown>[];
  readonly surfaces?: readonly Record<string, unknown>[];
  readonly spaceAssumptions: readonly SpaceLoadAssumption[];
  readonly simulationBasis: Record<string, unknown> | null;
  readonly totals: Record<string, unknown> | null;
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly raw: ReturnType<ScriptContext["calc"]>;
}

export interface SpaceThermalLoadsSpec {
  /** Single space id (or pass `spaceIds` for several spaces at once). */
  readonly spaceId?: string;
  /** Multiple space ids to update with the same thermal load basis. */
  readonly spaceIds?: readonly string[];
  /** Lighting power density (`power_per_area`, e.g. `units.of("power_per_area", 0.64, "W/ft2")`), or `null` to clear and revert to the space use's ASHRAE 90.1 allowance. */
  readonly lightingPowerDensity?: Measure | null;
  /** Plug / equipment load density (`power_per_area`, e.g. `units.of("power_per_area", 0.75, "W/ft2")`), or `null` to clear and revert to the space use's plug-load density. */
  readonly plugLoadDensity?: Measure | null;
  /** Design-day infiltration rate (`air_change_rate`, e.g. `units.of("air_change_rate", 0.35, "ACH")`, or plain ACH number), or `null` to clear. */
  readonly infiltration?: Measure | number | null;
  /** Cooling thermostat setpoint (`temperature`, e.g. `units.of("temperature", 75, "degF")`), or `null` to clear. */
  readonly coolingSetpoint?: Measure | null;
  /** Heating thermostat setpoint (`temperature`, e.g. `units.of("temperature", 70, "degF")`), or `null` to clear. */
  readonly heatingSetpoint?: Measure | null;
}

export interface SpaceThermalLoadsResult {
  readonly spaceIds: readonly string[];
  readonly updated: Readonly<Record<string, number | null>>;
}

/** EnergyPlus compiler basis only. No run or professional approval is implied. */
interface ThermalEvidenceQuantity<K extends string, U extends string> {
  readonly kind: K;
  readonly value: number;
  readonly unit: U;
}

export interface MechanicalDesignDayBasis {
  readonly schema: "thermal-design-day-basis/1";
  readonly method: "energyplus_design_day_zone_sensible_sizing";
  readonly modelId: string;
  readonly modelRevision: number;
  readonly epJsonVersion: string;
  readonly epJsonDigest: string;
  readonly expectedZones: readonly { readonly spaceId: string; readonly zoneName: string }[];
  readonly siteLocation: "authored" | "compiler_default";
  readonly designDays: readonly {
    readonly id: string;
    readonly source: "authored" | "compiler_default";
    readonly dryBulb: ThermalEvidenceQuantity<"temperature", "degC">;
    readonly wetBulb?: ThermalEvidenceQuantity<"temperature", "degC">;
  }[];
  readonly zones: readonly {
    readonly spaceId: string;
    readonly floorArea: ThermalEvidenceQuantity<"area", "m2">;
    readonly occupants: ThermalEvidenceQuantity<"count", "ea">;
    readonly lighting: ThermalEvidenceQuantity<"power_real", "W">;
    readonly equipment: ThermalEvidenceQuantity<"power_real", "W">;
    readonly infiltration: ThermalEvidenceQuantity<"air_change_rate", "ACH">;
    readonly outdoorAir: ThermalEvidenceQuantity<"flow_air", "m3/s">;
    /** `outdoorAir` is "ventilation_calc" when the governing ventilation result (Voz) set the figure. */
    readonly sources: Readonly<Record<"occupants" | "lighting" | "equipment" | "infiltration", "authored" | "space_use" | "load_point" | "ashrae_default">>
      & { readonly outdoorAir: "authored" | "space_use" | "load_point" | "ashrae_default" | "ventilation_calc" };
  }[];
  readonly missingFacts: readonly { readonly fact: string; readonly spaceId?: string }[];
  readonly compileWarnings: readonly string[];
  readonly schemaErrors: readonly string[];
}

export type MechanicalLinkMemberRef =
  | string
  | PlacedPart
  | { readonly elementId: string; readonly connector?: string }
  | { readonly part: PlacedPart; readonly connector?: string };

function isPlacedMember(entry: Exclude<MechanicalLinkMemberRef, string>): entry is PlacedPart {
  return "connector" in entry && typeof entry.connector === "function";
}

export interface MechanicalLinkDesignSpec {
  readonly kind?: "flow" | "return" | "bypass" | "control" | "signal";
  readonly service?: string;
  readonly label?: string;
  readonly pipeSize?: string;
  readonly ductSize?: string;
  readonly flowGpm?: number;
  readonly gpm?: number;
  readonly flowCfm?: number;
  readonly cfm?: number;
  readonly dashed?: boolean;
  readonly [key: string]: unknown;
}

export interface LinkMechanicalSystemsSpec {
  /** Upstream source equipment id or `PlacedPart` (e.g. DOAS, Chiller, Boiler, BMS Controller). */
  readonly sourceId: string | PlacedPart;
  /** Optional output connector/port id on the source equipment (e.g. `"supply"`, `"chw_out"`, `"control_out"`). */
  readonly sourcePort?: string;
  /** Downstream equipment members (ids, `PlacedPart` handles, or `{ elementId/part, connector? }`). */
  readonly members: readonly MechanicalLinkMemberRef[];
  /** Optional explicit link role (defaults to `"branch"`; `"feeder"` is valid for single-member feeds). */
  readonly role?: string;
  /** Optional human-readable link description (max 120 chars). */
  readonly description?: string;
  /** Optional mechanical logical/control design payload (flat fields stored under `design.mechanical`, or adapter-keyed record). */
  readonly design?: MechanicalLinkDesignSpec | Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Optional deterministic link id (defaults to `ctx.id("mlink")`). */
  readonly id?: string;
}

export interface LinkMechanicalSystemsResult {
  readonly linkId: string;
  /** `"controls"` for a control signal from a unit's own controller. */
  readonly adapter: "mechanical" | "controls";
  readonly sourceId: string;
  readonly sourcePort?: string;
  readonly role?: string;
  readonly members: readonly { readonly elementId: string; readonly connector?: string }[];
}

export type MechanicalSchematicViewKind = "hydronic_schematic" | "hvac_system_schematic";

export interface CreateMechanicalSchematicViewSpec {
  /** Live mechanical diagram kind (`"hydronic_schematic"` or `"hvac_system_schematic"`). */
  readonly kind: MechanicalSchematicViewKind;
  /** Optional human-readable view name (defaults to `"Hydronic Schematic"` or `"HVAC System Schematic"`). */
  readonly name?: string;
  /** Optional deterministic view id (defaults to `ctx.id("mview")`). */
  readonly id?: string;
  /** Draw composable internal part sections cutaway inside equipment blocks (default `true`). */
  readonly showInternalSections?: boolean;
  /** Draw logical control and signal interlock links alongside flow paths (default `true`). */
  readonly showControls?: boolean;
  /** Optional subsystem scope filter (e.g. system id, equipment mark, or subsystem tag; max 40 chars). */
  readonly systemScope?: string;
  /** Optional additional diagram hints (`compact`, `maxWidthMm`, `phaseScope`, etc.). */
  readonly hints?: Partial<DiagramHints>;
}

export interface CreateMechanicalSchematicViewResult {
  readonly viewId: string;
  readonly name: string;
  readonly kind: MechanicalSchematicViewKind;
}

export const mechanical = {
  /**
   * Configures design parameters on a duct system via `set_system_design`:
   * altitude, air temperature, duct material, friction method, wrap/liner
   * insulation, equal-friction / max-velocity / aspect-ratio sizing criteria, and
   * fitting defaults. Insulation also goes on the system's ducts already drawn
   * (`set_run_insulation`, scope system) unless `existing: "keep"`.
   */
  setSystemDesign(ctx: ScriptContext, systemRef: string, spec: MechanicalSystemDesignSpec): { readonly systemId: string } {
    const systemId = onWorking(ctx, "mechanical.setSystemDesign", (m) => {
      const existing = m.elements[systemRef];
      if (existing?.kind === "mep_system" && existing.domain === "duct") return existing.id;
      const low = systemRef.trim().toLowerCase();
      const byName = elementsOfKind(m.elements, "mep_system").find(
        (s) => s.domain === "duct" && (s.id.toLowerCase() === low || s.name.trim().toLowerCase() === low),
      );
      return byName?.id ?? systemRef;
    });

    const temperatureC =
      spec.temperatureC !== undefined
        ? spec.temperatureC
        : spec.temperatureF !== undefined
          ? Math.round((((spec.temperatureF - 32) * 5) / 9) * 1000) / 1000
          : undefined;

    const insulation: RunInsulation | null | undefined =
      spec.insulation === undefined
        ? undefined
        : spec.insulation === null
          ? null
          : {
              kind: spec.insulation.kind,
              thicknessMm: lengthMm(spec.insulation.thickness, "Duct insulation thickness"),
              ...(spec.insulation.material ? { material: spec.insulation.material } : {}),
              ...(spec.insulation.rValue !== undefined ? { rValue: spec.insulation.rValue } : {}),
              ...(spec.insulation.surface ? { surface: spec.insulation.surface } : {}),
            };

    const design: NonNullable<SetSystemDesignCmd["design"]> = {
      ...(spec.altitude !== undefined ? { altitudeM: altitudeMeters(spec.altitude) } : {}),
      ...(temperatureC !== undefined ? { temperatureC } : {}),
      ...(spec.material !== undefined ? { material: spec.material } : {}),
      ...(spec.frictionMethod !== undefined ? { frictionMethod: spec.frictionMethod } : {}),
      ...(insulation !== undefined ? { insulation } : {}),
      ...(spec.sizing !== undefined ? { sizing: spec.sizing } : {}),
    };

    const slice = sliceOf(ctx);
    const existedBefore = slice !== undefined && slice.elements[systemId] !== undefined;
    const missingRunKinds =
      !slice || slice.complete
        ? []
        : (["run_segment", "run_fitting"] as const).filter((k) => !slice.reads.kinds?.includes(k));

    if (insulation !== undefined && spec.existing !== "keep" && existedBefore && missingRunKinds.length > 0) {
      const sysName = onWorking(ctx, "mechanical.setSystemDesign", (m) => {
        const sys = m.elements[systemId];
        return sys?.kind === "mep_system" ? sys.name : systemId;
      });
      throw new ScriptRunError(
        `mechanical.setSystemDesign insulates every duct already drawn on ${sysName}, but this script's reads don't include all of them. Add ${missingRunKinds.map((k) => `"${k}"`).join(" and ")} to reads.kinds, or pass existing: "keep" to change only the default for new runs.`,
      );
    }

    ctx.edit({
      type: "set_system_design",
      systemId,
      ...(spec.name ? { name: spec.name } : {}),
      ...(Object.keys(design).length > 0 ? { design } : {}),
      ...(spec.fittingDefaults ? { fittingDefaults: spec.fittingDefaults } : {}),
    });

    // The system's insulation is the default new runs get. A person who insulates
    // a system means its ducts too (MutinyBench ED-13), so they get it as well,
    // in the same script, unless the script asks to keep them as they are.
    if (insulation !== undefined) {
      const normalized = insulation === null ? null : runInsulationSchema.parse(insulation);
      const wanted = normalized ?? undefined;
      const drawn = onWorking(ctx, "mechanical.setSystemDesign", (m) => {
        const system = m.elements[systemId];
        const pieces = Object.values(m.elements).filter((e) => (e.kind === "run_segment" || e.kind === "run_fitting") && e.systemId === systemId && e.domain === "duct");
        const differ = pieces.filter((e) => (e.kind === "run_segment" || e.kind === "run_fitting") && !sameInsulation(e.insulation, wanted));
        return { name: system?.kind === "mep_system" ? system.name : systemId, count: pieces.length, start: (differ.find((e) => e.kind === "run_segment") ?? differ[0])?.id, differ: differ.length };
      });
      const what = wanted ? insulationLabel(wanted).toLowerCase() : "no insulation";
      const pieces = `${drawn.count} duct piece${drawn.count === 1 ? "" : "s"}`;
      if (spec.existing === "keep") {
        if (existedBefore && missingRunKinds.length > 0) {
          ctx.report("mechanical.setSystemDesign", `${drawn.name}: new runs get ${what}. Ducts already drawn were left as they are; to change them, add ${missingRunKinds.map((k) => `"${k}"`).join(" and ")} to reads.kinds and leave out existing: "keep".`);
        } else {
          ctx.report("mechanical.setSystemDesign", `${drawn.name}: new runs get ${what}. Its ${pieces} already drawn were left as they are${drawn.differ > 0 ? ` (${drawn.differ} not insulated that way)` : ""}; to change them, leave out existing: "keep".`);
        }
      } else if (drawn.start) {
        ctx.edit({ type: "set_run_insulation", elementId: drawn.start, insulation: normalized, scope: "system" });
        ctx.report("mechanical.setSystemDesign", `${drawn.name}: ${what} on its ${pieces}, and on new runs.`);
      } else {
        ctx.report("mechanical.setSystemDesign", `${drawn.name}: ${what} on its ${pieces}, and on new runs.`);
      }
    }

    return { systemId };
  },

  /**
   * Sizes one or more duct segments (or a standalone CFM lookup) using the Mechanical
   * pack's `mechanical.duct_size` criteria read. When `apply: true`, resizes changed
   * duct segments via `resize_stretch`.
   */
  sizeDucts(ctx: ScriptContext, spec: SizeDuctsSpec): SizeDuctsResult {
    const holdHeightMm = spec.holdHeight !== undefined ? lengthMm(spec.holdHeight, "Duct holdHeight") : undefined;

    const target = onWorking(ctx, "mechanical.sizeDucts", (m) => {
      const sys = spec.system ? resolveDuctSystem(m, spec.system) : null;
      if (spec.segments && spec.segments.length > 0) {
        return { systemId: sys?.id ?? null, segmentIds: [...spec.segments] };
      }
      if (sys) {
        const segs = elementsOfKind(m.elements, "run_segment")
          .filter((s) => s.domain === "duct" && s.systemId === sys.id)
          .map((s) => s.id);
        return { systemId: sys.id, segmentIds: segs };
      }
      return { systemId: null, segmentIds: [] as string[] };
    });

    // Standalone sizing lookup (no segments, just cfm)
    if (target.segmentIds.length === 0) {
      if (spec.cfm === undefined) {
        throw new ScriptRunError("mechanical.sizeDucts needs `system`, `segments`, or an explicit `cfm` value.");
      }
      const ans = ctx.read<Record<string, unknown>>("mechanical.duct_size", {
        cfm: spec.cfm,
        ...(spec.shape ? { shape: spec.shape } : {}),
        ...(target.systemId ? { system_id: target.systemId } : {}),
        ...(spec.systemKind ? { system_kind: spec.systemKind } : {}),
        ...(holdHeightMm !== undefined ? { height_mm: holdHeightMm } : {}),
        ...(spec.frictionInPer100Ft !== undefined ? { friction_in_per_100ft: spec.frictionInPer100Ft } : {}),
        ...(spec.maxVelocityFpm !== undefined ? { max_velocity_fpm: spec.maxVelocityFpm } : {}),
        ...(spec.maxAspectRatio !== undefined ? { max_aspect_ratio: spec.maxAspectRatio } : {}),
      });
      const pick = asRecord(ans.suggested);
      const size = pick?.size as RunSize | undefined;
      if (!size) throw new ScriptRunError("mechanical.duct_size did not return a suggested duct size.");
      return {
        systemId: target.systemId,
        applied: false,
        appliedCount: 0,
        segments: [
          {
            segmentId: null,
            cfm: spec.cfm,
            shape: size.shape === "round" ? "round" : "rect",
            current: null,
            suggested: size,
            changed: true,
            applied: false,
            velocityFpm: typeof pick?.velocityFpm === "number" ? pick.velocityFpm : null,
            frictionInPer100Ft: typeof pick?.frictionInPer100Ft === "number" ? pick.frictionInPer100Ft : null,
          },
        ],
        skipped: [],
      };
    }

    const proposals: Array<{
      segmentId: string;
      cfm: number;
      shape: "rect" | "round";
      current: RunSize;
      suggested: RunSize;
      changed: boolean;
      applied: boolean;
      velocityFpm: number | null;
      frictionInPer100Ft: number | null;
    }> = [];
    const skipped: Array<{ readonly segmentId: string; readonly reason: string }> = [];
    const prefix = spec.idPrefix ?? ctx.id("dsize");
    let appliedCount = 0;

    // Pass 1: compute target sizes for every duct segment before issuing any resize commands.
    for (const segId of target.segmentIds) {
      const segInfo = onWorking(ctx, "mechanical.sizeDucts:seg", (m) => {
        const seg = m.elements[segId];
        if (seg?.kind !== "run_segment" || seg.domain !== "duct") return null;
        return { flow: seg.flow, size: seg.size };
      });
      if (!segInfo) {
        skipped.push({ segmentId: segId, reason: "Not a duct segment." });
        continue;
      }
      const cfm = spec.cfm ?? (segInfo.flow > 0 ? segInfo.flow : undefined);
      if (cfm === undefined) {
        skipped.push({ segmentId: segId, reason: "Segment carries 0 CFM and no explicit `cfm` override was given." });
        continue;
      }
      const ans = ctx.read<Record<string, unknown>>("mechanical.duct_size", {
        element_id: segId,
        cfm,
        ...(spec.shape ? { shape: spec.shape } : {}),
        ...(holdHeightMm !== undefined ? { height_mm: holdHeightMm } : {}),
        ...(spec.frictionInPer100Ft !== undefined ? { friction_in_per_100ft: spec.frictionInPer100Ft } : {}),
        ...(spec.maxVelocityFpm !== undefined ? { max_velocity_fpm: spec.maxVelocityFpm } : {}),
        ...(spec.maxAspectRatio !== undefined ? { max_aspect_ratio: spec.maxAspectRatio } : {}),
      });
      const pick = asRecord(ans.suggested);
      const suggested = pick?.size as RunSize | undefined;
      if (!suggested) {
        skipped.push({ segmentId: segId, reason: "No duct size returned." });
        continue;
      }
      const changed = !sameRunSize(segInfo.size, suggested);
      proposals.push({
        segmentId: segId,
        cfm,
        shape: suggested.shape === "round" ? "round" : "rect",
        current: segInfo.size,
        suggested,
        changed,
        applied: false,
        velocityFpm: typeof pick?.velocityFpm === "number" ? pick.velocityFpm : null,
        frictionInPer100Ft: typeof pick?.frictionInPer100Ft === "number" ? pick.frictionInPer100Ft : null,
      });
    }

    // Pass 2: group contiguous changed segments sharing the same target size into connected stretches
    // so elbows between them resize cleanly without inserting reducers on short stubs.
    if (spec.apply === true) {
      const sizeKey = (s: RunSize): string =>
        s.shape === "round"
          ? `round:${Math.round(s.diameter)}`
          : s.shape === "rect" || s.shape === "oval"
            ? `${s.shape}:${Math.round(s.width)}x${Math.round(s.height)}`
            : JSON.stringify(s);
      const areaOf = (s: RunSize): number =>
        s.shape === "round"
          ? Math.PI * (s.diameter / 2) ** 2
          : s.shape === "rect" || s.shape === "oval"
            ? s.width * s.height
            : 0;

      const bySize = new Map<string, { readonly size: RunSize; readonly segIds: string[] }>();
      for (const p of proposals) {
        if (!p.changed) continue;
        const key = sizeKey(p.suggested);
        const bucket = bySize.get(key);
        if (bucket) bucket.segIds.push(p.segmentId);
        else bySize.set(key, { size: p.suggested, segIds: [p.segmentId] });
      }

      const stretches = onWorking(ctx, "mechanical.sizeDucts:stretches", (m) => {
        const out: Array<{ readonly size: RunSize; readonly segmentIds: readonly string[] }> = [];
        const sortedGroups = [...bySize.values()].sort((a, b) => areaOf(b.size) - areaOf(a.size));
        for (const group of sortedGroups) {
          const wanted = new Set<string>(group.segIds);
          const visited = new Set<string>();
          for (const seed of group.segIds) {
            if (visited.has(seed)) continue;
            const comp: string[] = [];
            const queue: string[] = [seed];
            const walkSeen = new Set<string>([seed]);
            while (queue.length > 0) {
              const cur = queue.shift() as string;
              if (wanted.has(cur) && !visited.has(cur)) {
                visited.add(cur);
                comp.push(cur);
              }
              const el = m.elements[cur];
              if (!el) continue;
              // Traverse through segments in `wanted` and non-hosted inline fittings (elbows/transitions) between them.
              if (el.kind !== "run_segment" && el.kind !== "run_fitting") continue;
              if (el.kind === "run_segment" && !wanted.has(cur)) continue;
              for (const nb of runNeighbours(m.elements, cur)) {
                if (nb.includes("#") || walkSeen.has(nb)) continue;
                const nbEl = m.elements[nb];
                if (!nbEl) continue;
                if ((nbEl.kind === "run_segment" && wanted.has(nb)) || nbEl.kind === "run_fitting") {
                  walkSeen.add(nb);
                  queue.push(nb);
                }
              }
            }
            if (comp.length > 0) out.push({ size: group.size, segmentIds: comp });
          }
        }
        return out;
      });

      const appliedIds = new Set<string>();
      const proposalById = new Map(proposals.map((p) => [p.segmentId, p]));
      let stepIdx = 0;

      for (const stretch of stretches) {
        stepIdx += 1;
        try {
          ctx.edit({
            type: "resize_stretch",
            idPrefix: `${prefix}-${stepIdx}`,
            segmentIds: [...stretch.segmentIds],
            size: stretch.size,
          });
          for (const id of stretch.segmentIds) appliedIds.add(id);
        } catch (err) {
          if (spec.strict === true || !(err instanceof ScriptRunError)) throw err;
          if (stretch.segmentIds.length === 1) {
            skipped.push({ segmentId: stretch.segmentIds[0]!, reason: err.message });
            continue;
          }
          // Fall back to resizing resizable segments individually while skipping unresizable short stubs.
          for (const [subIdx, segId] of stretch.segmentIds.entries()) {
            try {
              ctx.edit({
                type: "resize_stretch",
                idPrefix: `${prefix}-${stepIdx}-${subIdx + 1}`,
                segmentIds: [segId],
                size: stretch.size,
              });
              appliedIds.add(segId);
            } catch (subErr) {
              if (!(subErr instanceof ScriptRunError)) throw subErr;
              skipped.push({ segmentId: segId, reason: subErr.message });
            }
          }
        }
      }

      for (const id of appliedIds) {
        const p = proposalById.get(id);
        if (p) p.applied = true;
      }
      appliedCount = appliedIds.size;
    }

    return {
      systemId: target.systemId,
      applied: appliedCount > 0,
      appliedCount,
      segments: proposals,
      skipped,
    };
  },

  /**
   * Each unit's connected terminal flow beside its scheduled flow: walks the
   * runs joined to every unit's source connector (as the engine's flow walk
   * does), adds up the terminals' design flows and compares the sum with the
   * scheduled flow (`scheduled`, else the unit connector's flow, else a part
   * value). A terminal with no flow is counted as unknown, never as zero.
   * Reads: `part`, `part_type`, `run_segment`, `run_fitting`, `mep_system`, `load_point`, `service_catalog`.
   */
  unitFlows(ctx: ScriptContext, options: UnitFlowsOptions = {}): UnitFlowsReport {
    // A hosted load point has no reciprocal link on the duct. A filtered read
    // that omits points would otherwise make a loaded run look complete.
    const slice = sliceOf(ctx);
    if (slice && !sliceHoldsAll(slice, "load_point") && Object.values(slice.elements).some((e) => e.kind === "run_segment" || e.kind === "run_fitting")) {
      throw new ScriptReadError('mechanical.unitFlows needs all load points on existing runs. Include "load_point" in reads.kinds and run the script again.');
    }
    return onWorking(ctx, "mechanical.unitFlows", (model) => unitFlows(model, options));
  },

  /**
   * Runs `mech.pressurization` (building / level / zone exhaust vs makeup + outdoor air
   * balance) and optionally `mech.duct_system_pressure` (fan ESP & critical path) on
   * a named duct system.
   */
  airBalance(ctx: ScriptContext, spec: AirBalanceSpec = {}): AirBalanceResult {
    const scope = spec.scope ?? "model";
    const resolvedLevelId = scope === "level" && spec.level ? levelOf(ctx, spec.level) : undefined;
    const pressRes = ctx.calc({
      calc: "mech.pressurization",
      inputs: {
        scope,
        ...(resolvedLevelId ? { level_id: resolvedLevelId } : {}),
        ...(spec.zoneId ? { zone_id: spec.zoneId } : {}),
      },
    });

    if (!pressRes.ok) {
      return {
        ok: false,
        scope,
        building: null,
        zones: [],
        issues: [{ severity: "error", message: pressRes.reason }],
        raw: pressRes,
      };
    }

    const val = (key: string) => pressRes.run.values.find((v) => v.key === key)?.value ?? null;
    const detailRec = asRecord(pressRes.run.detail);
    const hasBuilding = detailRec?.building !== null && detailRec?.building !== undefined;

    let pressure: AirBalanceResult["pressure"];
    if (spec.system) {
      const sysId = onWorking(ctx, "mechanical.airBalance:system", (m) => resolveDuctSystem(m, spec.system!).id);
      const espRes = ctx.calc({
        calc: "mech.duct_system_pressure",
        inputs: { system_id: sysId },
      });
      if (espRes.ok) {
        const ev = (k: string) => espRes.run.values.find((v) => v.key === k)?.value ?? null;
        const report = asRecord(espRes.run.detail);
        pressure = {
          systemId: sysId,
          requiredEspInWc: typeof ev("required_esp_in_wc") === "number" ? (ev("required_esp_in_wc") as number) : null,
          totalPa: typeof ev("total_pa") === "number" ? (ev("total_pa") as number) : null,
          criticalEnd: typeof ev("critical_end") === "string" ? (ev("critical_end") as string) : null,
          criticalPath: airPressureSteps(report),
          partsWithoutDrop: partsWithoutDrop(report),
          issues: espRes.run.issues.map((i) => ({ severity: i.severity, message: i.message })),
        };
      } else {
        pressure = {
          systemId: sysId,
          requiredEspInWc: null,
          totalPa: null,
          criticalEnd: null,
          criticalPath: [],
          partsWithoutDrop: [],
          issues: [{ severity: "error", message: espRes.reason }],
        };
      }
    }

    const issues = pressRes.run.issues.map((i) => ({ severity: i.severity, message: i.message }));
    return {
      ok: issues.every((i) => i.severity !== "error") && (pressure ? pressure.issues.every((i) => i.severity !== "error") : true),
      scope,
      building: hasBuilding
        ? {
            netCfm: typeof val("building_net_cfm") === "number" ? (val("building_net_cfm") as number) : null,
            exhaustCfm: typeof val("building_exhaust_cfm") === "number" ? (val("building_exhaust_cfm") as number) : null,
            makeupCfm: typeof val("building_makeup_cfm") === "number" ? (val("building_makeup_cfm") as number) : null,
            outdoorCfm: typeof val("building_outdoor_cfm") === "number" ? (val("building_outdoor_cfm") as number) : null,
            state: typeof val("building_state") === "string" ? (val("building_state") as string) : null,
          }
        : null,
      zones: Array.isArray(detailRec?.zones) ? detailRec.zones : [],
      issues,
      ...(pressure ? { pressure } : {}),
      raw: pressRes,
    };
  },

  /** Mount a register at its single connector directly on a level rigid duct. */
  mountRegister(ctx: ScriptContext, spec: MountRegisterSpec): MountedRegister {
    const id = spec.id ?? ctx.id("register");
    const fittingId = id + "-tap";
    const { place, atMm, connectorId } = onWorking(ctx, "mechanical.mountRegister", (m) => {
      const seg = m.elements[spec.segment];
      if (seg?.kind !== "run_segment" || seg.domain !== "duct") {
        throw new ScriptRunError("Choose a straight duct segment for the register.");
      }
      if ([spec.at, spec.fromEnd, spec.fraction].filter((v) => v !== undefined).length > 1) {
        throw new ScriptRunError("Specify just one of at, fromEnd, or fraction.");
      }
      const pinned = m.elements[spec.typeId];
      const def = pinned?.kind === "part_type" ? pinned.definition : builtinPartType(spec.typeId)?.definition;
      if (def?.category !== "air_terminal" || def.connectors.length !== 1) {
        throw new ScriptRunError("Choose an air terminal with a single duct connector, or define one with parts.part and terminalParams first.");
      }
      const atMm = resolveStationMm(seg, spec, "mechanical.mountRegister", unitSystemOf(m));
      const connector = resolveConnectors(def, spec.values)[0]!;
      const pose = runFacePlacement(seg, atMm, spec.face, connector, def.connectors[0]?.widthAxis);
      if ("refused" in pose) throw new ScriptRunError(pose.refused);
      const place: Command = {
        type: "place_part", partId: id, typeId: spec.typeId, levelId: seg.levelId, ...pose,
        ...(pinned ? {} : { partType: def }),
        ...(seg.partition ? { zone: seg.partition.zone } : {}),
        ...(spec.mark ? { mark: spec.mark } : {}),
        ...(spec.values ? { values: spec.values } : {}),
      };
      return { place, atMm, connectorId: connector.id };
    });
    ctx.editSteps(place);
    ctx.editSteps({ type: "attach_run_face", partId: id, fittingId, segmentId: spec.segment,
      connectorId, s: atMm, face: spec.face });
    return { id, fittingId, segmentId: spec.segment, atMm };
  },

  /**
   * Places an inline volume, fire, smoke, combination fire/smoke, or backdraft damper
   * on a straight duct segment using typed length units (`at`, `fromEnd`, or `fraction`).
   * Automatically matches the duct's rectangular or round cross-section and sets
   * `damper_kind` so rated-wall crossing checks recognize it immediately.
   */
  placeDamper(ctx: ScriptContext, spec: PlaceDamperSpec): PlaceMechanicalAccessoryResult {
    const kind: DamperKind = spec.kind ?? "volume";
    const resolved = onWorking(ctx, "mechanical.placeDamper", (m) => {
      const seg = m.elements[spec.segment];
      if (seg?.kind !== "run_segment" || seg.domain !== "duct") {
        throw new ScriptRunError(`"${spec.segment}" is not a straight duct segment in the working model.`);
      }
      const sys = m.elements[seg.systemId];
      const systemKind: SystemKind = sys?.kind === "mep_system" ? sys.systemKind : "supply_air";
      const atMm = resolveStationMm(seg, spec, "mechanical.placeDamper", unitSystemOf(m));

      const built = spec.typeId
        ? {
            typeId: spec.typeId,
            definition:
              m.elements[spec.typeId]?.kind === "part_type"
                ? undefined
                : builtinPartType(spec.typeId)?.definition,
          }
        : buildInlineDamperDefinition(kind, seg, systemKind, spec.flip === true);

      // Legacy level damper IDs encode size alone. Keep compatible pins and
      // explicit choices intact, but never retag a damper serving another duct.
      const existing = m.elements[built.typeId];
      const otherService = !spec.typeId && existing?.kind === "part_type" &&
        existing.definition.connectors.some((c) => c.domain === "duct" && c.systemKind && c.systemKind !== systemKind);
      const typeId = otherService ? `${built.typeId}.${systemKind}` : built.typeId;
      const pinned = m.elements[typeId]?.kind === "part_type";
      const idPrefix = spec.id ?? ctx.id("dmp");
      const meta = DAMPER_LABELS[kind];
      const plan = insertPartOnRun(m, {
        runId: seg.id,
        atMm,
        partDefinitionId: typeId,
        ...(!pinned && built.definition ? { partType: built.definition } : {}),
        idPrefix,
        ...(spec.flip ? { flip: true } : {}),
        mark: spec.mark ?? `${meta.code}-${idPrefix.slice(-4).toUpperCase()}`,
      });
      if ("refused" in plan) throw new ScriptRunError(`mechanical.placeDamper: ${plan.refused}`);
      return { id: `${idPrefix}-part`, segmentId: seg.id, atMm, typeId, commands: plan };
    });

    for (const cmd of resolved.commands) ctx.editSteps(cmd);
    return {
      id: resolved.id,
      segmentId: resolved.segmentId,
      atMm: resolved.atMm,
      mode: "inline_part",
      typeId: resolved.typeId,
    };
  },

  /**
   * Places an inline mechanical accessory part (`typeId` via `insertPartOnRun`, e.g.
   * VAV box, inline fan, silencer, damper) on a straight duct/pipe run, or a hosted
   * pipe accessory (`family` via `place_run_accessory`) on a hydronic/condensate run.
   */
  placeAccessory(ctx: ScriptContext, spec: PlaceMechanicalAccessorySpec): PlaceMechanicalAccessoryResult {
    const resolved = onWorking(ctx, "mechanical.placeAccessory", (m) => {
      const seg = m.elements[spec.segment];
      if (seg?.kind !== "run_segment") {
        throw new ScriptRunError(`"${spec.segment}" is not a straight run segment in the working model.`);
      }
      const atMm = resolveStationMm(seg, spec, "mechanical.placeAccessory", unitSystemOf(m));

      if (spec.family && !spec.typeId) {
        const accessoryId = spec.id ?? ctx.id("macc");
        return {
          mode: "accessory" as const,
          id: accessoryId,
          segmentId: seg.id,
          atMm,
          family: spec.family,
        };
      }

      if (!spec.typeId) {
        throw new ScriptRunError("mechanical.placeAccessory requires `typeId` (for inline parts) or `family` (for hosted pipe accessories).");
      }
      const pinned = m.elements[spec.typeId]?.kind === "part_type";
      const def = pinned ? undefined : (spec.partType ?? builtinPartType(spec.typeId)?.definition);
      if (!pinned && !def) {
        throw new ScriptRunError(`Part type "${spec.typeId}" was not found in the model or built-in library; pass \`partType\` too.`);
      }
      const idPrefix = spec.id ?? ctx.id("macc");
      const plan = insertPartOnRun(m, {
        runId: seg.id,
        atMm,
        partDefinitionId: spec.typeId,
        ...(def ? { partType: def } : {}),
        idPrefix,
        ...(spec.flip ? { flip: true } : {}),
        ...(spec.mark ? { mark: spec.mark } : {}),
      });
      if ("refused" in plan) throw new ScriptRunError(`mechanical.placeAccessory: ${plan.refused}`);
      return {
        mode: "inline_part" as const,
        id: `${idPrefix}-part`,
        segmentId: seg.id,
        atMm,
        typeId: spec.typeId,
        commands: plan,
      };
    });

    if (resolved.mode === "accessory") {
      ctx.edit({
        type: "place_run_accessory",
        accessoryId: resolved.id,
        segmentId: resolved.segmentId,
        atMm: resolved.atMm,
        family: resolved.family,
        ...(spec.params && Object.keys(spec.params).length > 0 ? { params: { ...spec.params } } : {}),
      });
      return {
        id: resolved.id,
        segmentId: resolved.segmentId,
        atMm: resolved.atMm,
        mode: "accessory",
        family: resolved.family,
      };
    }

    for (const cmd of resolved.commands) ctx.editSteps(cmd);
    return {
      id: resolved.id,
      segmentId: resolved.segmentId,
      atMm: resolved.atMm,
      mode: "inline_part",
      typeId: resolved.typeId,
    };
  },

  /**
   * Connects air terminals (supply diffusers, return/exhaust grilles) into a duct trunk
   * segment (or `"nearest"`) via `connect_into`. Optionally sets each terminal's design
   * airflow (`cfm`) before connecting so flow propagates cleanly upstream to the trunk:
   * into the part type's `airflow` instance parameter when it has one, else into
   * `mechanical.airflow` (the Mechanical add-on's air terminal parameter, which a duct
   * connector with no flow of its own carries up the run).
   */
  connectDiffusers(ctx: ScriptContext, spec: ConnectDiffusersSpec): ConnectDiffusersResult {
    if (spec.from.length === 0) {
      throw new ScriptRunError("mechanical.connectDiffusers requires at least one terminal in `from`.");
    }
    const defaultPort = spec.port ?? "neck";
    const terminals = spec.from.map((entry) => {
      if (typeof entry === "string") return { elementId: entry, port: defaultPort };
      if ("connector" in entry) return { elementId: entry.id, port: defaultPort };
      if ("part" in entry) {
        return {
          elementId: entry.part.id,
          port: entry.port ?? defaultPort,
          ...(entry.cfm !== undefined ? { cfm: entry.cfm } : {}),
        };
      }
      return {
        elementId: entry.elementId,
        port: entry.port ?? defaultPort,
        ...(entry.cfm !== undefined ? { cfm: entry.cfm } : {}),
      };
    });

    // Apply optional per-terminal CFM overrides before connecting so duct flow propagates accurately.
    // A part whose type has an `airflow` instance parameter takes it there; every other air terminal
    // (the add-on's own terminal kind, a library grille drawn without one) keeps `mechanical.airflow`,
    // which a duct connector with no flow of its own carries up the run.
    for (const t of terminals) {
      if (t.cfm === undefined) continue;
      if (!Number.isFinite(t.cfm) || t.cfm < 0) {
        throw new ScriptRunError(`mechanical.connectDiffusers: ${t.elementId}'s cfm is ${t.cfm}; give a design airflow of 0 CFM or more.`);
      }
      const cfm = t.cfm;
      const target = onWorking(ctx, "mechanical.connectDiffusers:cfm", (m): { readonly via: "parameter"; readonly value: number } | { readonly via: "airflow_key" } | { readonly fixed: string } => {
        const part = m.elements[t.elementId] as PartInstance | undefined;
        if (part?.kind !== "part") return { via: "airflow_key" };
        const pt = m.elements[part.typeId];
        if (pt?.kind !== "part_type") return { via: "airflow_key" };
        const airflow = pt.definition.instanceParams.find((p) => p.name === "airflow");
        const port = pt.definition.connectors.find((c) => c.id === t.port);
        // A fixed neck still controls the run even if the family also exposes a field named airflow.
        const flow = port?.flow;
        const unit = parameterUnitForKind(airflow, "flow_air");
        if (airflow && unit && !airflow.formula && (flow === undefined || paramsOfDims(pt.definition, [flow]).has(airflow.name))) {
          const value = convert(cfm, "cfm", unit);
          if (flow !== undefined) {
            const actual = resolveDim(pt.definition, { ...part.values, airflow: value }, flow);
            if (!Number.isFinite(actual) || Math.abs(actual - cfm) > 1e-9 * Math.max(1, cfm)) {
              throw new ScriptRunError(`mechanical.connectDiffusers: ${part.mark || part.id}'s ${t.port} connector evaluates to ${actual} CFM for a request of ${cfm} CFM. Check the type formula or omit cfm.`);
            }
          }
          return { via: "parameter", value };
        }
        if (flow !== undefined || (unit && airflow?.formula)) return { fixed: `${part.mark || part.id} (${pt.definition.familyName}, ${pt.definition.typeName})` };
        return { via: "airflow_key" };
      });
      if ("fixed" in target) {
        throw new ScriptRunError(
          `mechanical.connectDiffusers: ${target.fixed} has its airflow fixed by its type at the ${t.port} connector, so a cfm here would be ignored. Bind the connector to an \`airflow\` instance parameter, or leave out cfm for this terminal.`,
        );
      }
      if (target.via === "parameter") {
        ctx.edit({ type: "set_parameters", id: t.elementId, scope: "instance", values: { airflow: target.value } });
      } else {
        ctx.edit({ type: "set_element_values", elementIds: [t.elementId], values: { "mechanical.airflow": t.cfm } });
      }
    }

    const idPrefix = spec.id ?? ctx.id("diff");
    ctx.edit({
      type: "connect_into",
      from: terminals.map((t) => ({ elementId: t.elementId, port: t.port })),
      into: spec.into,
      idPrefix,
    });

    return {
      idPrefix,
      connectedCount: terminals.length,
      terminals,
    };
  },

  /**
   * Evaluates ASHRAE Fundamentals Ch. 1 moist-air psychrometrics (`state`, `siteCondition`,
   * `mix`, `coil`, `erv`) via the Mechanical pack's psychrometrics calcs. Automatically reads
   * the model's site barometric pressure when neither `elevation` nor `barometricPressure` is given.
   */
  psychrometrics(ctx: ScriptContext, spec: PsychrometricsSpec): PsychrometricsResult {
    const tempC = (v: Measure | number, what: string): number => {
      if (typeof v === "number") {
        if (!Number.isFinite(v)) throw new ScriptRunError(`${what} must be a finite number.`);
        return v;
      }
      if (v.kind !== "temperature") throw new ScriptRunError(`${what} must be a temperature measure, got ${v.kind}.`);
      return measureIn(v, "degC");
    };
    const airflowCfm = (v: Measure | number, what: string): number => {
      if (typeof v === "number") {
        if (!Number.isFinite(v) || v <= 0) throw new ScriptRunError(`${what} must be a positive number.`);
        return v;
      }
      if (v.kind !== "flow_air") throw new ScriptRunError(`${what} must be a flow_air measure, got ${v.kind}.`);
      return measureIn(v, "cfm");
    };
    const humidityRatioKgPerKg = (v: Measure | number, what: string): number => {
      if (typeof v === "number") return v;
      if (v.kind !== "humidity_ratio") throw new ScriptRunError(`${what} must be a humidity_ratio measure, got ${v.kind}.`);
      return measureIn(v, "kg/kg");
    };
    const pressureInputs = (): Record<string, number> => {
      if (spec.barometricPressure !== undefined) {
        const pa =
          typeof spec.barometricPressure === "number"
            ? spec.barometricPressure
            : spec.barometricPressure.kind === "pressure"
              ? measureIn(spec.barometricPressure, "Pa")
              : (() => {
                  throw new ScriptRunError(`barometricPressure must be a pressure measure, got ${spec.barometricPressure.kind}.`);
                })();
        return { barometric_pressure_pa: pa };
      }
      if (spec.elevation !== undefined) {
        return { elevation_m: altitudeMeters(spec.elevation) };
      }
      const sitePa = onWorking(ctx, "mechanical.psychrometrics:site", (m) => siteBarometricPressurePa(siteOf(m)));
      return { barometric_pressure_pa: sitePa };
    };
    const encodeAir = (a: PsychrometricAirInput, label: string): Record<string, number> => ({
      dry_bulb_c: tempC(a.dryBulb, `${label} dryBulb`),
      ...(a.relativeHumidityPct !== undefined ? { relative_humidity: a.relativeHumidityPct } : {}),
      ...(a.wetBulb !== undefined ? { wet_bulb_c: tempC(a.wetBulb, `${label} wetBulb`) } : {}),
      ...(a.dewPoint !== undefined ? { dew_point_c: tempC(a.dewPoint, `${label} dewPoint`) } : {}),
      ...(a.humidityRatio !== undefined ? { humidity_ratio_kg_per_kg: humidityRatioKgPerKg(a.humidityRatio, `${label} humidityRatio`) } : {}),
      ...(a.enthalpy !== undefined || a.enthalpyBtuLb !== undefined ? { enthalpy_kj_per_kg: moistAirInputKJPerKg(a.enthalpy, a.enthalpyBtuLb, `${label} enthalpy`) } : {}),
    });

    const wrap = (res: ReturnType<ScriptContext["calc"]>): PsychrometricsResult => {
      if (!res.ok) {
        return { ok: false, op: spec.op, values: {}, detail: null, issues: [{ severity: "error", message: res.reason }], raw: res };
      }
      const values: Record<string, string | number | boolean | null> = {};
      for (const v of res.run.values) values[v.key] = v.value;
      return {
        ok: true,
        op: spec.op,
        values,
        detail: res.run.detail,
        issues: res.run.issues.map((i) => ({ severity: i.severity, message: i.message })),
        raw: res,
      };
    };

    const pIn = pressureInputs();
    if (spec.op === "state") {
      return wrap(ctx.calc({ calc: "mech.psychrometric_state", inputs: { ...encodeAir(spec, "state"), ...pIn } }));
    }
    if (spec.op === "siteCondition") {
      const target = spec.idOrBasis.trim().toLowerCase();
      const cond = onWorking(ctx, "mechanical.psychrometrics:siteCondition", (m) => {
        const list = siteOf(m).designConditions ?? [];
        return list.find((c) => c.id.toLowerCase() === target || (c.basis !== undefined && c.basis.toLowerCase() === target));
      });
      if (!cond) {
        throw new ScriptRunError(
          `Site design condition "${spec.idOrBasis}" wasn't found. Add it with building.setSiteLocation(ctx, { designConditions: [...] }).`,
        );
      }
      const humidity = designHumidity(cond);
      const moisture: Record<string, number> =
        humidity?.kind === "enthalpy"
          ? { enthalpy_kj_per_kg: humidity.kJPerKg }
          : humidity?.kind === "dew_point"
            ? { dew_point_c: humidity.tempC }
            : humidity?.kind === "wet_bulb"
              ? { wet_bulb_c: humidity.tempC }
              : humidity?.kind === "relative_humidity"
                ? { relative_humidity: humidity.fraction * 100 }
                : { relative_humidity: cond.season === "winter" ? 80 : 50 };
      return wrap(ctx.calc({ calc: "mech.psychrometric_state", inputs: { dry_bulb_c: cond.dryBulbC, ...moisture, ...pIn } }));
    }
    if (spec.op === "mix") {
      return wrap(
        ctx.calc({
          calc: "mech.psychrometric_mix",
          inputs: {
            streams: spec.streams.map((s, idx) => ({
              ...(s.label ? { label: s.label } : {}),
              ...encodeAir(s, s.label ?? `stream[${idx}]`),
              cfm: airflowCfm(s.airflow, `${s.label ?? `stream[${idx}]`} airflow`),
            })),
            ...pIn,
          },
        }),
      );
    }
    if (spec.op === "coil") {
      return wrap(
        ctx.calc({
          calc: "mech.psychrometric_coil",
          inputs: {
            entering: encodeAir(spec.entering, "entering"),
            leaving: encodeAir(spec.leaving, "leaving"),
            cfm: airflowCfm(spec.airflow, "coil airflow"),
            ...pIn,
          },
        }),
      );
    }
    return wrap(
      ctx.calc({
        calc: "mech.psychrometric_erv",
        inputs: {
          outdoor: encodeAir(spec.outdoor, "outdoor"),
          exhaust: encodeAir(spec.exhaust, "exhaust"),
          cfm: airflowCfm(spec.airflow, "erv airflow"),
          sensible_effectiveness: spec.sensibleEffectiveness,
          ...(spec.latentEffectiveness !== undefined ? { latent_effectiveness: spec.latentEffectiveness } : {}),
          ...pIn,
        },
      }),
    );
  },

  /**
   * Checks a unit's published capacity tables (`PartBuilder.coolingCapacityTables`)
   * against a design load at the conditions its coil will see, and passes or
   * fails it with the shortfall. A condition outside the published table is
   * `not_verified`, never a pass. Needs licensed review.
   */
  selectUnit(ctx: ScriptContext, spec: UnitSelectionSpec): UnitSelectionReport {
    const degF = (v: Measure, what: string): number => {
      if (typeof v !== "object" || v?.kind !== "temperature") throw new ScriptRunError(`${what} is a temperature measure: units.of("temperature", 95, "degF").`);
      return measureIn(v, "degF");
    };
    const amount = (v: Measure | number, kind: "flow_air" | "thermal_power", what: string): number => {
      const n = typeof v === "number" ? v : v.kind === kind ? measureIn(v, kind === "flow_air" ? "cfm" : "Btu/h") : Number.NaN;
      if (!Number.isFinite(n) || n < 0) throw new ScriptRunError(`${what} is a ${kind} measure or a number of ${kind === "flow_air" ? "cfm" : "Btu/h"}, zero or more.`);
      return n;
    };
    const site = (basis: string, season: string) =>
      onWorking(ctx, `mechanical.selectUnit:${basis}`, (m) => {
        const list = siteOf(m).designConditions ?? [];
        return list.find((c) => c.basis === basis) ?? list.find((c) => c.season === season && (season === "winter" || c.wetBulbC !== undefined));
      });
    let outdoor: { readonly db: number; readonly wb: number };
    if (spec.outdoor) outdoor = { db: degF(spec.outdoor.dryBulb, "outdoor.dryBulb"), wb: degF(spec.outdoor.wetBulb, "outdoor.wetBulb") };
    else {
      const c = site("cooling_dry_bulb", "summer");
      if (c?.wetBulbC === undefined) throw new ScriptRunError("Give outdoor, or put a cooling design condition with a wet bulb on the site (building.setSiteLocation).");
      outdoor = { db: convert(c.dryBulbC, "degC", "degF"), wb: convert(c.wetBulbC, "degC", "degF") };
    }
    const h = spec.heating;
    let heating: Record<string, number> | undefined;
    if (h) {
      const winterC = h.outdoorDryBulb ? undefined : site("heating_dry_bulb", "winter")?.dryBulbC;
      const outdoorF = h.outdoorDryBulb ? degF(h.outdoorDryBulb, "heating.outdoorDryBulb") : winterC === undefined ? undefined : convert(winterC, "degC", "degF");
      if (outdoorF === undefined) throw new ScriptRunError("Give heating.outdoorDryBulb, or put a heating design condition on the site (building.setSiteLocation).");
      heating = {
        outdoor_db_f: outdoorF,
        room_db_f: degF(h.roomDryBulb, "heating.roomDryBulb"),
        room_loss_btuh: amount(h.roomLoss, "thermal_power", "heating.roomLoss"),
        capacity_btuh: amount(h.capacity, "thermal_power", "heating.capacity"),
        ...(h.outdoorAir !== undefined ? { outdoor_air_cfm: amount(h.outdoorAir, "flow_air", "heating.outdoorAir") } : {}),
        ...(h.airflow !== undefined ? { airflow_cfm: amount(h.airflow, "flow_air", "heating.airflow") } : {}),
      };
    }
    const cooling = {
      outdoor_db_f: outdoor.db,
      outdoor_wb_f: outdoor.wb,
      room_db_f: degF(spec.room.dryBulb, "room.dryBulb"),
      room_rh_pct: spec.room.relativeHumidityPct,
      ...(spec.room.maxRelativeHumidityPct !== undefined ? { max_room_rh_pct: spec.room.maxRelativeHumidityPct } : {}),
      ...(spec.room.uaBtuhPerF !== undefined ? { room_ua_btuh_per_f: spec.room.uaBtuhPerF } : {}),
      outdoor_air_cfm: amount(spec.outdoorAir, "flow_air", "outdoorAir"),
      room_sensible_btuh: amount(spec.roomLoad.sensible, "thermal_power", "roomLoad.sensible"),
      room_latent_btuh: amount(spec.roomLoad.latent, "thermal_power", "roomLoad.latent"),
      ...(spec.plenumHeat !== undefined ? { plenum_btuh: amount(spec.plenumHeat, "thermal_power", "plenumHeat") } : {}),
      fan_w: spec.fan.watts,
      fan_position: spec.fan.position,
    } satisfies Partial<Record<SelectionBasisKey, number | string>>;
    const setpoint = spec.room.humiditySetpointPct;
    const res = ctx.calc({
      calc: "mech.unit_selection",
      inputs: { unit: spec.unit, ...cooling, ...(setpoint !== undefined ? { humidity_setpoint_pct: setpoint } : {}), ...(spec.fan.stageWatts ? { stage_fan_w: spec.fan.stageWatts } : {}), ...(spec.tablePressure ? { table_pressure: spec.tablePressure } : {}), ...(heating ? { heating } : {}) },
    });
    const detail = res.ok ? res.run.detail : null;
    if (!isSelectionDetail(detail)) {
      const summary = res.ok ? (res.run.issues[0]?.message ?? "The selection check returned nothing.") : res.reason;
      return { ok: false, verdict: "not_verified", summary, source: null, checks: [], states: [], stages: [], balance: null, dehumidification: null, heating: null, issues: [summary] };
    }
    if (spec.saveToUnit) {
      const found = onWorking(ctx, "mechanical.selectUnit:unit", (m) => {
        const own = m.elements[spec.unit];
        const part = own?.kind === "part" ? own : elementsOfKind(m.elements, "part").find((p) => p.mark === spec.unit);
        const type = part ? m.elements[part.typeId] : undefined;
        return part && type?.kind === "part_type" ? { id: part.id, params: new Set(type.definition.instanceParams.map((p) => p.name)) } : null;
      });
      if (!found) throw new ScriptRunError(`mechanical.selectUnit: saveToUnit needs a placed unit; "${spec.unit}" is not one.`);
      // Every value is written, an unused one cleared, so none is left from an earlier load.
      const values: Record<string, number | string | null> = Object.fromEntries(SELECTION_BASIS_PARAM_DEFS.map((d) => [d.name, null]));
      for (const [key, v] of Object.entries(cooling)) values[selectionBasisParam(key as SelectionBasisKey)] = typeof v === "number" ? Math.round(v * 1000) / 1000 : v;
      if (setpoint !== undefined && found.params.has(DEHUMIDIFICATION_SETPOINT_PARAM)) values[DEHUMIDIFICATION_SETPOINT_PARAM] = setpoint;
      if (!found.params.has(selectionBasisParam("room_db_f"))) throw new ScriptRunError(`mechanical.selectUnit: the type of "${spec.unit}" can't keep a design load. Save the type again with PartBuilder.coolingCapacityTables.`);
      ctx.edit({ type: "set_parameters", id: found.id, scope: "instance", values });
    }
    return { ok: true, ...detail };
  },

  /**
   * Checks each fan cooling unit against the project's energy code of record,
   * or a code you name, from its published data (`PartBuilder.hvacRatings`,
   * `coolingCapacityTables`, `energyCodeData`): required, not required or
   * unknown, the section, the input used and whether the product provides it.
   * There is no default edition: with no code recorded or named it doesn't
   * run. A missing input is unknown, never a pass. Needs
   * `mech.energy_code_check` in reads.calc and licensed review against the
   * locally adopted, amended code.
   */
  energyCodeCheck(ctx: ScriptContext, spec: EnergyCodeCheckSpec = {}): EnergyCodeReport {
    const given = Object.fromEntries(Object.entries(spec.given ?? {}).map(([unit, { declared, ...data }]) => [unit, { ...declared, ...energyCodeValues(data, `energyCodeCheck given["${unit}"]`) }]));
    const res = ctx.calc({
      calc: "mech.energy_code_check",
      inputs: {
        ...(spec.units ? { units: [...spec.units] } : {}),
        ...(spec.code !== undefined ? { code_basis: spec.code } : {}),
        ...(spec.climateZone !== undefined ? { climate_zone: spec.climateZone } : {}),
        ...(spec.occupancy ? { occupancy: spec.occupancy } : {}),
        ...(spec.storiesAboveGrade !== undefined ? { stories_above_grade: spec.storiesAboveGrade } : {}),
        ...(spec.ventilationHoursPerYear !== undefined ? { ventilation_hours_per_year: spec.ventilationHoursPerYear } : {}),
        ...(spec.project ? { project: { ...spec.project } } : {}),
        ...(spec.given ? { given } : {}),
      },
    });
    const issues = res.ok ? res.run.issues.map((i) => ({ severity: i.severity, message: i.message })) : [{ severity: "error", message: res.reason }];
    const detail = res.ok ? res.run.detail : null;
    if (!isEnergyCodeDetail(detail)) {
      return { ok: false, code: null, climateZone: null, climateZoneNote: "", occupancy: spec.occupancy ?? "all_other", occupancyAssumed: !spec.occupancy, units: [], openItems: [], overall: [], skipped: [], notChecked: [], tables: null, issues };
    }
    // Keep the script review list in step with the printed open-items table.
    const openItems = [...detail.units, { label: "ALL UNITS", checks: detail.overall }].flatMap((u) => u.checks.flatMap((c) =>
      c.requirement === "not_required" || (c.requirement === "required" && c.provided === "yes") ? [] : [{ unit: u.label, provision: c.id, requirement: c.requirement, provided: c.provided, section: c.section, reason: c.reason }]));
    return { ok: true, ...detail, openItems, issues };
  },

  /**
   * An energy code as data: its parameters, tables, exceptions and provisions
   * with any amendments applied, the ids of the codes this model can use, and
   * what a formula may read. Default: the project's energy code of record.
   */
  energyCode(ctx: ScriptContext, id?: string): EnergyCodeRecord {
    return ctx.read<EnergyCodeRecord>("mechanical.energy_code", id === undefined ? {} : { id });
  },

  /**
   * Saves an energy code in the project: a whole edition, or a place's or
   * firm's amendments to one (`base` and `changes`, each with its reason).
   * It is checked first, formulas and units included, and refused with every
   * problem in words. When its instrument, edition and jurisdiction match the
   * project's code of record, the check and the check rule use it. A model
   * manager's edit. Gives back the code's id.
   */
  saveEnergyCode(ctx: ScriptContext, code: ProvisionSetInput): string {
    const { problem } = ctx.read<EnergyCodeRecord>("mechanical.energy_code", { check: code });
    if (problem) throw new ScriptRunError(`mechanical.saveEnergyCode: ${problem}`);
    ctx.edit({ type: "save_catalog_entry", entry: { type: "energy_code", name: code.id, set: code } });
    return code.id;
  },

  /**
   * What a duct path takes off a sound per octave band, and with a manufacturer's
   * sound power and a room, the level left there with its NC and dBA. Needs
   * `mech.duct_acoustics` in reads.calc.
   */
  ductAcoustics(ctx: ScriptContext, spec: DuctAcousticsSpec): DuctAcousticsResult {
    return ductAcoustics(ctx, spec);
  },

  /**
   * How much sound passes from one room to another by return openings and the
   * ceiling plenum: a level difference per octave band, never an STC. Needs
   * `mech.room_crosstalk` in reads.calc.
   */
  roomCrosstalk(ctx: ScriptContext, spec: RoomCrosstalkSpec): RoomCrosstalkResult {
    return roomCrosstalk(ctx, spec);
  },

  /**
   * Computes multi-zone ASHRAE 62.1-2019 §6.2.5 / Normative Appendix A (or IMC) system
   * ventilation efficiency `Ev`, critical zone, and required outdoor air intake `Vot = Vou / Ev`,
   * surfacing serving-unit capacity checks and schedule conflicts.
   */
  ventilationMultiZone(ctx: ScriptContext, spec: VentilationMultiZoneSpec): VentilationMultiZoneResult {
    const flowCfm = (v: Measure | number, what: string): number => {
      if (typeof v === "number") return v;
      if (v.kind !== "flow_air") throw new ScriptRunError(`${what} must be a flow_air measure, got ${v.kind}.`);
      return measureIn(v, "cfm");
    };
    const inputs: Record<string, unknown> = {
      ...(spec.unitId ? { unit_id: spec.unitId } : {}),
      ...(spec.systemLabel ? { system_label: spec.systemLabel } : {}),
      ...(spec.standard ? { standard: spec.standard } : {}),
      ...(spec.method ? { method: spec.method } : {}),
      ...(spec.occupantDiversityD !== undefined ? { occupant_diversity_d: spec.occupantDiversityD } : {}),
      ...(spec.systemPrimaryAirflow !== undefined ? { system_primary_airflow_vps_cfm: flowCfm(spec.systemPrimaryAirflow, "systemPrimaryAirflow") } : {}),
      ...(spec.unitOutdoorAir !== undefined ? { unit_outdoor_air_cfm: spec.unitOutdoorAir === null ? null : flowCfm(spec.unitOutdoorAir, "unitOutdoorAir") } : {}),
      ...(spec.unitMinOutdoorAir !== undefined ? { unit_min_outdoor_air_cfm: spec.unitMinOutdoorAir === null ? null : flowCfm(spec.unitMinOutdoorAir, "unitMinOutdoorAir") } : {}),
      ...(spec.unitExhaust !== undefined ? { unit_exhaust_cfm: spec.unitExhaust === null ? null : flowCfm(spec.unitExhaust, "unitExhaust") } : {}),
      ...(spec.zones
        ? {
            zones: spec.zones.map((z) => ({
              zone_id: z.zoneId,
              name: z.name,
              voz_cfm: flowCfm(z.voz, `zone ${z.zoneId} voz`),
              primary_airflow_vpz_cfm: flowCfm(z.primaryAirflow, `zone ${z.zoneId} primaryAirflow`),
              ...(z.dischargeAirflow !== undefined ? { discharge_airflow_vdz_cfm: flowCfm(z.dischargeAirflow, `zone ${z.zoneId} dischargeAirflow`) } : {}),
              ...(z.ez !== undefined ? { ez: z.ez } : {}),
              ...(z.primaryAirFractionEp !== undefined ? { primary_air_fraction_ep: z.primaryAirFractionEp } : {}),
              ...(z.localRecirculationEr !== undefined ? { local_recirculation_er: z.localRecirculationEr } : {}),
              ...(z.rpPzCfm !== undefined ? { rp_pz_cfm: z.rpPzCfm } : {}),
              ...(z.raAzCfm !== undefined ? { ra_az_cfm: z.raAzCfm } : {}),
            })),
          }
        : {}),
    };
    const res = ctx.calc({ calc: "mech.ventilation_multi_zone", inputs });
    if (!res.ok) {
      return {
        ok: false,
        ev: null,
        xs: null,
        vouCfm: null,
        vpsCfm: null,
        votCfm: null,
        criticalZoneName: null,
        unitComparison: "unknown",
        conflicts: [],
        recirculation: null,
        issues: [{ severity: "error", message: res.reason }],
        detail: null,
        raw: res,
      };
    }
    const val = (k: string) => res.run.values.find((v) => v.key === k)?.value ?? null;
    const detailRec = asRecord(res.run.detail);
    const conflicts = Array.isArray(detailRec?.conflicts) ? detailRec.conflicts.filter((c): c is string => typeof c === "string") : [];
    const recirc = asRecord(detailRec?.recirculation);
    const recirculation: VentilationRecirculationCheck | null =
      recirc && (recirc.status === "not_applicable" || recirc.status === "within" || recirc.status === "over") && Array.isArray(recirc.groups)
        ? { status: recirc.status, groups: recirc.groups as VentilationRecirculationCheck["groups"] }
        : null;
    return {
      ok: true,
      ev: typeof val("ev") === "number" ? (val("ev") as number) : null,
      xs: typeof val("xs") === "number" ? (val("xs") as number) : null,
      vouCfm: typeof val("vou_cfm") === "number" ? (val("vou_cfm") as number) : null,
      vpsCfm: typeof val("vps_cfm") === "number" ? (val("vps_cfm") as number) : null,
      votCfm: typeof val("vot_cfm") === "number" ? (val("vot_cfm") as number) : null,
      criticalZoneName: typeof val("critical_zone") === "string" ? (val("critical_zone") as string) : null,
      unitComparison: typeof val("unit_comparison") === "string" ? (val("unit_comparison") as string) : "unknown",
      conflicts,
      recirculation,
      issues: res.run.issues.map((i) => ({ severity: i.severity, message: i.message })),
      detail: res.run.detail,
      raw: res,
    };
  },

  /** Compare signed hourly loads for one modeled room and an explicit ventilation stream. */
  outdoorAirDelivery(ctx: ScriptContext, spec: OutdoorAirDeliverySpec): OutdoorAirDeliveryReport {
    return ctx.read<OutdoorAirDeliveryReport>("mechanical.outdoor_air_delivery", spec);
  },

  /**
   * Computes design-day HVAC heating & cooling loads across all authored site design days
   * (RTU dry-bulb, DOAS peak enthalpy, winter 99.6%) from #304 3D space boundaries.
   * Pass `{ apply: true }` to persist calculated `load_point` records (`basis: "calc"`) onto each space.
   */
  designDayLoads(ctx: ScriptContext, spec: DesignDayLoadsSpec = {}): DesignDayLoadsResult {
    const inputs: Record<string, unknown> = {
      ...(spec.spaceIds ? { space_ids: [...spec.spaceIds] } : {}),
      ...(spec.unitId !== undefined ? { unit_id: spec.unitId } : {}),
      ...(spec.indoorCoolingF !== undefined ? { indoor_cooling_f: spec.indoorCoolingF } : {}),
      ...(spec.indoorHeatingF !== undefined ? { indoor_heating_f: spec.indoorHeatingF } : {}),
      ...(spec.indoorRhPct !== undefined ? { indoor_rh_pct: spec.indoorRhPct } : {}),
      ...(spec.supplyDeltaTF !== undefined ? { supply_delta_t_f: spec.supplyDeltaTF } : {}),
      ...(spec.heatingSupplyDeltaTF !== undefined ? { heating_supply_delta_t_f: spec.heatingSupplyDeltaTF } : {}),
      ...(spec.infiltrationAch !== undefined ? { infiltration_ach: spec.infiltrationAch } : {}),
      ...(spec.includeUnconditioned !== undefined ? { include_unconditioned: spec.includeUnconditioned } : {}),
    };
    const res = ctx.calc({ calc: "mech.thermal_design_day_loads", inputs });
    if (!res.ok) {
      return {
        ok: false,
        coolingTotalBtuh: 0,
        coolingTons: 0,
        coolingSensibleBtuh: 0,
        coolingLatentBtuh: 0,
        heatingTotalBtuh: 0,
        supplyCfm: 0,
        supplyDeltaTF: 0,
        heatingSupplyDeltaTF: 0,
        ft2PerTon: null,
        appliedLoadPoints: 0,
        spaces: [],
        units: [],
        incompleteUnits: [],
        issues: [{ severity: "error", message: res.reason }],
        detail: null,
        raw: res,
      };
    }
    const val = (k: string): number => {
      const v = res.run.values.find((row) => row.key === k)?.value;
      return typeof v === "number" ? v : 0;
    };
    const detailRec = asRecord(res.run.detail);
    const incompleteUnits = Array.isArray(detailRec?.incompleteUnits) ? (detailRec.incompleteUnits as IncompleteUnitLoad[]) : [];
    const units = Array.isArray(detailRec?.units) ? (detailRec.units as UnitPeakLoad[]) : [];
    const spaceRows = Array.isArray(detailRec?.spaces) ? (detailRec.spaces as Record<string, unknown>[]) : [];

    // A completed calculator run can still reject the requested load scope.
    const ok = spaceRows.length > 0 && !res.run.issues.some((i) => i.severity === "error");
    let appliedLoadPoints = 0;
    if (spec.apply && ok) {
      const targetFor = onCompleteWorking(ctx, "mechanical.designDayLoads:apply", (m) => thermalLoadTargets(m));
      const toCreate: Array<{
        readonly id: string;
        readonly anchor: { readonly kind: "space"; readonly id: string };
        readonly service: "heat_gain";
        readonly basis: "calc";
        readonly source: { readonly kind: "calc"; readonly ref: string };
        readonly mark: string;
        readonly note: string;
        readonly values: QuantityBag;
      }> = [];
      for (const row of spaceRows) {
        const spaceId = typeof row.spaceId === "string" ? row.spaceId : null;
        if (!spaceId) continue;
        const num = typeof row.number === "string" && row.number ? row.number : spaceId;
        const coolT = typeof row.coolingTotalBtuh === "number" ? row.coolingTotalBtuh : 0;
        const heatT = typeof row.heatingTotalBtuh === "number" ? row.heatingTotalBtuh : 0;
        const watts = (key: string): number => (typeof row[key] === "number" ? convert(row[key], "Btu/h", "W") : 0);
        // The room's own loads and the assumed supply air say how the airflow was sized, so a reader knows it is current.
        const values = thermalLoadBag({
          coolingSensibleW: watts("coolingSensibleBtuh"),
          coolingLatentW: watts("coolingLatentBtuh"),
          coolingTotalW: watts("coolingTotalBtuh"),
          heatingTotalW: watts("heatingTotalBtuh"),
          supplyAirflowM3PerS: typeof row.supplyCfm === "number" ? convert(row.supplyCfm, "cfm", "m3/s") : 0,
          airflowBasis: {
            roomCoolingSensibleW: watts("roomCoolingSensibleBtuh"),
            roomHeatingW: watts("roomHeatingBtuh"),
            coolingSupplyDeltaTC: spec.supplyDeltaTF === undefined ? DEFAULT_COOLING_SUPPLY_DELTA_T_C : (spec.supplyDeltaTF * 5) / 9,
            heatingSupplyDeltaTC: spec.heatingSupplyDeltaTF === undefined ? DEFAULT_HEATING_SUPPLY_DELTA_T_C : (spec.heatingSupplyDeltaTF * 5) / 9,
          },
        });
        const source = { kind: "calc" as const, ref: "thermal:ashrae_design_day_reference:script" };
        const note = `Design-day HVAC loads (${String(row.peakCoolingConditionId ?? "summer")}): ${Math.round(coolT)} Btu/h cool / ${Math.round(heatT)} Btu/h heat`.slice(0, 200);
        const target = targetFor(asElementId(spaceId));
        if ("reason" in target) throw new ScriptRunError(target.reason);
        if (target.existing) {
          ctx.edit({ type: "edit_load_point", loadId: target.id, basis: "calc", source, values, note } as never);
          appliedLoadPoints += 1;
        } else {
          toCreate.push({
            id: target.id,
            anchor: { kind: "space", id: spaceId },
            service: "heat_gain",
            basis: "calc",
            source,
            mark: `TH-${num}`.slice(0, MARK_MAX_LENGTH),
            note,
            values,
          });
        }
      }
      if (toCreate.length > 0) {
        ctx.edit({ type: "create_load", loads: toCreate } as never);
        appliedLoadPoints += toCreate.length;
      }
    }

    const ft2 = res.run.values.find((row) => row.key === "ft2_per_ton")?.value;
    return {
      ok,
      coolingTotalBtuh: val("cooling_total_btuh"),
      coolingTons: val("cooling_tons"),
      coolingSensibleBtuh: val("cooling_sensible_btuh"),
      coolingLatentBtuh: val("cooling_latent_btuh"),
      heatingTotalBtuh: val("heating_total_btuh"),
      supplyCfm: val("supply_cfm"),
      supplyDeltaTF: val("supply_delta_t_f"),
      heatingSupplyDeltaTF: val("heating_supply_delta_t_f"),
      ft2PerTon: typeof ft2 === "number" ? ft2 : null,
      appliedLoadPoints,
      spaces: spaceRows,
      units,
      incompleteUnits,
      issues: res.run.issues.map((i) => ({ severity: i.severity, message: i.message })),
      detail: res.run.detail,
      raw: res,
    };
  },

  /**
   * One load calculation report: each unit at its own peak hour, every room,
   * what makes up the load, whether the saved loads still agree, and every
   * input that was assumed. Changes nothing. `placeLoadReport` prints it.
   */
  loadCalculationReport(ctx: ScriptContext, spec: LoadCalculationReportSpec = {}): LoadCalculationReportResult {
    const inputs: Record<string, unknown> = {
      ...(spec.levelId !== undefined ? { level_id: spec.levelId } : {}),
      ...(spec.zoneId !== undefined ? { zone_id: spec.zoneId } : {}),
      ...(spec.spaceIds !== undefined ? { space_ids: [...spec.spaceIds] } : {}),
      ...(spec.indoorCoolingF !== undefined ? { indoor_cooling_f: spec.indoorCoolingF } : {}),
      ...(spec.indoorHeatingF !== undefined ? { indoor_heating_f: spec.indoorHeatingF } : {}),
      ...(spec.indoorRhPct !== undefined ? { indoor_rh_pct: spec.indoorRhPct } : {}),
      ...(spec.supplyDeltaTF !== undefined ? { supply_delta_t_f: spec.supplyDeltaTF } : {}),
      ...(spec.heatingSupplyDeltaTF !== undefined ? { heating_supply_delta_t_f: spec.heatingSupplyDeltaTF } : {}),
    };
    const res = ctx.calc({ calc: "mech.load_calculation_report", inputs });
    const detail = res.ok ? (res.run.detail as Omit<LoadCalculationReportResult, "ok" | "problem" | "raw"> | null) : null;
    if (!detail) {
      const problem = res.ok ? (res.run.issues[0]?.message ?? "The report could not be made.") : res.reason;
      return { ok: false, problem, scopeLabel: "", building: null, units: [], incompleteUnits: [], rooms: [], parts: [], savedLoads: null, toConfirm: [], pages: { rooms: 1, assumptions: 1 }, raw: res };
    }
    const { scopeLabel, building, units, incompleteUnits, rooms, parts, savedLoads, toConfirm, pages } = detail;
    return { ok: true, problem: null, scopeLabel, building, units, incompleteUnits, rooms, parts, savedLoads, toConfirm, pages, raw: res };
  },

  /** Places one part of the load calculation report on a sheet as a live table. It follows the model until the sheet is issued. */
  placeLoadReport(ctx: ScriptContext, sheetRef: string, options: PlaceLoadReportOptions): string {
    const sheetId = onWorking(ctx, "mechanical.placeLoadReport", (m) => resolveSheetElement(ctx, m, sheetRef).id);
    const page = options.page ?? 1;
    const itemId = options.id ?? ctx.id(`load-report-${options.section}-${page}`);
    const name = { summary: "SUMMARY", rooms: "ROOMS", assumptions: "CONFIRM BEFORE USE" }[options.section];
    const title = options.title ?? `LOAD CALCULATION REPORT: ${name}${page > 1 ? `, PAGE ${page}` : ""}`;
    ctx.edit({
      type: "add_field_block",
      itemId,
      sheetId,
      at: { x: measureIn(options.at.x, "mm"), y: measureIn(options.at.y, "mm") },
      ...(options.textSize !== undefined ? { textSize: measureIn(options.textSize, "mm") } : {}),
      block: {
        template: title,
        title,
        // Wide enough that a load stays on one line. The room list sets its own width from its columns.
        ...(options.section !== "rooms" ? { graphics: { maxWidthMm: 340, ...options.graphics } } : options.graphics !== undefined ? { graphics: options.graphics } : {}),
        table: {
          kind: "mech.load_report_table",
          scope: options.zoneId !== undefined ? { kind: "zone", zoneId: options.zoneId } : options.levelId !== undefined ? { kind: "level", levelId: options.levelId } : { kind: "model" },
          section: options.section,
          ...(options.page !== undefined ? { page: options.page } : {}),
        },
      },
    });
    return itemId;
  },

  /** Inspect what would be sent from this script's model slice, without running a solver. */
  thermalDesignDayBasis(ctx: ScriptContext): MechanicalDesignDayBasis {
    return ctx.read("mechanical.thermal_design_day_basis");
  },

  /**
   * Extract the EnergyPlus 26.1-synced Building Envelope & Fenestration Schedule
   * (ASHRAE 90.1-2019 Climate Zone prescriptive checks, cardinal orientation WWR,
   * U-factors, effective R-values, SHGC, EnergyPlus construction names) and
   * per-space HVAC Load Assumptions (LPD, EPD, occupancy, infiltration ACH, OA,
   * setpoints, the hours people, lights and equipment run and where they came
   * from, site design days, and compiled `epJSON` digest).
   */
  envelopeSchedule(ctx: ScriptContext, spec: BuildingEnvelopeScheduleSpec = {}): BuildingEnvelopeScheduleResult {
    const inputs: Record<string, unknown> = {
      ...(spec.sourcePrecision !== undefined ? { source_precision: spec.sourcePrecision } : {}),
      ...(spec.spaceIds !== undefined ? { space_ids: [...spec.spaceIds] } : {}),
      ...(spec.unitId !== undefined ? { unit_id: spec.unitId } : {}),
      ...(spec.indoorCoolingF !== undefined ? { indoor_cooling_f: spec.indoorCoolingF } : {}),
      ...(spec.indoorHeatingF !== undefined ? { indoor_heating_f: spec.indoorHeatingF } : {}),
      ...(spec.codeBasis !== undefined ? { code_basis: spec.codeBasis } : {}),
      ...(spec.occupancy !== undefined ? { occupancy: spec.occupancy } : {}),
      ...(spec.climateZone !== undefined ? { climate_zone: spec.climateZone } : {}),
      ...(spec.framedWallClass !== undefined ? { framed_wall_class: spec.framedWallClass } : {}),
      ...(spec.roofClass !== undefined ? { roof_class: spec.roofClass } : {}),
      ...(spec.daylightResponsiveControls !== undefined ? { daylight_responsive_controls: spec.daylightResponsiveControls } : {}),
    };
    const res = ctx.calc({ calc: "mech.building_envelope_summary", inputs });
    if (!res.ok) {
      return {
        ok: false,
        grossExtWallFt2: 0,
        glazingFt2: 0,
        overallWwrPct: 0,
        roofFt2: 0,
        groundSlabFt2: 0,
        totalUaBtuhPerF: 0,
        assemblies: [],
        byOrientation: [],
        surfaces: [],
        spaceAssumptions: [],
        simulationBasis: null,
        totals: null,
        issues: [{ severity: "error", message: res.reason }],
        raw: res,
      };
    }
    const val = (k: string): number => {
      const v = res.run.values.find((row) => row.key === k)?.value;
      return typeof v === "number" ? v : 0;
    };
    const detailRec = asRecord(res.run.detail);
    return {
      ok: true,
      grossExtWallFt2: val("gross_ext_wall_ft2"),
      glazingFt2: val("glazing_ft2"),
      overallWwrPct: val("overall_wwr_pct"),
      roofFt2: val("roof_ft2"),
      groundSlabFt2: val("ground_slab_ft2"),
      totalUaBtuhPerF: val("total_ua_btuh_per_f"),
      assemblies: Array.isArray(detailRec?.assemblies) ? (detailRec.assemblies as Record<string, unknown>[]) : [],
      byOrientation: Array.isArray(detailRec?.byOrientation) ? (detailRec.byOrientation as Record<string, unknown>[]) : [],
      surfaces: Array.isArray(detailRec?.surfaces) ? (detailRec.surfaces as Record<string, unknown>[]) : [],
      spaceAssumptions: Array.isArray(detailRec?.spaceAssumptions) ? (detailRec.spaceAssumptions as SpaceLoadAssumption[]) : [],
      simulationBasis: asRecord(detailRec?.simulationBasis),
      totals: asRecord(detailRec?.totals),
      issues: res.run.issues.map((i) => ({ severity: i.severity, message: i.message })),
      raw: res,
    };
  },

  /**
   * Enters the air pressure drop of placed parts on a duct system (inline
   * dampers, sound attenuators, filters, coils, and the diffuser, grille,
   * register or louver a path ends on) as `mechanical.pressure_drop` with
   * the airflow it is rated at, or as `mechanical.loss_coefficient`, through
   * `set_element_values`. The duct pressure report
   * (`mechanical.airBalance(ctx, { system })`, the air schematic's required
   * ESP) then counts it: the drop scaled by the square of the flow ratio, or
   * C x velocity pressure at the part's fan-side connector. A value on a
   * placed part wins over its type's (`PartBuilder.airPressureDrop`). The
   * value is the manufacturer's or the engineer's; nothing is looked up.
   */
  setPressureDrop(ctx: ScriptContext, spec: SetPressureDropSpec): SetPressureDropResult {
    const listed = Array.isArray(spec.parts) ? (spec.parts as readonly (string | PlacedPart)[]) : [spec.parts as string | PlacedPart];
    const ids = [...new Set(listed.map((p) => (typeof p === "string" ? p : p.id)))];
    if (ids.length === 0) throw new ScriptRunError("mechanical.setPressureDrop needs at least one placed part in `parts`.");
    const values: Record<string, number | null> = {};
    if (spec.drop !== undefined) {
      if (spec.drop === null) {
        values[PRESSURE_DROP_KEYS.drop] = null;
        if (spec.atCfm === undefined) values[PRESSURE_DROP_KEYS.ratedAirflow] = null;
      } else {
        const v = typeof spec.drop === "number" ? spec.drop : measureIn(spec.drop, "in_wc");
        if (!Number.isFinite(v) || v < 0 || v > MAX_PART_DROP_IN_WC) {
          throw new ScriptRunError(`mechanical.setPressureDrop: drop is a pressure from 0 to ${MAX_PART_DROP_IN_WC} in. w.g. (a number is read as inches of water; got ${typeof spec.drop === "number" ? spec.drop : `${Math.round(v * 1000) / 1000} in. w.g.`}).`);
        }
        values[PRESSURE_DROP_KEYS.drop] = Math.round(v * 10_000) / 10_000;
      }
    }
    if (spec.atCfm !== undefined) {
      if (spec.atCfm !== null && (!Number.isFinite(spec.atCfm) || spec.atCfm <= 0)) throw new ScriptRunError(`mechanical.setPressureDrop: atCfm is the airflow the drop is rated at, in CFM, above 0 (got ${spec.atCfm}). Leave it out when the drop is already at the part's design airflow.`);
      values[PRESSURE_DROP_KEYS.ratedAirflow] = spec.atCfm;
    }
    if (spec.lossCoefficient !== undefined) {
      if (spec.lossCoefficient !== null && (!Number.isFinite(spec.lossCoefficient) || spec.lossCoefficient < 0 || spec.lossCoefficient > MAX_PART_LOSS_COEFFICIENT)) {
        throw new ScriptRunError(`mechanical.setPressureDrop: lossCoefficient is a number from 0 to ${MAX_PART_LOSS_COEFFICIENT} (got ${spec.lossCoefficient}).`);
      }
      values[PRESSURE_DROP_KEYS.lossCoefficient] = spec.lossCoefficient;
    }
    if (Object.keys(values).length === 0) throw new ScriptRunError("mechanical.setPressureDrop needs `drop` (with `atCfm` when it is rated at another airflow) or `lossCoefficient`. Pass null to clear one.");
    if (typeof values[PRESSURE_DROP_KEYS.drop] === "number" && typeof values[PRESSURE_DROP_KEYS.lossCoefficient] === "number") {
      throw new ScriptRunError("mechanical.setPressureDrop: give `drop` or `lossCoefficient`, not both. The report uses the pressure drop and would ignore the coefficient.");
    }
    // A new basis replaces the previous one. Otherwise an earlier rated
    // airflow silently rescales a design drop, or a drop masks a new C.
    if (typeof values[PRESSURE_DROP_KEYS.drop] === "number") {
      if (spec.atCfm === undefined) values[PRESSURE_DROP_KEYS.ratedAirflow] = null;
      values[PRESSURE_DROP_KEYS.lossCoefficient] = null;
    } else if (typeof spec.lossCoefficient === "number") {
      if (spec.atCfm != null) throw new ScriptRunError("mechanical.setPressureDrop: atCfm applies to a pressure drop only. Leave it out for a loss coefficient.");
      values[PRESSURE_DROP_KEYS.drop] = null;
      values[PRESSURE_DROP_KEYS.ratedAirflow] = null;
    }
    onWorking(ctx, "mechanical.setPressureDrop", (m) => {
      for (const id of ids) {
        const el = m.elements[id];
        if (!el) throw new ScriptRunError(`mechanical.setPressureDrop: "${id}" was not found. Add "part" to reads.kinds, or place the part in this script first.`);
        if (el.kind !== "part") throw new ScriptRunError(`mechanical.setPressureDrop: "${id}" is a ${el.kind}, not a placed part. Routed duct and fittings are calculated; only parts take an entered pressure drop.`);
      }
    });
    editElementValues(ctx, ids, values);
    return { partIds: ids, updated: values };
  },

  /**
   * Configures per-space thermal internal-load overrides (lighting power density,
   * plug/equipment load density, infiltration ACH, and cooling/heating setpoints)
   * using typed `bim-units` measures via `set_element_values` (`mechanical.*`).
   * Pass `null` for any field to clear the override and fall back to the space
   * use's ASHRAE 90.1-2019 LPD / plug-load density.
   */
  setSpaceThermalLoads(ctx: ScriptContext, spec: SpaceThermalLoadsSpec): SpaceThermalLoadsResult {
    const ids = [...new Set([...(spec.spaceId ? [spec.spaceId] : []), ...(spec.spaceIds ?? [])])];
    if (ids.length === 0) {
      throw new ScriptRunError("mechanical.setSpaceThermalLoads requires spaceId or spaceIds.");
    }
    const round3 = (v: number): number => Math.round(v * 1000) / 1000;
    const values: Record<string, number | null> = {};

    if (spec.lightingPowerDensity !== undefined) {
      if (spec.lightingPowerDensity === null) {
        values["mechanical.lighting_w_per_m2"] = null;
      } else {
        const v = measureIn(spec.lightingPowerDensity, "W/m2");
        if (!Number.isFinite(v) || v < 0) throw new ScriptRunError("lightingPowerDensity must be a non-negative power_per_area measure.");
        values["mechanical.lighting_w_per_m2"] = round3(v);
      }
    }
    if (spec.plugLoadDensity !== undefined) {
      if (spec.plugLoadDensity === null) {
        values["mechanical.plug_load_w_per_m2"] = null;
      } else {
        const v = measureIn(spec.plugLoadDensity, "W/m2");
        if (!Number.isFinite(v) || v < 0) throw new ScriptRunError("plugLoadDensity must be a non-negative power_per_area measure.");
        values["mechanical.plug_load_w_per_m2"] = round3(v);
      }
    }
    if (spec.infiltration !== undefined) {
      if (spec.infiltration === null) {
        values["mechanical.infiltration_ach"] = null;
      } else {
        const v = typeof spec.infiltration === "number" ? spec.infiltration : measureIn(spec.infiltration, "ACH");
        if (!Number.isFinite(v) || v < 0) throw new ScriptRunError("infiltration must be a non-negative ACH number or air_change_rate measure.");
        values["mechanical.infiltration_ach"] = round3(v);
      }
    }
    if (spec.coolingSetpoint !== undefined) {
      if (spec.coolingSetpoint === null) {
        values["mechanical.cooling_setpoint_c"] = null;
      } else {
        const v = measureIn(spec.coolingSetpoint, "degC");
        if (!Number.isFinite(v)) throw new ScriptRunError("coolingSetpoint must be a temperature measure.");
        values["mechanical.cooling_setpoint_c"] = round3(v);
      }
    }
    if (spec.heatingSetpoint !== undefined) {
      if (spec.heatingSetpoint === null) {
        values["mechanical.heating_setpoint_c"] = null;
      } else {
        const v = measureIn(spec.heatingSetpoint, "degC");
        if (!Number.isFinite(v)) throw new ScriptRunError("heatingSetpoint must be a temperature measure.");
        values["mechanical.heating_setpoint_c"] = round3(v);
      }
    }

    if (Object.keys(values).length === 0) {
      throw new ScriptRunError(
        "mechanical.setSpaceThermalLoads requires at least one thermal parameter (lightingPowerDensity, plugLoadDensity, infiltration, coolingSetpoint, or heatingSetpoint).",
      );
    }

    editElementValues(ctx, ids, values);

    return { spaceIds: ids, updated: values };
  },

  /**
   * Queues a logical or control mechanical `create_service_link` (`adapter: "mechanical"`)
   * connecting upstream source equipment (DOAS, Chiller, Boiler, BMS Controller) to
   * downstream equipment (AHU coils, VAV reheat, terminal units) in one line.
   */
  linkSystems(ctx: ScriptContext, spec: LinkMechanicalSystemsSpec): LinkMechanicalSystemsResult {
    const rawSourceId = typeof spec.sourceId === "string" ? spec.sourceId : spec.sourceId.id;
    const sourceId = rawSourceId.trim();
    if (!sourceId) {
      throw new ScriptRunError("mechanical.linkSystems requires a non-empty `sourceId`.");
    }
    if (!isReadonlyArray(spec.members) || spec.members.length === 0) {
      throw new ScriptRunError("mechanical.linkSystems requires at least one downstream member in `members`.");
    }

    const listed = spec.members.map((entry, idx): { readonly elementId: string; readonly connector?: string } => {
      if (typeof entry === "string") {
        const id = entry.trim();
        if (!id) throw new ScriptRunError(`mechanical.linkSystems: members[${idx}] must be a non-empty element id.`);
        return { elementId: id };
      }
      if (isPlacedMember(entry)) {
        return { elementId: entry.id };
      }
      if ("part" in entry) {
        const connector = entry.connector?.trim();
        return {
          elementId: entry.part.id,
          ...(connector ? { connector } : {}),
        };
      }
      const elementId = entry.elementId.trim();
      if (!elementId) throw new ScriptRunError(`mechanical.linkSystems: members[${idx}].elementId must be non-empty.`);
      const connector = entry.connector?.trim();
      return {
        elementId,
        ...(connector ? { connector } : {}),
      };
    });

    // From an air source, each member takes its air through one of its air duct connectors: say which member can't, and pick the one it can when that's unambiguous.
    // A control signal from one (a unit's own controller) carries no air, so any device can be on it.
    const signal = isControlDesign(spec.design) && isAirSource(ctx, sourceId);
    const members = signal ? listed : airLinkMembers(ctx, sourceId, listed);
    const adapter = signal ? "controls" : "mechanical";

    const sourcePort = spec.sourcePort?.trim() || undefined;
    const role = spec.role?.trim() || undefined;
    const description = spec.description?.trim().slice(0, 120) || undefined;
    const linkId = spec.id?.trim() || ctx.id("mlink");

    let design: Record<string, Record<string, unknown>> | undefined;
    if (spec.design) {
      const raw = spec.design as Record<string, unknown>;
      const mechSub = asRecord(raw.mechanical);
      if (mechSub !== null) {
        const out: Record<string, Record<string, unknown>> = {};
        for (const [k, v] of Object.entries(raw)) {
          const rec = asRecord(v);
          if (rec !== null) out[k] = { ...rec };
        }
        if (Object.keys(out).length > 0) design = out;
      } else if (Object.keys(raw).length > 0) {
        design = { mechanical: { ...raw } };
      }
    }

    ctx.edit({
      type: "create_service_link",
      linkId,
      adapter,
      sourceId,
      ...(sourcePort ? { sourcePort } : {}),
      members,
      ...(role ? { role } : {}),
      ...(description ? { description } : {}),
      ...(design ? { design } : {}),
    });

    return {
      linkId,
      adapter,
      sourceId,
      ...(sourcePort ? { sourcePort } : {}),
      ...(role ? { role } : {}),
      members,
    };
  },

  /**
   * Creates a live composable mechanical schematic view (`"hydronic_schematic"` or
   * `"hvac_system_schematic"`) via `create_view` with optional `showInternalSections`,
   * `showControls`, and `systemScope` diagram hints.
   */
  createSchematicView(ctx: ScriptContext, spec: CreateMechanicalSchematicViewSpec): CreateMechanicalSchematicViewResult {
    if (spec.kind !== "hydronic_schematic" && spec.kind !== "hvac_system_schematic") {
      throw new ScriptRunError(
        `mechanical.createSchematicView: kind must be "hydronic_schematic" or "hvac_system_schematic" (got "${String(spec.kind)}").`,
      );
    }
    const defaultName = spec.kind === "hydronic_schematic" ? "Hydronic Schematic" : "HVAC System Schematic";
    const name = spec.name?.trim() || defaultName;
    const viewId = spec.id?.trim() || ctx.id("mview");
    const systemScope = spec.systemScope?.trim();
    if (systemScope !== undefined && systemScope.length > 40) {
      throw new ScriptRunError(`mechanical.createSchematicView: systemScope must be at most 40 characters (got ${systemScope.length}).`);
    }

    const hints: DiagramHints = {
      ...(spec.hints ?? {}),
      ...(spec.showInternalSections !== undefined ? { showInternalSections: spec.showInternalSections } : {}),
      ...(spec.showControls !== undefined ? { showControls: spec.showControls } : {}),
      ...(systemScope ? { systemScope } : {}),
    };

    ctx.edit({
      type: "create_view",
      viewId,
      name,
      viewType: "detail",
      props: {
        discipline: "mechanical",
        diagram: {
          kind: spec.kind,
          ...(Object.keys(hints).length > 0 ? { hints } : {}),
        },
      },
    });

    return {
      viewId,
      name,
      kind: spec.kind,
    };
  },
};
