import { requiredFixturesOf, type RequiredFixturesSpec, type RequiredFixturesResult } from "@permitzip/bim-calc";
export type { FixtureTableRow, RequiredFixtureGroup, RequiredFixturesResult, RequiredFixturesSpec } from "@permitzip/bim-calc";
import {
  add3,
  asElementId,
  builtinPartType,
  chooseFitting,
  elbowTakeoffMm,
  elementsOfKind,
  executeCommand,
  fittingFamilies,
  insertPartOnRun,
  len3,
  lengthText,
  levelElevationOf,
  nominalInOf,
  partClearances,
  partConnector,
  partFootprint,
  resolveFitting,
  runNeighbours,
  scale3,
  segmentAxis,
  serviceOf,
  sub3,
  unitSystemOf,
  type Command,
  type GhostPlacement,
  type MepSystem,
  type ModelState,
  type PackCommand,
  type PartInstance,
  type PartTypeDefinition,
  type PipeDesign,
  type PipeDemandCurve,
  type PipeMaterial,
  type PipeSizingMode,
  type RunDomain,
  type RunInsulation,
  type RunSegment,
  type RunSize,
  type SystemKind,
  type UnitSystem,
} from "@permitzip/bim-kernel";
import { compareDrainFall } from "@permitzip/bim-calc";
import { convert, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import type { PlacedPart, PlanPoint } from "./kit-building";
import { routes, type MovedRiser, type RouteHandle, type RoutePoint } from "./kit-routes";
import { levelOf } from "./levels";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { onCompleteWorking, onWorking, sliceOf } from "./working";
import { serviceDemand, type ServiceDemandReport, type ServiceDemandSpec } from "./kit-service-demand";

/**
 * `plumbing`: commercial & residential plumbing and fuel-gas scripting helpers.
 *
 * Keeps `@permitzip/bim-script` strictly free of direct pack imports by issuing
 * ordinary kernel/pack commands (`set_system_design`, `set_pipe_sizes`,
 * `place_run_accessory`, `save_catalog_entry`, `set_pipe_insulation`,
 * `name_stacks`, `edit_stack`, `delete_stacks`, `set_stack_checks`, `route_run`)
 * and invoking registered plumbing calculations/reads/proposers via `ctx.calc`,
 * `ctx.read`, and `ctx.propose`.
 */

const MM_PER_IN = 25.4;
const MM_PER_FT = 304.8;
const IN_WC_PER_PSI = convert(1, "psi", "in_wc");

// ------------------------------------------------------------------ shared unit helpers

function lengthMm(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return Math.round(value * 1000) / 1000;
  }
  if (value.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value.kind}.`);
  return Math.round(measureIn(value, "mm") * 1000) / 1000;
}

function lengthIn(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value.kind}.`);
  return Math.round(measureIn(value, "in") * 10000) / 10000;
}

function lengthFt(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value.kind}.`);
  return Math.round(measureIn(value, "ft") * 10000) / 10000;
}

function pressureInWc(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value.kind !== "pressure") throw new ScriptRunError(`${what} must be a pressure measure, got ${value.kind}.`);
  return Math.round(measureIn(value, "in_wc") * 10000) / 10000;
}

function pressurePsi(value: Measure | number, what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value.kind !== "pressure") throw new ScriptRunError(`${what} must be a pressure measure, got ${value.kind}.`);
  return Math.round(measureIn(value, "psi") * 10000) / 10000;
}

function resolvePipeSystem(model: ModelState, ref: string): MepSystem {
  const exact = model.elements[ref];
  if (exact?.kind === "mep_system" && exact.domain === "pipe") return exact;
  const low = ref.trim().toLowerCase();
  const byName = elementsOfKind(model.elements, "mep_system").find(
    (s) => s.domain === "pipe" && (s.id.toLowerCase() === low || s.name.trim().toLowerCase() === low),
  );
  if (byName) return byName;
  throw new ScriptRunError(`No pipe system "${ref}" found in the working model. Route a run on that system first or pass its system id.`);
}

function resolvePart(model: ModelState, ref: string | PlacedPart): PartInstance {
  const id = typeof ref === "string" ? ref : ref.id;
  const exact = model.elements[id];
  if (exact?.kind === "part") return exact;
  const low = id.trim().toLowerCase();
  const byMark = elementsOfKind(model.elements, "part").find((p) => p.mark.trim().toLowerCase() === low);
  if (byMark) return byMark;
  throw new ScriptRunError(`No placed part "${id}" found in the working model.`);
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

/**
 * The code edition a kit call names, for the calc it runs. A calc's refusal
 * asks for `plumbing_edition` / `fuel_gas_edition` (the calc tools' field
 * names); the kit's options spell them `plumbingEdition` / `fuelGasEdition`.
 * Both are read, so the parameter a message asks for is one that works.
 */
function codeEditions(o: { readonly plumbingEdition?: string; readonly plumbing_edition?: string; readonly fuelGasEdition?: string; readonly fuel_gas_edition?: string; readonly state?: string }): {
  readonly plumbingEdition?: string;
  readonly fuelGasEdition?: string;
  readonly state?: string;
} {
  const plumbingEdition = o.plumbingEdition ?? o.plumbing_edition;
  const fuelGasEdition = o.fuelGasEdition ?? o.fuel_gas_edition;
  return { ...(plumbingEdition ? { plumbingEdition } : {}), ...(fuelGasEdition ? { fuelGasEdition } : {}), ...(o.state ? { state: o.state } : {}) };
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

// ------------------------------------------------------------------ types

/** Water supply flow test curve data (aligned with WS-1 `design.pipe.flowTest`). */
export interface WaterFlowTestSpec {
  readonly staticPsi: number;
  readonly residualPsi: number;
  readonly testGpm: number;
  readonly elevationFt?: number;
  readonly safetyMarginPsi?: number;
  readonly testedAt?: string;
  readonly location?: string;
}

/** Domestic hot water recirculation loop design criteria (aligned with WS-1 `design.pipe.dhwr`). */
export interface DhwrDesignSpec {
  readonly deltaTF?: number;
  readonly heatLossBtuPerHrFt?: number;
  readonly maxVelocityFps?: number;
  readonly minVelocityFps?: number;
  readonly supplyTempF?: number;
  readonly returnTempF?: number;
  readonly pumpGpm?: number;
  readonly pumpHeadFt?: number;
  readonly bufferTankGal?: number;
  readonly aquastatLowF?: number;
  readonly aquastatHighF?: number;
}

export interface PipeWrapInsulationSpec {
  readonly thickness: Measure | number;
  readonly material?: string;
  readonly rValue?: number;
}

type SetSystemDesignCmd = Extract<Command, { type: "set_system_design" }>;

/**
 * Typed system design inputs for fuel gas, domestic water, DHWR, storm, and drainage
 * pipe systems (`plumbing.setSystemDesign`).
 */
export interface PlumbingSystemDesignSpec {
  /** Optional new name for the system. */
  readonly name?: string;
  /** System sizing mode (`"check"` audit-only or `"auto"`), or `null` to inherit the project setting. */
  readonly sizingMode?: PipeSizingMode | null;
  /** Hunter demand curve override (`"ashrae_a"`..`"ashrae_d"`, `"ipc_e_tank"`, `"ipc_e_valve"`, `"firm"`), or `null` to inherit. */
  readonly demandCurve?: PipeDemandCurve | null;
  // ---- Fuel gas ----
  /** Gas fuel type (`"natural_gas"` / `"natural"` or `"propane"`). */
  readonly fuel?: "natural" | "natural_gas" | "propane";
  /** Gas inlet pressure (`units.of("pressure", 2, "psi")` / `units.of("pressure", 7, "in_wc")` or plain in. w.c.). */
  readonly inletPressure?: Measure | number;
  /** Gas inlet pressure in inches of water column (in. w.c.). */
  readonly inletPressureInWc?: number;
  /** Gas inlet pressure in psi (converted to in. w.c.: `psi * 27.68`). */
  readonly inletPressurePsi?: number;
  /** Allowable gas pressure drop (`Measure` or plain in. w.c.). */
  readonly allowableDrop?: Measure | number;
  /** Allowable gas pressure drop in inches of water column (in. w.c.). */
  readonly allowableDropInWc?: number;
  /** Allowable gas pressure drop in psi (converted to in. w.c.). */
  readonly allowableDropPsi?: number;
  /** IFGC 402.4 sizing method (`"longest_length"` / `"longest_run"`, `"branch_length"`, or `"actual_length"`). */
  readonly gasSizing?: "longest_length" | "longest_run" | "branch_length" | "actual_length";
  readonly gasEquation?: "spitzglass" | "mueller";
  readonly specificGravity?: number;
  readonly heatingValueBtuPerCf?: number;
  // ---- Domestic water ----
  /** Supply / static pressure at the service entry (psi, or pressure `Measure`). */
  readonly staticPressure?: Measure | number;
  /** Supply / static pressure at the service entry, psi. */
  readonly staticPressurePsi?: number;
  /** Alias for `staticPressurePsi` (direct kernel field name). */
  readonly supplyPressurePsi?: number;
  /** Fixed entry losses before modeled piping (meter, backflow, strainer), psi or pressure `Measure`. */
  readonly fixedLosses?: Measure | number;
  readonly fixedLossesPsi?: number;
  /** Minimum operating pressure required at the critical fixture, psi or pressure `Measure`. */
  readonly minFixturePressure?: Measure | number;
  readonly minFixturePressurePsi?: number;
  readonly maxVelocityFps?: number;
  readonly waterTempF?: number;
  readonly hazenC?: number;
  readonly frictionMethod?: "hazen_williams" | "darcy";
  readonly fittingMethod?: "k" | "equivalent_length";
  readonly demandMethod?: "table" | "hunter_formula" | "flow_is_gpm";
  readonly demandTable?: readonly { readonly fu: number; readonly gpm: number }[];
  /** Per-fixture-family overrides for WSFU, DFU, and gas input (MBH). */
  readonly fixtureTable?: readonly { readonly fixture: string; readonly wsfu?: number; readonly dfu?: number; readonly mbh?: number }[];
  /** Municipal hydrant flow test data (WS-1 `design.pipe.flowTest`). */
  readonly flowTest?: WaterFlowTestSpec;
  // ---- DHWR ----
  /** Domestic hot water recirculation loop settings (WS-1 `design.pipe.dhwr`). */
  readonly dhwr?: DhwrDesignSpec;
  // ---- Storm ----
  /** Design rainfall intensity in inches per hour (e.g. `4` in/hr). */
  readonly rainfallInPerHr?: number;
  // ---- Drainage ----
  readonly slopes?: readonly { readonly maxNominalIn: number; readonly inPerFt: number }[];
  readonly fillRatio?: number;
  readonly manningN?: number;
  readonly capacityTable?: readonly { readonly nominalIn: number; readonly inPerFt?: number; readonly maxDfu: number }[];
  readonly directionRules?: PipeDesign["directionRules"];
  // ---- Default wrap insulation & fittings ----
  /** Default pipe wrap insulation for new runs on this system (`null` clears). */
  readonly insulation?: PipeWrapInsulationSpec | null;
  readonly fittingDefaults?: SetSystemDesignCmd["fittingDefaults"];
}

export interface PlumbingSizeSystemSpec {
  /** Pipe system id or name. */
  readonly system: string;
  /** Apply proposed sizes via `set_pipe_sizes` (default `false` — preview/propose only). */
  readonly apply?: boolean;
  /** When `apply: true`, also shrink pipes drawn larger than required (default `true`; pass `false` for upsize-only). */
  readonly allowSmaller?: boolean;
  /** Rethrow on unresizable short-stub refusals instead of skipping them cleanly (default `false`). */
  readonly strict?: boolean;
  /** Fuel gas sizing method override (`"longest_length"` or `"branch_length"`). */
  readonly method?: "longest_length" | "branch_length";
  /** Optional segment id inside the system to disambiguate disconnected subnets. */
  readonly elementId?: string;
  /** Plumbing code edition (IPC family, e.g. `"2021"`). `plumbing_edition`, the name a calc's refusal gives, works too. */
  readonly plumbingEdition?: string;
  readonly plumbing_edition?: string;
  /** Fuel gas code edition (IFGC family, e.g. `"2021"`). `fuel_gas_edition` works too. */
  readonly fuelGasEdition?: string;
  readonly fuel_gas_edition?: string;
  /** Two-letter state code for state-amended editions (e.g. `"VA"`). */
  readonly state?: string;
  /** Optional deterministic id prefix for any reducers created by `set_pipe_sizes`. */
  readonly idPrefix?: string;
}

export interface PlumbingPipeSizeChange {
  readonly segmentId: string;
  readonly label: string;
  readonly currentIn: number | null;
  readonly currentLabel: string | null;
  readonly proposedIn: number;
  readonly proposedLabel: string;
  readonly change: "up" | "down" | "same";
  readonly applied: boolean;
  readonly zoneId?: string;
  readonly governs?: string;
  /** What the pipe is sized as: "stack", "branch_vent", "vent_stack" (906.1: stack vents, vent stacks and headers)… */
  readonly role?: string;
  /** What it carries, in words: "24 DFU vented, 69.8 ft developed length, serving the 4\" stack (vent header joining stack 1, stack 2)". */
  readonly carries?: string;
  /** Vent: "stack_vent", "vent_stack", "vent_header" (904.5), or a 906.2 "individual_vent", "branch_vent" or "relief_vent". */
  readonly ventKind?: "stack_vent" | "vent_stack" | "vent_header" | "individual_vent" | "branch_vent" | "relief_vent";
  /** Vent: the DFU it is sized on (a stack vent or header: the stacks' DFU at their base, as `plumbing.manageStack` lists them). */
  readonly dfu?: number;
  /** Vent: the developed length it is sized on, ft (906.1 note a; 904.5 from the base of the most distant stack). */
  readonly developedLengthFt?: number;
  /** Vent: the drainage stacks a stack vent, vent stack or header serves ("stack 1", or "the stack at <pipe id>"). */
  readonly stacks?: readonly string[];
}

export interface PlumbingSizeSystemResult {
  readonly ok: boolean;
  readonly systemId: string;
  readonly systemName: string;
  readonly systemKind: SystemKind;
  readonly calcId: "plumbing.gas_system" | "plumbing.size_system";
  readonly applied: boolean;
  readonly appliedCount: number;
  /** Only the pipes whose size differs (or was applied). */
  readonly changes: readonly PlumbingPipeSizeChange[];
  /** Every evaluated pipe segment proposal. */
  readonly proposals: readonly PlumbingPipeSizeChange[];
  /** Segments that could not be resized (e.g. short stubs between fittings) when `apply: true` and `strict` is not set. */
  readonly skipped: readonly { readonly segmentId: string; readonly reason: string }[];
  readonly findings: readonly { readonly code?: string; readonly severity: string; readonly message: string; readonly elementId?: string }[];
  readonly issues: readonly { readonly severity: string; readonly message: string; readonly elementIds: readonly string[] }[];
  readonly summary: string;
  readonly totalMbh?: number;
  readonly totalLoad?: number;
  readonly designGpm?: number | null;
  readonly allowablePsiPer100Ft?: number | null;
  readonly zones?: readonly unknown[];
  readonly reason?: string;
  readonly raw: unknown;
}

export interface PlumbingCodeRulesSpec {
  /** Jurisdiction or code basis label (e.g. `"IPC 2021"`, `"UPC 2021"`, `"Virginia VPC 2021"`). */
  readonly codeBasis?: string;
  /** Reset all custom code rule overrides back to IPC 2021 / ASPE defaults before applying any fields below. */
  readonly reset?: boolean;
  readonly cleanouts?: {
    readonly maxSpacingFt?: number;
    readonly maxSpacingSmallDrainFt?: number;
    readonly spacingBySize?: readonly { readonly maxNominalIn: number; readonly spacingFt: number }[];
    readonly maxDirectionChangeDeg?: number;
    /** One cleanout at a change of direction serves the changes in this developed length after it (ft; IPC 708.1.4: 40). */
    readonly directionChangeRunFt?: number;
    /** Cleanout at the base of each stack. Default by `codeBasis`: on for IPC 2015 and earlier (708.3.4), off for IPC 2018+ and the VPC 2021. */
    readonly requireAtStackBase?: boolean;
    /** Cleanout at the upper terminal of each horizontal drain. Default by `codeBasis`: on for the UPC (707.4), off for the IPC. */
    readonly requireAtUpperEnd?: boolean;
    /** Cleanout near the building drain/sewer junction (IPC 708.1.3). A water closet never serves it. */
    readonly requireAtBuildingExit?: boolean;
    /** Count cleanout equivalents (IPC 708.1.6): a water closet, and a removable P-trap for drain piping up to one size larger (708.1.5 Exception 1). Default true. */
    readonly creditEquivalents?: boolean;
    readonly existingClearanceFt?: number;
  };
  readonly venting?: {
    readonly wetVentMaxDfuBySizeIn?: Readonly<Record<string, number>>;
    readonly circuitVentMaxFixtures?: number;
    readonly circuitVentMinSizeIn?: number;
    readonly circuitVentRequireReliefVent?: boolean;
    readonly islandVentProhibitWaterCloset?: boolean;
    readonly islandVentRequireReturnVent?: boolean;
    readonly islandVentRequireCleanout?: boolean;
    /** Optional firm or jurisdiction limit on the stories a waste stack vent's unvented fixtures may span. Not an IPC requirement; no limit when unset. */
    readonly stackVentMaxStories?: number;
    readonly stackVentMaxDfu?: number;
    /** IPC Table 909.1: the most developed length (ft) from trap weir to vent, by trap size in inches. Replaces the table whole. */
    readonly trapToVentMaxFtByTrapIn?: Readonly<Record<string, number>>;
    /** IPC 909.2: the most fall between trap and vent, in fixture drain diameters. */
    readonly trapArmMaxFallDiameters?: number;
    /** IPC 706.3 exception: least horizontal developed length (in.) from each back-to-back water closet to a double sanitary tee (0: no exception). */
    readonly backToBackWcMinIn?: number;
    /** IPC 1002.1: the most vertical drop (in.) read as a fixture's tailpiece ahead of its trap. */
    readonly fixtureOutletToTrapMaxIn?: number;
    /** IPC 912.2.1: the most wet-vented fixture drains upstream of the dry-vented fixture drain connection. */
    readonly wetVentMaxUpstreamFixtures?: number;
    /** IPC 905.4 / 905.5: rise above the flood level rim (in.) before a dry vent turns level or joins other vent piping. */
    readonly dryVentMinRiseAboveFloodRimIn?: number;
    /** IPC 918.4: least height (in.) of an individual or branch air admittance valve above the drain it vents. */
    readonly aavMinAboveDrainIn?: number;
    /** IPC 918.4: least height (in.) of a stack air admittance valve above the highest flood level rim. */
    readonly aavStackMinAboveFloodRimIn?: number;
    /** IPC 918.3.1: an air admittance valve vents fixtures on its own floor, on a horizontal branch. */
    readonly aavRequireSameFloor?: boolean;
    /** IPC 918.7: each drainage system keeps one stack vent or vent stack to the open air. */
    readonly aavRequireOpenAirVent?: boolean;
    /** IPC 906.2: a vent over this developed length (ft) is one nominal size larger. */
    readonly ventUpsizeOverFt?: number;
  };
  readonly water?: {
    readonly maxColdVelocityFps?: number;
    readonly maxHotVelocityFps?: number;
    readonly maxDhwrVelocityFps?: number;
    readonly maxStaticPressurePsi?: number;
  };
  readonly drainage?: {
    readonly minSlopes?: readonly { readonly maxNominalIn: number; readonly inPerFt: number }[];
    readonly vtrIntakeHorizClearanceFt?: number;
    readonly vtrIntakeVertClearanceFt?: number;
  };
}

export interface PlumbingCodeRulesResolved {
  readonly codeBasis: string;
  readonly configured: boolean;
  readonly cleanouts: {
    readonly maxSpacingFt: number;
    readonly maxSpacingSmallDrainFt: number;
    readonly spacingBySize: readonly { readonly maxNominalIn: number; readonly spacingFt: number }[];
    readonly maxDirectionChangeDeg: number;
    readonly directionChangeRunFt: number;
    readonly requireAtStackBase: boolean;
    readonly requireAtUpperEnd: boolean;
    readonly requireAtBuildingExit: boolean;
    readonly creditEquivalents: boolean;
    readonly existingClearanceFt: number;
  };
  readonly venting: {
    readonly wetVentMaxDfuBySizeIn: Readonly<Record<string, number>>;
    readonly circuitVentMaxFixtures: number;
    readonly circuitVentMinSizeIn: number;
    readonly circuitVentRequireReliefVent: boolean;
    readonly islandVentProhibitWaterCloset: boolean;
    readonly islandVentRequireReturnVent: boolean;
    readonly islandVentRequireCleanout: boolean;
    readonly stackVentMaxStories: number | null;
    readonly stackVentMaxDfu: number | null;
    readonly trapToVentMaxFtByTrapIn: Readonly<Record<string, number>>;
    readonly trapArmMaxFallDiameters: number;
    readonly backToBackWcMinIn: number;
    readonly fixtureOutletToTrapMaxIn: number;
    readonly wetVentMaxUpstreamFixtures: number;
    readonly dryVentMinRiseAboveFloodRimIn: number;
    readonly aavMinAboveDrainIn: number;
    readonly aavStackMinAboveFloodRimIn: number;
    readonly aavRequireSameFloor: boolean;
    readonly aavRequireOpenAirVent: boolean;
    readonly ventUpsizeOverFt: number;
  };
  readonly water: {
    readonly maxColdVelocityFps: number;
    readonly maxHotVelocityFps: number;
    readonly maxDhwrVelocityFps: number;
    readonly maxStaticPressurePsi: number;
  };
  readonly drainage: {
    readonly minSlopes: readonly { readonly maxNominalIn: number; readonly inPerFt: number }[];
    readonly vtrIntakeHorizClearanceFt: number;
    readonly vtrIntakeVertClearanceFt: number;
  };
}

export type PlumbingAccessoryKind =
  | "gas_regulator"
  | "regulator"
  | "gas_shutoff"
  | "gas_cock"
  | "drip_leg"
  | "sediment_trap"
  | "gas_union"
  | "ball_valve"
  | "shutoff_valve"
  | "gate_valve"
  | "check_valve"
  | "balancing_valve"
  | "prv"
  | "pressure_reducing_valve"
  | "cleanout"
  | "cleanout_tee"
  | "cleanout_wye"
  | "test_tee"
  | "p_trap"
  | "union"
  | "coupling"
  | "backflow"
  | "rpz"
  | "dcva"
  | "pvb"
  | "water_meter"
  | "backwater_valve";

export interface GasRegulatorParams {
  readonly role?: "line" | "service" | "appliance";
  /** Outlet pressure in inches of water column (e.g. `7` for 7" w.c., `11` for propane). */
  readonly outletInWc?: number;
  /** Outlet pressure in psi (converted to in. w.c., e.g. `2` psi → `55.36` in. w.c.). */
  readonly outletPsi?: number;
  /** Outlet pressure as a typed pressure `Measure`. */
  readonly outletPressure?: Measure;
  /** Allowable pressure drop downstream in in. w.c. (default `0.5`). */
  readonly dropInWc?: number;
  /** Allowable pressure drop downstream in psi. */
  readonly dropPsi?: number;
  /** Allowable pressure drop downstream as a typed pressure `Measure`. */
  readonly allowableDrop?: Measure;
  /** Regulator vent arrangement (IFGC 410.3). */
  readonly vent?: "vent_limiter" | "vent_to_outdoors" | "none";
  /** Rated regulator capacity in MBH. */
  readonly capacityMbh?: number;
}

export interface PlacePlumbingAccessorySpec {
  /** Straight pipe segment id. */
  readonly segment: string;
  /** Friendly accessory kind (maps to fitting family or inline part type). */
  readonly kind?: PlumbingAccessoryKind;
  /** Explicit pipe fitting family id (overrides `kind`, e.g. `"pipe.gas.regulator"`). */
  readonly family?: string;
  /** Explicit inline part type id (e.g. `"builtin:plumbing-rpz@1"`, `"builtin:plumbing-dcva@1"`). */
  readonly partTypeId?: string;
  /** Distance from segment start (`Measure` or mm). */
  readonly at?: Measure | number;
  /** Distance back from segment end (`Measure` or mm). */
  readonly fromEnd?: Measure | number;
  /** Fractional position along segment in `(0, 1)` when `at` and `fromEnd` are omitted (default `0.5`). */
  readonly fraction?: number;
  /** Typed parameters for gas pressure regulators (`pipe.gas.regulator`). */
  readonly regulator?: GasRegulatorParams;
  /** Drip leg / sediment trap capped nipple length (`Measure` or mm, default 3"). */
  readonly nippleLength?: Measure | number;
  /** Additional fitting family parameters (`joint`, `takeout_mm`, etc.). */
  readonly params?: Readonly<Record<string, number | string>>;
  /** Optional mark for inline parts (RPZ, DCVA, PVB). */
  readonly mark?: string;
  /** Flip inline part flow orientation. */
  readonly flip?: boolean;
  /** Optional explicit accessory / part id. */
  readonly id?: string;
}

export interface PlacePlumbingAccessoryResult {
  readonly id: string;
  readonly segmentId: string;
  readonly atMm: number;
  readonly mode: "accessory" | "inline_part";
  readonly family?: string;
  readonly partTypeId?: string;
}

export interface MarkOpenEndSpec {
  /** The pipe segment (its id, or `route.segment(n)`). */
  readonly segment: string;
  /** Which end of the segment. */
  readonly end: "start" | "end";
  /** Why it stays open ("Air gap over FS-1"). Kept with the mark; 200 characters at most. */
  readonly reason?: string;
  /** Take the mark off again, so the end is listed as open once more. */
  readonly clear?: boolean;
}

export interface IndirectWasteReviewSpec {
  readonly segment: string;
  readonly end: "start" | "end";
  readonly receptor?: string;
  /** Clear rectangle centred on the part insertion point, in its local axes. Rim above the part datum. */
  readonly opening?: { readonly width: Measure; readonly depth: Measure; readonly rimOffset: Measure };
  /** Bare outlet OD for this review only. Omit for listed sizes. */
  readonly outsideDiameter?: Measure;
  readonly minimumGap?: Measure;
  readonly maximumGap?: Measure;
}
export type IndirectWasteReview = {
  readonly segment: string; readonly end: "start" | "end"; readonly receptor: string | null;
} & ({
  readonly status: "unverified"; readonly reason: string;
  /** Elevation difference only for a vertical downward outlet without a listed OD. No edge or limit check. */
  readonly gap?: Measure;
} | {
  readonly status: "measured" | "review";
  /** Why a review is not measured: outside_opening, at_or_below_rim, below_minimum, above_maximum, or verify_direction (the end is not a plumb drop, so its projection does not show where it discharges). Empty when measured. */
  readonly reasons: readonly string[];
  readonly outsideDiameter: Measure; readonly diameterSource: "catalog" | "supplied";
  readonly gap: Measure; readonly edgeMargin: Measure; readonly offsetX: Measure; readonly offsetY: Measure;
});

export interface ProposeCleanoutsSpec {
  /** Specific drainage segment ids to inspect (defaults to horizontal drain segments of `system` or the model). */
  readonly segments?: readonly string[];
  /** Optional drainage system id or name (used when `segments` is omitted). */
  readonly system?: string;
  /** Maximum cleanout spacing (`Measure` or feet; default 100 ft per IPC 708.1). */
  readonly spacing?: Measure | number;
  /** Automatically insert proposed cleanouts in-line on their pipes (default `false`). */
  readonly apply?: boolean;
  /** Optional deterministic id prefix when `apply: true`. */
  readonly idPrefix?: string;
}

export interface CleanoutProposalSpot {
  readonly key: string;
  readonly segmentId: string;
  readonly atMm: number;
  readonly spot: string;
  readonly typeId: string;
  readonly reason: string;
}

export interface ProposeCleanoutsResult {
  readonly ghosts: readonly GhostPlacement[];
  readonly spots: readonly CleanoutProposalSpot[];
  readonly summary: string;
  readonly passes: boolean;
  readonly notes: readonly string[];
  readonly applied: boolean;
  readonly placedIds: readonly string[];
}

export interface StackEntrySpec {
  readonly stackId?: string;
  readonly pipeId: string;
  readonly number?: string;
  readonly name?: string;
  readonly systemCode?: string;
  readonly serves?: string;
}

export interface MoveStackSpec {
  /** The stack: any one of its pieces (a vertical pipe, a takeoff on it, a stub off it), the route that drew it, or a named stack's id, number or name. */
  readonly stack: string | RouteHandle;
  /** Where the stack's centreline goes, in plan. Give this or `by`. */
  readonly to?: { readonly x: Measure; readonly y: Measure };
  /** How far to move it, in plan. Give this or `to`. */
  readonly by?: { readonly x: Measure; readonly y: Measure };
}

const MOVE_STACK_OPTIONS = knownOptionKeys<MoveStackSpec>({ stack: true, to: true, by: true });

export type ManageStackSpec =
  | { readonly action: "name" | "create"; readonly stacks: readonly StackEntrySpec[] }
  | ({ readonly action: "name" | "create" } & StackEntrySpec)
  | {
      readonly action: "edit" | "assign";
      readonly stackId: string;
      readonly number?: string;
      readonly name?: string | null;
      readonly systemCode?: string | null;
      readonly serves?: string | null;
      readonly pipeId?: string;
    }
  | { readonly action: "delete" | "remove"; readonly stackIds: string | readonly string[] }
  | { readonly action: "checks"; readonly baseClearanceDiameters: number | null }
  | { readonly action: "list" };

export interface ManageStackResult {
  readonly action: ManageStackSpec["action"];
  readonly stackIds?: readonly string[];
  readonly stacks?: readonly unknown[];
  readonly baseClearanceDiameters?: number | null;
}

export interface PipeInsulationScheduleRowSpec {
  readonly systemKinds: readonly SystemKind[];
  /** Upper nominal pipe size threshold for this band (`units.in(1.5)` or inches; use `48` for "and larger"). */
  readonly belowNominal: Measure | number;
  /** Insulation wrap thickness (`units.in(1)` or inches; `0` = uninsulated). */
  readonly thickness: Measure | number;
  readonly material?: string;
}

export interface SetInsulationScheduleSpec {
  readonly rows: readonly PipeInsulationScheduleRowSpec[];
  /** Source / code citation (e.g. `"IECC 2021 Table C403.12.3"`). */
  readonly source?: string;
  /** Optional project-level sizing mode to preserve/update alongside the insulation schedule. */
  readonly sizingMode?: PipeSizingMode;
  readonly buildingType?: "restaurant" | "hospital" | "nursing_home" | "dormitory" | "hotel" | "motel" | "apartment" | "office" | "school" | "other";
  readonly demandCurve?: PipeDemandCurve;
  /** Apply the schedule to matching pipe segments (`true` = all pipe systems, or list of system ids/names). */
  readonly applyToSystems?: boolean | readonly string[];
}

export interface SetInsulationScheduleResult {
  readonly saved: true;
  readonly rowCount: number;
  readonly source: string | null;
  readonly appliedSystems: readonly { readonly systemId: string; readonly updatedSegments: number }[];
}

export interface GasReportOptions {
  readonly method?: "longest_length" | "branch_length";
  readonly elementId?: string;
  readonly fuelGasEdition?: string;
  readonly fuel_gas_edition?: string;
  readonly state?: string;
}

export interface GasSystemReport {
  readonly ok: boolean;
  readonly systemId: string;
  readonly systemName: string;
  readonly method: string | null;
  readonly totalMbh: number | null;
  readonly zones: readonly unknown[];
  readonly proposals: readonly PlumbingPipeSizeChange[];
  readonly findings: readonly { readonly code?: string; readonly severity: string; readonly message: string; readonly elementId?: string }[];
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly values: readonly { readonly key: string; readonly label: string; readonly value: unknown; readonly unit: string | null }[];
  readonly detail: unknown;
  readonly reason?: string;
}

export interface WaterPressureReportInput {
  readonly supplyKind?: "design_minimum" | "flow_test";
  readonly supplyPsi?: number;
  readonly meterLossPsi?: number;
  readonly backflowLossPsi?: number;
  readonly backflowDevice?: string;
  readonly tapLossPsi?: number;
  readonly prvLossPsi?: number;
  readonly otherLosses?: readonly { readonly label: string; readonly psi: number }[];
  readonly highestFixtureHeight?: Measure | number;
  readonly staticHeadPsiPerFt?: number;
  readonly criticalFixture?: string;
  readonly criticalFixturePsi?: number;
  readonly developedLength?: Measure | number;
}

export interface WaterReportOptions {
  readonly elementId?: string;
  readonly plumbingEdition?: string;
  readonly plumbing_edition?: string;
  readonly state?: string;
  /** Optional explicit inputs for `plumbing.pressure_report` (if omitted, derived from system design & sizing when possible). */
  readonly pressure?: WaterPressureReportInput;
}

export interface WaterSystemReport {
  readonly ok: boolean;
  readonly systemId: string;
  readonly systemName: string;
  readonly totalWsfu: number | null;
  readonly designGpm: number | null;
  readonly curve: string | null;
  readonly availablePsi: number | null;
  readonly allowablePsiPer100Ft: number | null;
  readonly developedLengthFt: number | null;
  readonly criticalFixture: string | null;
  readonly criticalPressurePsi: number | null;
  readonly hydraulicsPass: boolean | null;
  readonly proposals: readonly PlumbingPipeSizeChange[];
  readonly findings: readonly { readonly code?: string; readonly severity: string; readonly message: string; readonly elementId?: string }[];
  readonly pressureReport: {
    readonly ok: boolean;
    readonly availablePsi: number | null;
    readonly allowablePsiPer100Ft: number | null;
    readonly values: readonly { readonly key: string; readonly label: string; readonly value: unknown; readonly unit: string | null }[];
    readonly issues: readonly { readonly severity: string; readonly message: string }[];
  } | null;
  /** The sizer's and the hydraulics report's issues; `elementIds` names the pipe, part or system each is about (empty when it is about none). */
  readonly issues: readonly { readonly severity: string; readonly message: string; readonly elementIds: readonly string[] }[];
  readonly sizingRaw: unknown;
  readonly hydraulicsRaw: unknown;
}

export interface CombustionVentBranchSpec {
  /** Optional explicit equipment connector id (auto-detects flue/exhaust/vent or intake/combustion_air when omitted). */
  readonly connectorId?: string;
  readonly system?: { readonly id: string; readonly kind?: SystemKind; readonly name?: string };
  readonly size?: RunSize;
  /** Vent/intake diameter (defaults to 4"). */
  readonly diameter?: Measure;
  /** Pipe material for pipe-domain vents (default `"pvc"` for Category IV condensing; use `"galvanized"` for B-vent). */
  readonly material?: PipeMaterial;
  readonly domain?: "pipe" | "duct";
  /** Optional intermediate waypoints between the equipment and termination. */
  readonly points?: readonly RoutePoint[];
  /** Optional horizontal run height above `level` before rising to termination. */
  readonly height?: Measure;
  /** Optional separate termination point for intake (defaults to exhaust termination shifted by `offset`). */
  readonly termination?: { readonly x: Measure; readonly y: Measure; readonly height?: Measure };
  /** Horizontal separation from exhaust termination when intake shares `termination` (default 2 ft in +X). */
  readonly offset?: { readonly x?: Measure; readonly y?: Measure };
  /**
   * Where the open end starts, for equipment without this branch's connector (`height` above `level`,
   * default the equipment's top). Without it, an intake starts beside the equipment, on the side of its
   * termination offset, clear of the equipment and its clearance zones; an exhaust starts on its top, or,
   * when a clearance zone covers the top, beside the equipment toward its termination, clear the same way
   * (away from the intake when the termination is straight above).
   */
  readonly start?: { readonly x: Measure; readonly y: Measure; readonly height?: Measure };
  readonly riseStyle?: "vertical" | "45" | "60" | "22.5";
  readonly capEnd?: boolean;
  readonly id?: string;
}

export interface ConnectCombustionVentSpec {
  /** Gas-fired equipment part id or `PlacedPart` (water heater, boiler, furnace, RTU). */
  readonly equipment: string | PlacedPart;
  /** Starting level id or name. */
  readonly level: string;
  /** Optional destination / roof level id or name. */
  readonly toLevel?: string;
  /** Termination location (plan XY and optional elevation above `toLevel` or `level`). */
  readonly termination: { readonly x: Measure; readonly y: Measure; readonly height?: Measure };
  /** Exhaust / flue configuration (always routed). */
  readonly exhaust?: CombustionVentBranchSpec;
  /** Combustion-air intake configuration (`true` uses 4" default intake, or pass a spec object). */
  readonly intake?: boolean | CombustionVentBranchSpec;
}

export interface ConnectCombustionVentResult {
  readonly equipmentId: string;
  readonly exhaust: RouteHandle;
  readonly intake?: RouteHandle;
}

// ------------------------------------------------------------------ internals

const ACCESSORY_FAMILY_MAP: Readonly<Record<string, string>> = {
  gas_regulator: "pipe.gas.regulator",
  regulator: "pipe.gas.regulator",
  gas_shutoff: "pipe.gas.cock",
  gas_cock: "pipe.gas.cock",
  drip_leg: "pipe.gas.drip_leg",
  sediment_trap: "pipe.gas.drip_leg",
  gas_union: "pipe.gas.union",
  ball_valve: "pipe.valve.ball",
  shutoff_valve: "pipe.valve.ball",
  gate_valve: "pipe.valve.gate",
  check_valve: "pipe.valve.check",
  prv: "pipe.valve.prv",
  pressure_reducing_valve: "pipe.valve.prv",
  cleanout: "dwv.cleanout_wye",
  cleanout_tee: "dwv.cleanout_tee",
  cleanout_wye: "dwv.cleanout_wye",
  test_tee: "dwv.test_tee",
  p_trap: "dwv.p_trap",
  union: "pipe.water.union",
  coupling: "pipe.water.coupling",
};

const INLINE_BACKFLOW_PART_MAP: Readonly<Record<string, string>> = {
  backflow: "builtin:plumbing-rpz@1",
  rpz: "builtin:plumbing-rpz@1",
  dcva: "builtin:plumbing-dcva@1",
  pvb: "builtin:plumbing-pvb@1",
  water_meter: "builtin:plumbing-water-meter@1",
  backwater_valve: "builtin:plumbing-backwater-valve@1",
};

const VENT_KINDS: ReadonlySet<string> = new Set(["stack_vent", "vent_stack", "vent_header", "individual_vent", "branch_vent", "relief_vent"]);

function parseProposalsFromDetail(detail: unknown): PlumbingPipeSizeChange[] {
  const rec = asRecord(detail);
  const rawProposals = Array.isArray(rec?.proposals) ? rec.proposals : [];
  const out: PlumbingPipeSizeChange[] = [];
  for (const item of rawProposals) {
    const p = asRecord(item);
    if (!p || typeof p.segmentId !== "string" || typeof p.proposedIn !== "number") continue;
    const change = p.change === "up" || p.change === "down" || p.change === "same" ? p.change : "same";
    const zoneId =
      typeof p.zoneId === "string"
        ? p.zoneId
        : Array.isArray(p.zoneIds) && typeof p.zoneIds[0] === "string"
          ? p.zoneIds[0]
          : undefined;
    out.push({
      segmentId: p.segmentId,
      label: typeof p.label === "string" ? p.label : p.segmentId,
      currentIn: typeof p.currentIn === "number" ? p.currentIn : null,
      currentLabel: typeof p.current === "string" ? p.current : null,
      proposedIn: p.proposedIn,
      proposedLabel: typeof p.proposed === "string" ? p.proposed : `${p.proposedIn}"`,
      change,
      applied: false,
      ...(zoneId ? { zoneId } : {}),
      ...(typeof p.governs === "string" ? { governs: p.governs } : {}),
      ...(typeof p.role === "string" ? { role: p.role } : {}),
      ...(typeof p.carries === "string" ? { carries: p.carries } : {}),
      ...(typeof p.ventKind === "string" && VENT_KINDS.has(p.ventKind) ? { ventKind: p.ventKind as NonNullable<PlumbingPipeSizeChange["ventKind"]> } : {}),
      ...(typeof p.dfu === "number" ? { dfu: p.dfu } : {}),
      ...(typeof p.developedLengthFt === "number" ? { developedLengthFt: p.developedLengthFt } : {}),
      ...(Array.isArray(p.stacks) ? { stacks: p.stacks.filter((x): x is string => typeof x === "string") } : {}),
    });
  }
  return out;
}

/**
 * The kit's copy of the plumbing add-on's `cleanoutEditionDefaults`: the cleanout spots a code edition asks for
 * beyond spacing, changes of direction and the sewer junction. The base of a stack: IPC 2015 and earlier (708.3.4);
 * the upper terminal of a horizontal drain: the UPC (707.4). The VPC 2021 (IPC 2021) asks for neither.
 */
function cleanoutEditionDefaults(codeBasis: string): { readonly requireAtStackBase: boolean; readonly requireAtUpperEnd: boolean } {
  const upc = /\bUPC\b|uniform plumbing/i.test(codeBasis);
  const year = Number(/\b(19|20)\d{2}\b/.exec(codeBasis)?.[0] ?? NaN);
  return { requireAtStackBase: !upc && Number.isFinite(year) && year <= 2015, requireAtUpperEnd: upc };
}

/**
 * The kit's own copy of the plumbing add-on's defaults (`DEFAULT_PLUMBING_CODE_RULES`): the kit
 * can't import an add-on, so a test in bim-first-party holds the two equal.
 */
const DEFAULT_SCRIPT_CODE_RULES: PlumbingCodeRulesResolved = {
  codeBasis: "IPC 2021",
  configured: false,
  cleanouts: {
    maxSpacingFt: 100,
    maxSpacingSmallDrainFt: 50,
    spacingBySize: [
      { maxNominalIn: 3, spacingFt: 50 },
      { maxNominalIn: 1000, spacingFt: 100 },
    ],
    maxDirectionChangeDeg: 45,
    directionChangeRunFt: 40,
    requireAtStackBase: false,
    requireAtUpperEnd: false,
    requireAtBuildingExit: true,
    creditEquivalents: true,
    existingClearanceFt: 3,
  },
  venting: {
    wetVentMaxDfuBySizeIn: { "1.5": 1, "2": 4, "2.5": 6, "3": 12 },
    circuitVentMaxFixtures: 8,
    circuitVentMinSizeIn: 2,
    circuitVentRequireReliefVent: true,
    islandVentProhibitWaterCloset: true,
    islandVentRequireReturnVent: true,
    islandVentRequireCleanout: true,
    stackVentMaxStories: null,
    stackVentMaxDfu: null,
    trapToVentMaxFtByTrapIn: { "1.25": 5, "1.5": 6, "2": 8, "3": 12, "4": 16 },
    trapArmMaxFallDiameters: 1,
    backToBackWcMinIn: 18,
    fixtureOutletToTrapMaxIn: 24,
    wetVentMaxUpstreamFixtures: 1,
    dryVentMinRiseAboveFloodRimIn: 6,
    aavMinAboveDrainIn: 4,
    aavStackMinAboveFloodRimIn: 6,
    aavRequireSameFloor: true,
    aavRequireOpenAirVent: true,
    ventUpsizeOverFt: 40,
  },
  water: {
    maxColdVelocityFps: 8,
    maxHotVelocityFps: 5,
    maxDhwrVelocityFps: 3,
    maxStaticPressurePsi: 80,
  },
  drainage: {
    minSlopes: [
      { maxNominalIn: 2.5, inPerFt: 0.25 },
      { maxNominalIn: 6, inPerFt: 0.125 },
      { maxNominalIn: 1000, inPerFt: 0.0625 },
    ],
    vtrIntakeHorizClearanceFt: 10,
    vtrIntakeVertClearanceFt: 3,
  },
};

/** The venting limits that are one number or one yes/no each: read from and written to `codeRules.venting` by name. */
const VENTING_NUMBER_KEYS = ["trapArmMaxFallDiameters", "backToBackWcMinIn", "fixtureOutletToTrapMaxIn", "wetVentMaxUpstreamFixtures", "dryVentMinRiseAboveFloodRimIn", "aavMinAboveDrainIn", "aavStackMinAboveFloodRimIn", "ventUpsizeOverFt"] as const;
const VENTING_BOOLEAN_KEYS = ["aavRequireSameFloor", "aavRequireOpenAirVent"] as const;

function readProjectPlumbingSettingsEntry(m: ModelState): Record<string, unknown> | null {
  const cat = elementsOfKind(m.elements, "service_catalog").find((c) => {
    const entry = c.entry as { type?: string; name?: string };
    return entry.type === "plumbing_settings" && entry.name === "Project";
  });
  return cat ? (cat.entry as Record<string, unknown>) : null;
}

function projectCodeSettings(ctx: ScriptContext, helper: string): Record<string, unknown> | null {
  const entry = onWorking(ctx, helper, readProjectPlumbingSettingsEntry);
  const slice = sliceOf(ctx);
  if (!entry && slice && !sliceHoldsAll(slice, "service_catalog")) {
    throw new ScriptReadError(`${helper} needs the project's plumbing settings. Include "service_catalog" in reads.kinds and run the script again.`);
  }
  return entry;
}

function resolveCodeRulesFromSettings(entry: Record<string, unknown> | null): PlumbingCodeRulesResolved {
  const cr = asRecord(entry?.codeRules);
  const co = asRecord(cr?.cleanouts);
  const ve = asRecord(cr?.venting);
  const wa = asRecord(cr?.water);
  const dr = asRecord(cr?.drainage);
  const flatCo = typeof entry?.cleanoutSpacingFt === "number" ? entry.cleanoutSpacingFt : undefined;
  const bandsCo = Array.isArray(entry?.cleanoutSpacingBySize)
    ? (entry.cleanoutSpacingBySize as Array<{ maxNominalIn: number; spacingFt: number }>)
    : undefined;
  const configured = Boolean(cr || flatCo !== undefined || bandsCo !== undefined);

  const maxSpacingFt = typeof co?.maxSpacingFt === "number" ? co.maxSpacingFt : (flatCo ?? DEFAULT_SCRIPT_CODE_RULES.cleanouts.maxSpacingFt);
  const maxSpacingSmallDrainFt =
    typeof co?.maxSpacingSmallDrainFt === "number"
      ? co.maxSpacingSmallDrainFt
      : typeof co?.maxSpacingFt === "number" || flatCo !== undefined
        ? maxSpacingFt
        : DEFAULT_SCRIPT_CODE_RULES.cleanouts.maxSpacingSmallDrainFt;
  const spacingBySize = Array.isArray(co?.spacingBySize)
    ? (co.spacingBySize as Array<{ maxNominalIn: number; spacingFt: number }>)
    : bandsCo ??
      (typeof co?.maxSpacingFt === "number" || typeof co?.maxSpacingSmallDrainFt === "number" || flatCo !== undefined
        ? [
            { maxNominalIn: 3, spacingFt: maxSpacingSmallDrainFt },
            { maxNominalIn: 1000, spacingFt: maxSpacingFt },
          ]
        : DEFAULT_SCRIPT_CODE_RULES.cleanouts.spacingBySize);
  const wetMap = asRecord(ve?.wetVentMaxDfuBySizeIn);
  const wetVentMaxDfuBySizeIn: Record<string, number> = { ...DEFAULT_SCRIPT_CODE_RULES.venting.wetVentMaxDfuBySizeIn };
  if (wetMap) {
    for (const [k, v] of Object.entries(wetMap)) {
      if (typeof v === "number" && Number.isFinite(v)) wetVentMaxDfuBySizeIn[k] = v;
    }
  }

  // A project's trap to vent table replaces the built-in one whole, as the add-on reads it.
  const trapMap = asRecord(ve?.trapToVentMaxFtByTrapIn);
  const trapToVentMaxFtByTrapIn: Record<string, number> = {};
  for (const [k, v] of Object.entries(trapMap ?? DEFAULT_SCRIPT_CODE_RULES.venting.trapToVentMaxFtByTrapIn)) {
    if (typeof v === "number" && Number.isFinite(v)) trapToVentMaxFtByTrapIn[k] = v;
  }
  const ventingNumbers = Object.fromEntries(VENTING_NUMBER_KEYS.map((k) => [k, typeof ve?.[k] === "number" ? (ve[k] as number) : DEFAULT_SCRIPT_CODE_RULES.venting[k]])) as Pick<PlumbingCodeRulesResolved["venting"], (typeof VENTING_NUMBER_KEYS)[number]>;
  const ventingFlags = Object.fromEntries(VENTING_BOOLEAN_KEYS.map((k) => [k, typeof ve?.[k] === "boolean" ? (ve[k] as boolean) : DEFAULT_SCRIPT_CODE_RULES.venting[k]])) as Pick<PlumbingCodeRulesResolved["venting"], (typeof VENTING_BOOLEAN_KEYS)[number]>;

  const codeBasis = typeof cr?.codeBasis === "string" && cr.codeBasis.trim() ? cr.codeBasis.trim() : DEFAULT_SCRIPT_CODE_RULES.codeBasis;
  return {
    codeBasis,
    configured,
    cleanouts: {
      maxSpacingFt,
      maxSpacingSmallDrainFt,
      spacingBySize,
      maxDirectionChangeDeg: typeof co?.maxDirectionChangeDeg === "number" ? co.maxDirectionChangeDeg : DEFAULT_SCRIPT_CODE_RULES.cleanouts.maxDirectionChangeDeg,
      directionChangeRunFt: typeof co?.directionChangeRunFt === "number" ? co.directionChangeRunFt : DEFAULT_SCRIPT_CODE_RULES.cleanouts.directionChangeRunFt,
      requireAtStackBase: typeof co?.requireAtStackBase === "boolean" ? co.requireAtStackBase : cleanoutEditionDefaults(codeBasis).requireAtStackBase,
      requireAtUpperEnd: typeof co?.requireAtUpperEnd === "boolean" ? co.requireAtUpperEnd : cleanoutEditionDefaults(codeBasis).requireAtUpperEnd,
      requireAtBuildingExit: typeof co?.requireAtBuildingExit === "boolean" ? co.requireAtBuildingExit : DEFAULT_SCRIPT_CODE_RULES.cleanouts.requireAtBuildingExit,
      creditEquivalents: typeof co?.creditEquivalents === "boolean" ? co.creditEquivalents : DEFAULT_SCRIPT_CODE_RULES.cleanouts.creditEquivalents,
      existingClearanceFt: typeof co?.existingClearanceFt === "number" ? co.existingClearanceFt : DEFAULT_SCRIPT_CODE_RULES.cleanouts.existingClearanceFt,
    },
    venting: {
      wetVentMaxDfuBySizeIn,
      circuitVentMaxFixtures: typeof ve?.circuitVentMaxFixtures === "number" ? ve.circuitVentMaxFixtures : DEFAULT_SCRIPT_CODE_RULES.venting.circuitVentMaxFixtures,
      circuitVentMinSizeIn: typeof ve?.circuitVentMinSizeIn === "number" ? ve.circuitVentMinSizeIn : DEFAULT_SCRIPT_CODE_RULES.venting.circuitVentMinSizeIn,
      circuitVentRequireReliefVent: typeof ve?.circuitVentRequireReliefVent === "boolean" ? ve.circuitVentRequireReliefVent : DEFAULT_SCRIPT_CODE_RULES.venting.circuitVentRequireReliefVent,
      islandVentProhibitWaterCloset: typeof ve?.islandVentProhibitWaterCloset === "boolean" ? ve.islandVentProhibitWaterCloset : DEFAULT_SCRIPT_CODE_RULES.venting.islandVentProhibitWaterCloset,
      islandVentRequireReturnVent: typeof ve?.islandVentRequireReturnVent === "boolean" ? ve.islandVentRequireReturnVent : DEFAULT_SCRIPT_CODE_RULES.venting.islandVentRequireReturnVent,
      islandVentRequireCleanout: typeof ve?.islandVentRequireCleanout === "boolean" ? ve.islandVentRequireCleanout : DEFAULT_SCRIPT_CODE_RULES.venting.islandVentRequireCleanout,
      stackVentMaxStories: typeof ve?.stackVentMaxStories === "number" ? ve.stackVentMaxStories : DEFAULT_SCRIPT_CODE_RULES.venting.stackVentMaxStories,
      stackVentMaxDfu: typeof ve?.stackVentMaxDfu === "number" ? ve.stackVentMaxDfu : DEFAULT_SCRIPT_CODE_RULES.venting.stackVentMaxDfu,
      trapToVentMaxFtByTrapIn,
      ...ventingNumbers,
      ...ventingFlags,
    },
    water: {
      maxColdVelocityFps: typeof wa?.maxColdVelocityFps === "number" ? wa.maxColdVelocityFps : DEFAULT_SCRIPT_CODE_RULES.water.maxColdVelocityFps,
      maxHotVelocityFps: typeof wa?.maxHotVelocityFps === "number" ? wa.maxHotVelocityFps : DEFAULT_SCRIPT_CODE_RULES.water.maxHotVelocityFps,
      maxDhwrVelocityFps: typeof wa?.maxDhwrVelocityFps === "number" ? wa.maxDhwrVelocityFps : DEFAULT_SCRIPT_CODE_RULES.water.maxDhwrVelocityFps,
      maxStaticPressurePsi: typeof wa?.maxStaticPressurePsi === "number" ? wa.maxStaticPressurePsi : DEFAULT_SCRIPT_CODE_RULES.water.maxStaticPressurePsi,
    },
    drainage: {
      minSlopes: Array.isArray(dr?.minSlopes)
        ? (dr.minSlopes as Array<{ maxNominalIn: number; inPerFt: number }>)
        : DEFAULT_SCRIPT_CODE_RULES.drainage.minSlopes,
      vtrIntakeHorizClearanceFt: typeof dr?.vtrIntakeHorizClearanceFt === "number" ? dr.vtrIntakeHorizClearanceFt : DEFAULT_SCRIPT_CODE_RULES.drainage.vtrIntakeHorizClearanceFt,
      vtrIntakeVertClearanceFt: typeof dr?.vtrIntakeVertClearanceFt === "number" ? dr.vtrIntakeVertClearanceFt : DEFAULT_SCRIPT_CODE_RULES.drainage.vtrIntakeVertClearanceFt,
    },
  };
}

function isCleanoutElementOnWorking(m: ModelState, el: ModelState["elements"][string] | undefined): boolean {
  if (!el) return false;
  if (el.kind === "run_fitting") return /cleanout/i.test(el.family ?? "");
  if (el.kind !== "part") return false;
  const pt = m.elements[el.typeId];
  if (pt?.kind === "part_type") {
    if (/cleanout/i.test(`${pt.definition.familyName} ${pt.definition.typeName}`)) return true;
    const starter = pt.definition.typeValues.default_connection_type;
    if (typeof starter === "string" && /^(FCO|WCO|CO)$/i.test(starter.trim())) return true;
  }
  return /cleanout/i.test(el.typeId) || /^(FCO|WCO|CO)(?:[-_\s]|\d|$)/i.test(el.mark.trim());
}

function hasExistingCleanoutNear(m: ModelState, segId: string, atMm: number, clearanceMm: number): boolean {
  const seg = m.elements[segId];
  if (seg?.kind !== "run_segment") return false;
  const localPt = add3(seg.start, scale3(segmentAxis(seg), atMm));
  const worldPt = { x: localPt.x, y: localPt.y, z: levelElevationOf(m.elements, seg.levelId) + localPt.z };

  for (const part of elementsOfKind(m.elements, "part")) {
    if (!isCleanoutElementOnWorking(m, part)) continue;
    const pWorld = { x: part.position.x, y: part.position.y, z: levelElevationOf(m.elements, part.levelId) + part.offsetMm };
    if (len3(sub3(pWorld, worldPt)) < clearanceMm) return true;
    if (Math.hypot(pWorld.x - worldPt.x, pWorld.y - worldPt.y) < clearanceMm && Math.abs(pWorld.z - worldPt.z) < 1500) return true;
  }
  for (const fit of elementsOfKind(m.elements, "run_fitting")) {
    if (!isCleanoutElementOnWorking(m, fit)) continue;
    const fWorld = { x: fit.position.x, y: fit.position.y, z: levelElevationOf(m.elements, fit.levelId) + fit.position.z };
    if (len3(sub3(fWorld, worldPt)) < clearanceMm) return true;
  }
  return false;
}

function parseFindingsFromDetail(detail: unknown): Array<{ readonly code?: string; readonly severity: string; readonly message: string; readonly elementId?: string }> {
  const rec = asRecord(detail);
  const rawFindings = Array.isArray(rec?.findings) ? rec.findings : [];
  const out: Array<{ readonly code?: string; readonly severity: string; readonly message: string; readonly elementId?: string }> = [];
  for (const item of rawFindings) {
    const f = asRecord(item);
    if (!f || typeof f.message !== "string") continue;
    out.push({
      ...(typeof f.code === "string" ? { code: f.code } : {}),
      severity: typeof f.severity === "string" ? f.severity : "warning",
      message: f.message,
      ...(typeof f.elementId === "string" ? { elementId: f.elementId } : {}),
    });
  }
  return out;
}

function findMatchingConnectorId(
  model: ModelState,
  part: PartInstance,
  explicit: string | undefined,
  patterns: readonly RegExp[],
): string | null {
  const pt = model.elements[part.typeId];
  if (pt?.kind !== "part_type") return null;
  const connectors = pt.definition.connectors;
  if (explicit) {
    if (!connectors.some((c) => c.id === explicit)) {
      throw new ScriptRunError(`Part "${part.mark || part.id}" (${part.typeId}) has no connector "${explicit}". Available: ${connectors.map((c) => c.id).join(", ") || "none"}.`);
    }
    return explicit;
  }
  for (const re of patterns) {
    const hit = connectors.find((c) => re.test(c.id) || re.test(c.label));
    if (hit) return hit.id;
  }
  return null;
}

function equipmentTopPointMm(model: ModelState, part: PartInstance): { x: number; y: number; zAboveLevel: number } {
  const pt = model.elements[part.typeId];
  let heightMm = 1200;
  if (pt?.kind === "part_type") {
    const h = pt.definition.typeValues.height;
    if (typeof h === "number" && h > 0) heightMm = h;
  }
  return { x: part.position.x, y: part.position.y, zAboveLevel: part.offsetMm + heightMm };
}

/** Something a collar-less vent must start clear of: a plan outline (world mm), its height band above the level, and whether it is a clearance zone (else the part's body). */
interface PlanObstacle {
  readonly corners: readonly { readonly x: number; readonly y: number }[];
  readonly bottomMm: number;
  readonly topMm: number;
  readonly zone: boolean;
}

/** The part's body (all heights) and every clearance zone the checks read, with heights measured from `levelId`. */
function equipmentObstaclesMm(model: ModelState, part: PartInstance, levelId: string): PlanObstacle[] {
  const out: PlanObstacle[] = [];
  const pt = model.elements[part.typeId];
  if (pt?.kind === "part_type") out.push({ corners: partFootprint(pt, part), bottomMm: -Infinity, topMm: Infinity, zone: false });
  const levelMm = levelElevationMm(model, levelId);
  for (const z of partClearances(model, part)) out.push({ corners: z.corners, bottomMm: z.bottomMm - levelMm, topMm: z.topMm - levelMm, zone: true });
  return out;
}

/** Whether a riser of `radiusMm` at plan point `at`, spanning `zLoMm..zHiMm`, would stand in any of the clearance zones. */
function zoneCoversRiserMm(
  at: { readonly x: number; readonly y: number },
  obstacles: readonly PlanObstacle[],
  radiusMm: number,
  zLoMm: number,
  zHiMm: number,
): boolean {
  for (const o of obstacles) {
    if (!o.zone || !(o.bottomMm < zHiMm + radiusMm && o.topMm > zLoMm - radiusMm)) continue;
    let inside = false;
    let nearest = Infinity;
    for (let i = 0, j = o.corners.length - 1; i < o.corners.length; j = i++) {
      const a = o.corners[i];
      const b = o.corners[j];
      if (!a || !b) continue;
      if (a.y > at.y !== b.y > at.y && at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((at.x - a.x) * ex + (at.y - a.y) * ey) / (ex * ex + ey * ey || 1)));
      nearest = Math.min(nearest, Math.hypot(at.x - (a.x + ex * t), at.y - (a.y + ey * t)));
    }
    if (inside || nearest < radiusMm) return true;
  }
  return false;
}

/** Gap kept between a collar-less intake and the nearest obstacle beyond its own radius. */
const INTAKE_GAP_MM = MM_PER_IN;

/**
 * Plan point beside the equipment along `dir` (unit vector from its insertion point) where a riser of
 * `radiusMm` spanning `zLoMm..zHiMm` clears every obstacle whose height band it passes through.
 */
function besideEquipmentMm(
  origin: { readonly x: number; readonly y: number },
  dir: { readonly x: number; readonly y: number },
  obstacles: readonly PlanObstacle[],
  radiusMm: number,
  zLoMm: number,
  zHiMm: number,
): { x: number; y: number } {
  let reach = 0;
  for (const o of obstacles) {
    if (!(o.bottomMm < zHiMm + radiusMm && o.topMm > zLoMm - radiusMm)) continue;
    for (const c of o.corners) reach = Math.max(reach, (c.x - origin.x) * dir.x + (c.y - origin.y) * dir.y);
  }
  const t = reach + radiusMm + INTAKE_GAP_MM;
  return { x: origin.x + dir.x * t, y: origin.y + dir.y * t };
}

/** Shortest level leg between two 90° elbows that satisfies both `minStraightMm` and the elbows' takeoffs. */
function minLevelLegMm(
  system: MepSystem,
  domain: RunDomain,
  size: RunSize,
  minStraightMm: number,
): number {
  const planeDim =
    size.shape === "round"
      ? size.diameter
      : size.shape === "rect" || size.shape === "oval"
        ? Math.max(size.width, size.height)
        : size.shape === "pipe"
          ? size.nominalMm
          : size.tradeSizeMm;
  const choice = chooseFitting(system, "elbow", domain, [size], 90, undefined);
  const rf = resolveFitting(null, { fittingType: "elbow", ports: [], domain, angleDeg: 90, ...choice.fields });
  const elbow = rf ? elbowTakeoffMm(rf, planeDim, 90) : planeDim;
  return Math.max(minStraightMm, 2 * elbow);
}

/**
 * Moves `start` further out along `dir` (never back toward the equipment) so the level leg from it to
 * `target` is either gone (the start is under the target) or at least `minLegMm` long.
 */
function clearOfShortLegMm(
  start: { readonly x: number; readonly y: number },
  dir: { readonly x: number; readonly y: number },
  target: { readonly x: number; readonly y: number },
  minLegMm: number,
): { x: number; y: number } {
  const vx = target.x - start.x;
  const vy = target.y - start.y;
  const dist = Math.hypot(vx, vy);
  if (dist <= 0.01 || dist >= minLegMm) return { x: start.x, y: start.y };
  const along = vx * dir.x + vy * dir.y;
  const perp = Math.abs(vx * dir.y - vy * dir.x);
  // The target is already past the equipment on the same line: start directly under it so the riser is plumb.
  if (along >= 0 && perp <= 10) return { x: target.x, y: target.y };
  // Push further out along `dir` (never back toward the equipment) with a small rounding margin so the
  // horizontal leg stays at or above `minLegMm` after coordinate rounding, even when non-axis-aligned.
  const need = minLegMm + 0.5;
  const t = along + Math.sqrt(Math.max(0, need * need - perp * perp));
  return { x: start.x + dir.x * t, y: start.y + dir.y * t };
}

/** Plan distance between two segments (0 when they cross). */
function segmentGapMm(
  a1: { readonly x: number; readonly y: number },
  a2: { readonly x: number; readonly y: number },
  b1: { readonly x: number; readonly y: number },
  b2: { readonly x: number; readonly y: number },
): number {
  const cross = (o: { x: number; y: number }, p: { x: number; y: number }, q: { x: number; y: number }) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const d1 = cross(b1, b2, a1);
  const d2 = cross(b1, b2, a2);
  const d3 = cross(a1, a2, b1);
  const d4 = cross(a1, a2, b2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  const toSeg = (p: { x: number; y: number }, s: { x: number; y: number }, e: { x: number; y: number }) => {
    const ex = e.x - s.x;
    const ey = e.y - s.y;
    const t = Math.max(0, Math.min(1, ((p.x - s.x) * ex + (p.y - s.y) * ey) / (ex * ex + ey * ey || 1)));
    return Math.hypot(p.x - (s.x + ex * t), p.y - (s.y + ey * t));
  };
  return Math.min(toSeg(a1, b1, b2), toSeg(a2, b1, b2), toSeg(b1, a1, a2), toSeg(b2, a1, a2));
}

/** Half the widest cross-section of a run size, in mm (a pipe's nominal size; the gap covers its wall). */
function runRadiusMm(size: RunSize): number {
  switch (size.shape) {
    case "round":
      return size.diameter / 2;
    case "rect":
    case "oval":
      return Math.hypot(size.width, size.height) / 2;
    case "pipe":
      return size.nominalMm / 2;
    case "conduit":
      return size.tradeSizeMm / 2;
  }
}

function measureMm(mm: number): Measure {
  return { kind: "length", value: mm / 1000 };
}

function levelElevationMm(model: ModelState, levelId: string): number {
  const el = model.elements[levelId];
  return el?.kind === "level" ? el.elevationMm : 0;
}

// ------------------------------------------------------------------ public API

/** Fall per horizontal run. The source identifies the design detail or the adopted criterion. */
export interface FallBasis {
  readonly drop: Measure;
  readonly per: Measure;
  readonly source: string;
}
export interface DrainFallSpec {
  readonly segment: string;
  readonly upstream: "start" | "end";
  readonly downstream: "start" | "end";
  readonly design?: FallBasis;
  readonly minimum?: FallBasis;
}
export interface DrainFallReport {
  readonly segment: string;
  readonly upstream: "start" | "end";
  readonly downstream: "start" | "end";
  readonly planMm: number;
  readonly modelledDropMm: number;
  readonly modelledRatio: number | null;
  readonly design: { readonly ratio: number; readonly source: string } | null;
  readonly minimum: { readonly ratio: number; readonly source: string } | null;
  readonly designAgainstMinimum: "meets" | "short" | "unknown";
  readonly modelAgainstDesign: "meets" | "short" | "unknown";
}

function readFallBasis(basis: FallBasis | undefined, field: string) {
  if (basis === undefined) return null;
  if (!basis || typeof basis.source !== "string" || !basis.source.trim() ||
      basis.drop?.kind !== "length" || basis.per?.kind !== "length" ||
      !Number.isFinite(basis.drop.value) || !Number.isFinite(basis.per.value) ||
      basis.drop.value < 0 || basis.per.value <= 0 || !Number.isFinite(basis.drop.value / basis.per.value)) {
    throw new ScriptRunError(`plumbing.drainFall needs a sourced ${field} with a nonnegative drop and positive horizontal length (per).`);
  }
  return { ratio: basis.drop.value / basis.per.value, source: basis.source.trim() };
}

export const plumbing = {
  /**
   * Mark one end of an indirect waste or condensate pipe as open on purpose, so `open-run-end` and
   * `checks.openEnds` stop listing it with the ends left open by accident. The mark says the end is
   * meant to stay open. It does not say the discharge is right: review the air gap and receptor with
   * `plumbing.reviewIndirectWaste` and the `indirect-waste-no-air-gap` check.
   */
  markOpenEnd(ctx: ScriptContext, spec: MarkOpenEndSpec): { readonly segment: string; readonly end: "start" | "end"; readonly marked: boolean } {
    const status = `kernel.open_end_${spec.end}`;
    const reason = `${status}_reason`;
    const clear = spec.clear === true;
    ctx.edit({
      type: "set_element_values",
      elementIds: [spec.segment],
      values: clear
        ? { [status]: null, [reason]: null }
        : { [status]: "open_as_designed", ...(spec.reason !== undefined ? { [reason]: spec.reason } : {}) },
    });
    return { segment: spec.segment, end: spec.end, marked: !clear };
  },

  /** Compare a bare indirect waste or condensate outlet with an explicit opening. Projection alone cannot prove capture. */
  reviewIndirectWaste(ctx: ScriptContext, spec: IndirectWasteReviewSpec): IndirectWasteReview {
    return ctx.read<IndirectWasteReview>("plumbing.review_indirect_waste", spec);
  },

  /**
   * Configures design parameters on a pipe system via `set_system_design`:
   * fuel gas (inlet pressure, allowable drop, longest vs branch length, natural gas / propane, heating value),
   * domestic water (static pressure, WS-1 `flowTest` curve, demand curve, fixed losses, velocity limit),
   * DHWR (WS-1 `dhwr` loop ΔT, heat loss, velocity, pump, buffer tank), storm (`rainfallInPerHr`),
   * and drainage (minimum slopes, fill ratio, Manning n, capacity/direction rules).
   */
  setSystemDesign(ctx: ScriptContext, systemRef: string, spec: PlumbingSystemDesignSpec): { readonly systemId: string } {
    const systemId = onWorking(ctx, "plumbing.setSystemDesign", (m) => {
      const existing = m.elements[systemRef];
      if (existing?.kind === "mep_system" && existing.domain === "pipe") return existing.id;
      const low = systemRef.trim().toLowerCase();
      const byName = elementsOfKind(m.elements, "mep_system").find(
        (s) => s.domain === "pipe" && (s.id.toLowerCase() === low || s.name.trim().toLowerCase() === low),
      );
      return byName?.id ?? systemRef;
    });

    const pipe: Record<string, unknown> = {};

    // Sizing overrides
    if (spec.sizingMode !== undefined) pipe.sizingMode = spec.sizingMode;
    if (spec.demandCurve !== undefined) pipe.demandCurve = spec.demandCurve;

    // Fuel gas
    if (spec.fuel !== undefined) pipe.gasType = spec.fuel === "natural_gas" ? "natural" : spec.fuel;
    if (spec.inletPressure !== undefined) {
      pipe.inletPressureInWc = pressureInWc(spec.inletPressure, "Inlet pressure");
    } else if (spec.inletPressurePsi !== undefined) {
      pipe.inletPressureInWc = Math.round(spec.inletPressurePsi * IN_WC_PER_PSI * 1000) / 1000;
    } else if (spec.inletPressureInWc !== undefined) {
      pipe.inletPressureInWc = spec.inletPressureInWc;
    }
    if (spec.allowableDrop !== undefined) {
      pipe.allowableDropInWc = pressureInWc(spec.allowableDrop, "Allowable pressure drop");
    } else if (spec.allowableDropPsi !== undefined) {
      pipe.allowableDropInWc = Math.round(spec.allowableDropPsi * IN_WC_PER_PSI * 1000) / 1000;
    } else if (spec.allowableDropInWc !== undefined) {
      pipe.allowableDropInWc = spec.allowableDropInWc;
    }
    if (spec.gasSizing !== undefined) {
      pipe.gasSizing = spec.gasSizing === "longest_length" ? "longest_run" : spec.gasSizing;
    }
    if (spec.gasEquation !== undefined) pipe.gasEquation = spec.gasEquation;
    if (spec.specificGravity !== undefined) pipe.specificGravity = spec.specificGravity;
    if (spec.heatingValueBtuPerCf !== undefined) pipe.heatingValueBtuPerCf = spec.heatingValueBtuPerCf;

    // Domestic water
    if (spec.staticPressure !== undefined) {
      pipe.supplyPressurePsi = pressurePsi(spec.staticPressure, "Static pressure");
    } else if (spec.staticPressurePsi !== undefined) {
      pipe.supplyPressurePsi = spec.staticPressurePsi;
    } else if (spec.supplyPressurePsi !== undefined) {
      pipe.supplyPressurePsi = spec.supplyPressurePsi;
    } else if (spec.flowTest !== undefined) {
      // Seed supplyPressurePsi from flow test residual so hydraulics works both with and before WS-1 flowTest schema.
      pipe.supplyPressurePsi = spec.flowTest.residualPsi;
    }
    if (spec.fixedLosses !== undefined) pipe.fixedLossesPsi = pressurePsi(spec.fixedLosses, "Fixed losses");
    else if (spec.fixedLossesPsi !== undefined) pipe.fixedLossesPsi = spec.fixedLossesPsi;
    if (spec.minFixturePressure !== undefined) pipe.minFixturePressurePsi = pressurePsi(spec.minFixturePressure, "Min fixture pressure");
    else if (spec.minFixturePressurePsi !== undefined) pipe.minFixturePressurePsi = spec.minFixturePressurePsi;
    if (spec.maxVelocityFps !== undefined) pipe.maxVelocityFps = spec.maxVelocityFps;
    if (spec.waterTempF !== undefined) pipe.waterTempF = spec.waterTempF;
    if (spec.hazenC !== undefined) pipe.hazenC = spec.hazenC;
    if (spec.frictionMethod !== undefined) pipe.frictionMethod = spec.frictionMethod;
    if (spec.fittingMethod !== undefined) pipe.fittingMethod = spec.fittingMethod;
    if (spec.demandMethod !== undefined) pipe.demandMethod = spec.demandMethod;
    if (spec.demandTable !== undefined) pipe.demandTable = [...spec.demandTable];
    if (spec.fixtureTable !== undefined) pipe.fixtureTable = [...spec.fixtureTable];
    if (spec.flowTest !== undefined) pipe.flowTest = { ...spec.flowTest };

    // DHWR (WS-1 schema)
    if (spec.dhwr !== undefined) {
      pipe.dhwr = { ...spec.dhwr };
      if (spec.dhwr.maxVelocityFps !== undefined && pipe.maxVelocityFps === undefined) {
        pipe.maxVelocityFps = spec.dhwr.maxVelocityFps;
      }
      if (spec.dhwr.supplyTempF !== undefined && pipe.waterTempF === undefined) {
        pipe.waterTempF = spec.dhwr.supplyTempF;
      }
    }

    // Storm
    if (spec.rainfallInPerHr !== undefined) pipe.rainfallInPerHr = spec.rainfallInPerHr;

    // Drainage
    if (spec.slopes !== undefined) pipe.slopes = [...spec.slopes];
    if (spec.fillRatio !== undefined) pipe.fillRatio = spec.fillRatio;
    if (spec.manningN !== undefined) pipe.manningN = spec.manningN;
    if (spec.capacityTable !== undefined) pipe.capacityTable = [...spec.capacityTable];
    if (spec.directionRules !== undefined) pipe.directionRules = [...spec.directionRules];

    const insulation: RunInsulation | null | undefined =
      spec.insulation === undefined
        ? undefined
        : spec.insulation === null
          ? null
          : {
              kind: "wrap",
              thicknessMm: lengthMm(spec.insulation.thickness, "Pipe insulation thickness"),
              ...(spec.insulation.material ? { material: spec.insulation.material } : {}),
              ...(spec.insulation.rValue !== undefined ? { rValue: spec.insulation.rValue } : {}),
            };

    const hasDesign = Object.keys(pipe).length > 0 || insulation !== undefined;
    ctx.edit({
      type: "set_system_design",
      systemId,
      ...(spec.name ? { name: spec.name } : {}),
      ...(hasDesign
        ? {
            design: {
              ...(Object.keys(pipe).length > 0 ? { pipe: pipe as PipeDesign } : {}),
              ...(insulation !== undefined ? { insulation } : {}),
            },
          }
        : {}),
      ...(spec.fittingDefaults ? { fittingDefaults: spec.fittingDefaults } : {}),
    });

    return { systemId };
  },

  /**
   * Sizes a fuel gas (`plumbing.gas_system`) or water/sanitary/vent/storm/DHWR
   * (`plumbing.size_system`) pipe system on the working model. When `apply: true`,
   * emits `set_pipe_sizes` (resizing both up and down unless `allowSmaller: false`),
   * gracefully skips unresizable short stubs unless `strict: true`, and returns
   * structured before/after pipe size changes and engineering findings.
   */
  sizeSystem(
    ctx: ScriptContext,
    specOrSystem: PlumbingSizeSystemSpec | string,
    opts?: Omit<PlumbingSizeSystemSpec, "system">,
  ): PlumbingSizeSystemResult {
    const spec: PlumbingSizeSystemSpec = typeof specOrSystem === "string" ? { system: specOrSystem, ...(opts ?? {}) } : specOrSystem;
    const sys = onWorking(ctx, "plumbing.sizeSystem", (m) => resolvePipeSystem(m, spec.system));
    const isGas = sys.systemKind === "natural_gas" || serviceOf(sys.systemKind) === "gas";
    const calcId = isGas ? ("plumbing.gas_system" as const) : ("plumbing.size_system" as const);

    const calcResult = ctx.calc({
      calc: calcId,
      inputs: isGas
        ? {
            system_id: sys.id,
            ...(spec.method ? { method: spec.method } : {}),
            ...(spec.elementId ? { element_id: spec.elementId } : {}),
          }
        : { system_id: sys.id },
      ...codeEditions(spec),
    });

    if (!calcResult.ok) {
      return {
        ok: false,
        systemId: sys.id,
        systemName: sys.name,
        systemKind: sys.systemKind,
        calcId,
        applied: false,
        appliedCount: 0,
        changes: [],
        proposals: [],
        skipped: [],
        findings: [],
        issues: [{ severity: "error", message: calcResult.reason, elementIds: [] }],
        summary: calcResult.reason,
        reason: calcResult.reason,
        raw: calcResult,
      };
    }

    const detail = calcResult.run.detail;
    const detailRec = asRecord(detail);
    const proposals = parseProposalsFromDetail(detail);
    const findings = parseFindingsFromDetail(detail);
    const issues = calcResult.run.issues.map((i) => ({
      severity: i.severity,
      message: i.message,
      elementIds: i.elementIds ?? [],
    }));
    const skipped: Array<{ readonly segmentId: string; readonly reason: string }> = [];
    const allowSmaller = spec.allowSmaller !== false;
    const eligible = proposals.filter((p) => p.change === "up" || (allowSmaller && p.change === "down"));

    let applied = false;
    const appliedIds = new Set<string>();
    const blocking = findings.find((f) => f.code === "no_demand_curve" || f.code === "no_rainfall_rate");
    if (spec.apply === true && !blocking && eligible.length > 0) {
      const idPrefix = spec.idPrefix ?? ctx.id("size");
      try {
        ctx.edit({
          type: "set_pipe_sizes",
          idPrefix,
          systemId: sys.id,
          label: `Size ${eligible.length} pipe${eligible.length === 1 ? "" : "s"} on ${sys.name}`.slice(0, 160),
          sizes: eligible.map((p) => ({ segmentId: p.segmentId, nominalIn: p.proposedIn })),
        });
        for (const p of eligible) appliedIds.add(p.segmentId);
        applied = appliedIds.size > 0;
      } catch (err) {
        if (spec.strict === true || !(err instanceof ScriptRunError)) throw err;
        // Batch `set_pipe_sizes` refused (commonly due to a short stub between fittings).
        // Strategy:
        //  1. Identify short segments (< 650 mm) and try resizing all longer segments together first,
        //     so contiguous longer stretches resize atomically without intermediate reducers.
        //  2. Fall back to connected same-size stretches (largest first), and if a stretch still refuses,
        //     try dropping its shortest segment(s) or resizing individual segments while recording
        //     unresizable short stubs cleanly in `skipped`.
        const segLengths = onWorking(ctx, "plumbing.sizeSystem:lengths", (m) => {
          const map = new Map<string, number>();
          for (const p of eligible) {
            const el = m.elements[p.segmentId];
            if (el?.kind === "run_segment") map.set(p.segmentId, len3(sub3(el.end, el.start)));
          }
          return map;
        });

        const tryBatch = (items: readonly PlumbingPipeSizeChange[], suffix: string): { ok: true } | { ok: false; reason: string } => {
          if (items.length === 0) return { ok: true };
          try {
            ctx.edit({
              type: "set_pipe_sizes",
              idPrefix: `${idPrefix}-${suffix}`,
              systemId: sys.id,
              label: `Size ${items.length} pipe${items.length === 1 ? "" : "s"} on ${sys.name}`.slice(0, 160),
              sizes: items.map((p) => ({ segmentId: p.segmentId, nominalIn: p.proposedIn })),
            });
            for (const p of items) appliedIds.add(p.segmentId);
            return { ok: true };
          } catch (batchErr) {
            if (!(batchErr instanceof ScriptRunError)) throw batchErr;
            return { ok: false, reason: batchErr.message };
          }
        };

        // Pass A: try dropping short stubs (< 650 mm) first and resizing all remaining pipes together.
        const longItems = eligible.filter((p) => (segLengths.get(p.segmentId) ?? Infinity) >= 650);
        const shortItems = eligible.filter((p) => (segLengths.get(p.segmentId) ?? Infinity) < 650);
        let remaining: PlumbingPipeSizeChange[] = [...eligible];

        if (shortItems.length > 0 && longItems.length > 0) {
          const resLong = tryBatch(longItems, "long");
          if (resLong.ok) {
            remaining = [...shortItems];
          }
        }

        // Pass B: group remaining eligible pipes by target nominal size into connected stretches.
        if (remaining.length > 0) {
          const bySize = new Map<number, PlumbingPipeSizeChange[]>();
          for (const p of remaining) {
            const list = bySize.get(p.proposedIn);
            if (list) list.push(p);
            else bySize.set(p.proposedIn, [p]);
          }
          const stretches = onWorking(ctx, "plumbing.sizeSystem:stretches", (m) => {
            const out: Array<{ readonly nominalIn: number; readonly items: readonly PlumbingPipeSizeChange[] }> = [];
            for (const [nominalIn, group] of [...bySize.entries()].sort((a, b) => b[0] - a[0])) {
              const byId = new Map(group.map((g) => [g.segmentId, g]));
              const visited = new Set<string>();
              for (const seed of group) {
                if (visited.has(seed.segmentId)) continue;
                const comp: PlumbingPipeSizeChange[] = [];
                const queue: string[] = [seed.segmentId];
                const walkSeen = new Set<string>([seed.segmentId]);
                while (queue.length > 0) {
                  const cur = queue.shift() as string;
                  const match = byId.get(cur);
                  if (match && !visited.has(cur)) {
                    visited.add(cur);
                    comp.push(match);
                  }
                  const el = m.elements[cur];
                  if (!el) continue;
                  if (el.kind !== "run_segment" && el.kind !== "run_fitting") continue;
                  if (el.kind === "run_segment" && !byId.has(cur)) continue;
                  for (const nb of runNeighbours(m.elements, cur)) {
                    if (nb.includes("#") || walkSeen.has(nb)) continue;
                    const nbEl = m.elements[nb];
                    if (!nbEl) continue;
                    if ((nbEl.kind === "run_segment" && byId.has(nb)) || nbEl.kind === "run_fitting") {
                      walkSeen.add(nb);
                      queue.push(nb);
                    }
                  }
                }
                if (comp.length > 0) out.push({ nominalIn, items: comp });
              }
            }
            return out;
          });

          let stretchIdx = 0;
          for (const stretch of stretches) {
            stretchIdx += 1;
            const resStretch = tryBatch(stretch.items, `s${stretchIdx}`);
            if (resStretch.ok) continue;
            const stretchErrMsg = resStretch.reason;
            if (stretch.items.length === 1) {
              const only = stretch.items[0]!;
              skipped.push({ segmentId: only.segmentId, reason: stretchErrMsg });
              issues.push({ severity: "warning", message: `Skipped ${only.label} (${only.segmentId}): ${stretchErrMsg}`, elementIds: [only.segmentId] });
              continue;
            }
            // Try longest-first individually (and also downstream-first on drains, where enlarging downstream avoids shrinking in flow direction).
            const sortedItems = [...stretch.items].sort(
              (a, b) => (segLengths.get(b.segmentId) ?? 0) - (segLengths.get(a.segmentId) ?? 0),
            );
            const stillPending: PlumbingPipeSizeChange[] = [];
            for (const [subIdx, item] of sortedItems.entries()) {
              const r = tryBatch([item], `s${stretchIdx}-${subIdx + 1}`);
              if (!r.ok) stillPending.push(item);
            }
            // Second pass: after downstream segments were enlarged, previously blocked upstream segments may now fit.
            for (const [subIdx, item] of stillPending.entries()) {
              const r = tryBatch([item], `s${stretchIdx}-r${subIdx + 1}`);
              if (!r.ok) {
                const reason = r.reason;
                skipped.push({ segmentId: item.segmentId, reason });
                issues.push({ severity: "warning", message: `Skipped ${item.label} (${item.segmentId}): ${reason}`, elementIds: [item.segmentId] });
              }
            }
          }
        }
        applied = appliedIds.size > 0;
      }
    }

    const markedProposals = proposals.map((p) => ({ ...p, applied: appliedIds.has(p.segmentId) }));
    const changes = markedProposals.filter((p) => p.change !== "same");
    const designPoint = asRecord(detailRec?.designPoint);
    const summary = applied
      ? `Applied ${appliedIds.size} pipe size change${appliedIds.size === 1 ? "" : "s"} on ${sys.name}${skipped.length > 0 ? ` (${skipped.length} short stub${skipped.length === 1 ? "" : "s"} skipped)` : ""}.`
      : changes.length > 0
        ? spec.apply === true && !allowSmaller && eligible.length === 0
          ? `${changes.length} pipe${changes.length === 1 ? "" : "s"} on ${sys.name} are larger than required (0 upsizes; allowSmaller: false skipped downsizing).`
          : skipped.length > 0
            ? `${skipped.length} pipe${skipped.length === 1 ? "" : "s"} on ${sys.name} could not be resized (short stubs between fittings).`
            : `${changes.length} pipe${changes.length === 1 ? "" : "s"} on ${sys.name} can be resized (${eligible.length} eligible; pass apply: true to commit).`
        : `${sys.name}: all ${markedProposals.length} pipes meet sizing criteria.`;

    return {
      ok: issues.every((i) => i.severity !== "error") || markedProposals.length > 0,
      systemId: sys.id,
      systemName: sys.name,
      systemKind: sys.systemKind,
      calcId,
      applied,
      appliedCount: appliedIds.size,
      changes,
      proposals: markedProposals,
      skipped,
      findings,
      issues,
      summary,
      ...(typeof detailRec?.totalMbh === "number" ? { totalMbh: detailRec.totalMbh } : {}),
      ...(typeof detailRec?.totalLoad === "number" ? { totalLoad: detailRec.totalLoad } : {}),
      ...(designPoint && typeof designPoint.gpm === "number" ? { designGpm: designPoint.gpm } : {}),
      ...(typeof detailRec?.allowablePsiPer100Ft === "number" ? { allowablePsiPer100Ft: detailRec.allowablePsiPer100Ft } : {}),
      ...(Array.isArray(detailRec?.zones) ? { zones: detailRec.zones } : {}),
      raw: calcResult,
    };
  },

  /**
   * Places an inline plumbing/gas accessory on a straight pipe segment using typed
   * length units (`at`, `fromEnd`, or `fraction`): gas pressure regulators (with typed
   * outlet/drop/vent params), gas shutoffs, drip legs, ball/gate/check/balancing valves,
   * cleanouts, P-traps, and inline backflow assemblies (RPZ, DCVA, PVB).
   */
  placeAccessory(ctx: ScriptContext, spec: PlacePlumbingAccessorySpec): PlacePlumbingAccessoryResult {
    const resolved = onWorking(ctx, "plumbing.placeAccessory", (m) => {
      const seg = m.elements[spec.segment];
      if (seg?.kind !== "run_segment" || seg.domain !== "pipe") {
        throw new ScriptRunError(`"${spec.segment}" is not a straight pipe segment in the working model.`);
      }
      const atMm = resolveStationMm(seg, spec, "plumbing.placeAccessory", unitSystemOf(m));

      // Inline part mode: explicit partTypeId OR inline device kind (RPZ/DCVA/PVB/water_meter)
      const inlinePartId = spec.partTypeId ?? (spec.kind ? INLINE_BACKFLOW_PART_MAP[spec.kind] : undefined);
      if (inlinePartId && !spec.family) {
        const existingType = m.elements[inlinePartId];
        const hasModelPartType = existingType?.kind === "part_type";
        const builtinDef = hasModelPartType ? existingType.definition : builtinPartType(inlinePartId)?.definition;
        if (!builtinDef) {
          throw new ScriptRunError(`Inline part type "${inlinePartId}" is not installed in this model or starter library.`);
        }
        const idPrefix = spec.id ?? ctx.id("acc");
        const plan = insertPartOnRun(m, {
          runId: seg.id,
          atMm,
          partDefinitionId: inlinePartId,
          ...(hasModelPartType ? {} : { partType: builtinDef }),
          idPrefix,
          ...(spec.flip ? { flip: true } : {}),
          ...(spec.mark ? { mark: spec.mark } : {}),
        });
        if ("refused" in plan) throw new ScriptRunError(`plumbing.placeAccessory: ${plan.refused}`);
        // Defensive guard: never emit a redundant inline `partType` on `place_part` when the
        // part type is already present in the working model (prevents conflicts with customized
        // model part types sharing a builtin id).
        const sanitizedPlan: Command[] = hasModelPartType
          ? plan.map((cmd) => {
              if (cmd.type === "batch_edits") {
                return {
                  ...cmd,
                  commands: cmd.commands.map((step) => {
                    if (step.type === "place_part" && step.typeId === inlinePartId && "partType" in step) {
                      const { partType: _omit, ...rest } = step;
                      return rest;
                    }
                    return step;
                  }),
                };
              }
              if (cmd.type === "place_part" && cmd.typeId === inlinePartId && "partType" in cmd) {
                const { partType: _omit, ...rest } = cmd;
                return rest;
              }
              return cmd;
            })
          : [...plan];
        return { mode: "inline_part" as const, id: `${idPrefix}-part`, segmentId: seg.id, atMm, partTypeId: inlinePartId, commands: sanitizedPlan };
      }

      // Fitting-family accessory mode (`place_run_accessory`)
      let familyId = spec.family;
      if (!familyId && spec.kind === "balancing_valve") {
        const families = fittingFamilies();
        familyId = families.some((f) => f.id === "pipe.valve.balancing") ? "pipe.valve.balancing" : "pipe.valve.ball";
      } else if (!familyId && spec.kind) {
        familyId = ACCESSORY_FAMILY_MAP[spec.kind];
      }
      if (!familyId) {
        throw new ScriptRunError('plumbing.placeAccessory requires `kind`, `family`, or `partTypeId` (e.g. kind: "gas_regulator", "ball_valve", "drip_leg", "cleanout_wye", "rpz").');
      }

      const params: Record<string, number | string> = { ...(spec.params ?? {}) };
      if (spec.regulator) {
        if (spec.regulator.role !== undefined) params.role = spec.regulator.role;
        if (spec.regulator.outletPressure !== undefined) {
          params.outlet_in_wc = pressureInWc(spec.regulator.outletPressure, "Regulator outlet pressure");
        } else if (spec.regulator.outletPsi !== undefined) {
          params.outlet_in_wc = Math.round(spec.regulator.outletPsi * IN_WC_PER_PSI * 1000) / 1000;
        } else if (spec.regulator.outletInWc !== undefined) {
          params.outlet_in_wc = spec.regulator.outletInWc;
        }
        if (spec.regulator.allowableDrop !== undefined) {
          params.zone_drop_in_wc = pressureInWc(spec.regulator.allowableDrop, "Regulator allowable drop");
        } else if (spec.regulator.dropPsi !== undefined) {
          params.zone_drop_in_wc = Math.round(spec.regulator.dropPsi * IN_WC_PER_PSI * 1000) / 1000;
        } else if (spec.regulator.dropInWc !== undefined) {
          params.zone_drop_in_wc = spec.regulator.dropInWc;
        }
        if (spec.regulator.vent !== undefined) params.vent = spec.regulator.vent;
        if (spec.regulator.capacityMbh !== undefined) params.capacity_mbh = spec.regulator.capacityMbh;
      }
      if (spec.nippleLength !== undefined) {
        params.nipple_mm = lengthMm(spec.nippleLength, "Drip leg nipple length");
      }

      const accessoryId = spec.id ?? ctx.id("acc");
      return {
        mode: "accessory" as const,
        id: accessoryId,
        segmentId: seg.id,
        atMm,
        family: familyId,
        params,
      };
    });

    if (resolved.mode === "inline_part") {
      for (const cmd of resolved.commands) ctx.editSteps(cmd);
      return {
        id: resolved.id,
        segmentId: resolved.segmentId,
        atMm: resolved.atMm,
        mode: "inline_part",
        partTypeId: resolved.partTypeId,
      };
    }

    ctx.edit({
      type: "place_run_accessory",
      accessoryId: resolved.id,
      segmentId: resolved.segmentId,
      atMm: resolved.atMm,
      family: resolved.family,
      ...(Object.keys(resolved.params).length > 0 ? { params: resolved.params } : {}),
    });

    return {
      id: resolved.id,
      segmentId: resolved.segmentId,
      atMm: resolved.atMm,
      mode: "accessory",
      family: resolved.family,
    };
  },

  /**
   * Runs the `plumbing.cleanouts` spacing & direction-change proposer on horizontal
   * drain piping (upper end, >45° turns, every `spacing` ft, sewer connection) and
   * optionally inserts every proposed cleanout in-line when `apply: true`.
   */
  proposeCleanouts(ctx: ScriptContext, spec: ProposeCleanoutsSpec = {}): ProposeCleanoutsResult {
    // The project's code edition decides which spots are required (#1303): read it, as the model check does,
    // so a proposal never answers a different code than the check.
    projectCodeSettings(ctx, "plumbing.proposeCleanouts");
    const { segmentIds, units } = onWorking(ctx, "plumbing.proposeCleanouts", (m) => {
      const units = unitSystemOf(m);
      if (spec.segments && spec.segments.length > 0) return { segmentIds: [...spec.segments], units };
      const sysId = spec.system ? resolvePipeSystem(m, spec.system).id : null;
      const horizontalDrains = elementsOfKind(m.elements, "run_segment")
        .filter((s) => {
          if (s.domain !== "pipe") return false;
          if (sysId && s.systemId !== sysId) return false;
          const sys = m.elements[s.systemId];
          if (sys?.kind !== "mep_system" || serviceOf(sys.systemKind) !== "drainage") return false;
          // IPC 708 is for sanitary and grease waste drains: a whole-model proposal leaves condensate and storm out,
          // as the check does. Naming another drainage system still proposes nothing on it, with a note.
          if (!sysId && sys.systemKind !== "sanitary" && sys.systemKind !== "grease_waste") return false;
          const d = sub3(s.end, s.start);
          return Math.hypot(d.x, d.y) >= Math.abs(d.z);
        })
        .map((s) => s.id);
      if (horizontalDrains.length === 0) {
        throw new ScriptRunError(
          spec.system
            ? `No horizontal drainage pipe segments found on system "${spec.system}".`
            : "No horizontal drainage pipe segments found in the working model; pass `segments` or route a drain first.",
        );
      }
      return { segmentIds: horizontalDrains, units };
    });

    const spacingFt = spec.spacing !== undefined ? lengthFt(spec.spacing, "Cleanout spacing") : undefined;
    const answer = ctx.propose("plumbing.cleanouts", {
      typeId: "builtin:plumbing-cleanout-inline@1",
      roomIds: segmentIds,
      ...(spacingFt !== undefined ? { options: { spacingFt } } : {}),
    });

    const spots: CleanoutProposalSpot[] = answer.ghosts.map((g) => {
      const rec = g as unknown as Record<string, unknown>;
      return {
        key: g.key,
        segmentId: typeof rec.segmentId === "string" ? rec.segmentId : g.roomId,
        atMm: typeof rec.atMm === "number" ? rec.atMm : 0,
        spot: typeof rec.spot === "string" ? rec.spot : "spacing",
        typeId: g.typeId,
        reason: g.reason,
      };
    });

    const placedIds: string[] = [];
    const applyNotes: string[] = [...answer.notes];
    let applied = false;

    if (spec.apply === true && answer.ghosts.length > 0) {
      // Apply from far end back per segment so earlier cuts don't shift later station coordinates.
      const ordered = [...answer.ghosts].sort((a, b) => {
        const ra = a as unknown as Record<string, unknown>;
        const rb = b as unknown as Record<string, unknown>;
        const segA = typeof ra.segmentId === "string" ? ra.segmentId : a.roomId;
        const segB = typeof rb.segmentId === "string" ? rb.segmentId : b.roomId;
        if (segA !== segB) return segA.localeCompare(segB);
        const atA = typeof ra.atMm === "number" ? ra.atMm : 0;
        const atB = typeof rb.atMm === "number" ? rb.atMm : 0;
        return atB - atA;
      });

      const prefix = spec.idPrefix ?? ctx.id("co");
      for (const [idx, g] of ordered.entries()) {
        const rec = g as unknown as Record<string, unknown>;
        const segId = typeof rec.segmentId === "string" ? rec.segmentId : g.roomId;
        const atMm = typeof rec.atMm === "number" ? rec.atMm : 0;
        const partType = rec.partType as PartTypeDefinition | undefined;
        const itemPrefix = `${prefix}-${idx + 1}`;
        // Skip if an existing cleanout (or one placed earlier in this loop) is already within 600 mm clearance.
        const overlapCheck = onWorking(ctx, "plumbing.proposeCleanouts:clearance", (m) => {
          const clearanceMm = 600;
          if (hasExistingCleanoutNear(m, segId, atMm, clearanceMm)) return { skip: `existing cleanout within ${lengthText(clearanceMm, units)} clearance` };
          const seg = m.elements[segId];
          if (seg?.kind !== "run_segment") return { skip: `segment ${segId} no longer exists` as const };
          const pinned = m.elements[g.typeId]?.kind === "part_type";
          const fallbackDef = pinned ? undefined : (partType ?? builtinPartType(g.typeId)?.definition);
          const rawPlan = insertPartOnRun(m, {
            runId: asElementId(segId),
            atMm,
            partDefinitionId: g.typeId,
            ...(fallbackDef ? { partType: fallbackDef } : {}),
            idPrefix: itemPrefix,
          });
          // Dry-run the multi-step inline insertion plan against the working model so a late step
          // refusal (e.g. `drag_run` blocked by a fixture connection) never leaves a partial edit
          // and cleanly falls back to `place_run_accessory`.
          let plan: typeof rawPlan = rawPlan;
          if (!("refused" in rawPlan)) {
            let trial = m;
            for (const cmd of rawPlan) {
              const stepsToTest = cmd.type === "batch_edits" ? cmd.commands : [cmd];
              for (const step of stepsToTest) {
                const res = executeCommand(trial, step);
                if (!res.ok) {
                  plan = { refused: res.error.message };
                  break;
                }
                trial = res.model;
              }
              if ("refused" in plan) break;
            }
          }
          // Check whether any existing hosted fitting on this segment sits within 400 mm of `atMm` before allowing fallback accessory placement.
          const localPt = add3(seg.start, scale3(segmentAxis(seg), atMm));
          const nearHostedFitting = (seg.branches ?? []).some((bId) => {
            const f = m.elements[bId];
            return f?.kind === "run_fitting" && len3(sub3(f.position, localPt)) < 400;
          });
          return { skip: null, plan, nearHostedFitting };
        });
        if (overlapCheck.skip !== null) {
          applyNotes.push(`Skipped cleanout on ${segId} at ${lengthText(atMm, units)}: ${overlapCheck.skip}.`);
          continue;
        }
        const plan = overlapCheck.plan;
        if ("refused" in plan) {
          if (overlapCheck.nearHostedFitting) {
            applyNotes.push(`Skipped cleanout on ${segId} at ${lengthText(atMm, units)}: ${plan.refused} (fitting nearby).`);
            continue;
          }
          // Graceful fallback to hosted wye cleanout accessory when clear of existing cleanouts/fittings
          const accId = `${itemPrefix}-acc`;
          try {
            ctx.edit({
              type: "place_run_accessory",
              accessoryId: accId,
              segmentId: segId,
              atMm,
              family: "dwv.cleanout_wye",
            });
            placedIds.push(accId);
          } catch (err) {
            if (!(err instanceof ScriptRunError)) throw err;
            applyNotes.push(`Skipped cleanout on ${segId} at ${lengthText(atMm, units)}: ${err.message}`);
          }
        } else {
          for (const cmd of plan) ctx.editSteps(cmd);
          placedIds.push(`${itemPrefix}-part`);
        }
      }
      applied = placedIds.length > 0;
    }

    return {
      ghosts: answer.ghosts,
      spots,
      summary: answer.summary,
      passes: answer.passes,
      notes: applyNotes,
      applied,
      placedIds,
    };
  },

  /**
   * Moves a whole stack in plan in one undo step: the vertical pipe on every
   * level, the vent continuing above it, every takeoff and every open stub.
   * `stack` is any one piece of it, the route that drew it, or a named stack's
   * id, number or name. The lateral from its foot keeps its slope and its
   * takeoff follows the building drain's fall; the vertical piece at the foot
   * takes up the change in height. A lateral of several legs takes up the
   * move in the legs that run the way the stack moves, each on its own slope,
   * and its takeoff stays. Branches that go on to fixtures follow by
   * the kernel's move rules, which refuse with the reason when one cannot.
   * Reads: `run_segment`, `run_fitting`, `part` (and `vertical_run` to find a
   * stack by its number or name).
   */
  moveStack(ctx: ScriptContext, spec: MoveStackSpec): MovedRiser {
    assertKnownOptions(spec, MOVE_STACK_OPTIONS, "plumbing.moveStack");
    const { stack, ...where } = spec;
    if (typeof stack !== "string") return routes.moveRiser(ctx, { riser: stack, ...where });
    const pipeId = onWorking(ctx, "plumbing.moveStack", (m) => {
      const direct = m.elements[stack];
      if (direct?.kind === "run_segment" || direct?.kind === "run_fitting") return stack;
      const named = (el: unknown): string | null => {
        const pipe = Reflect.get(el as object, "pipeId");
        return Reflect.get(el as object, "kind") === "vertical_run" && typeof pipe === "string" ? pipe : null;
      };
      if (direct) return named(direct);
      const wanted = stack.trim().toLowerCase();
      const matches = Object.values(m.elements).filter((el) => named(el) !== null && [Reflect.get(el, "number"), Reflect.get(el, "name")].some((v) => typeof v === "string" && v.trim().toLowerCase() === wanted));
      if (matches.length > 1) throw new ScriptRunError(`plumbing.moveStack found ${matches.length} stacks called "${stack}". Name the one to move by its id or by one of its pipes.`);
      return matches[0] ? named(matches[0]) : null;
    });
    if (!pipeId) {
      throw new ScriptRunError(
        `plumbing.moveStack found no stack "${stack}". Give one of its pipes' ids, or a named stack's id, number or name, and make sure \`run_segment\`, \`run_fitting\` and \`vertical_run\` are in \`reads.kinds\`.`,
      );
    }
    return routes.moveRiser(ctx, { riser: pipeId, ...where });
  },

  /**
   * Manages vertical plumbing stacks: name/create stacks (`name_stacks`), edit or
   * re-assign a stack's number/name/systemCode/serves/pipe (`edit_stack`), delete stack
   * names (`delete_stacks`), set base-of-stack clearance checks (`set_stack_checks`),
   * or list stacks via `bim_plumbing_catalog`.
   */
  manageStack(ctx: ScriptContext, spec: ManageStackSpec): ManageStackResult {
    switch (spec.action) {
      case "list": {
        const catalog = ctx.read<{ readonly stacks?: readonly unknown[] }>("bim_plumbing_catalog", {});
        return { action: "list", stacks: catalog.stacks ?? [] };
      }
      case "name":
      case "create": {
        const entries: readonly StackEntrySpec[] = "stacks" in spec ? spec.stacks : [spec];
        if (entries.length === 0) throw new ScriptRunError("plumbing.manageStack requires at least one stack entry.");
        const stacks = entries.map((s) => ({
          stackId: s.stackId ?? ctx.id("stack"),
          pipeId: s.pipeId,
          ...(s.number !== undefined ? { number: s.number } : {}),
          ...(s.name !== undefined ? { name: s.name } : {}),
          ...(s.systemCode !== undefined ? { systemCode: s.systemCode } : {}),
          ...(s.serves !== undefined ? { serves: s.serves } : {}),
        }));
        ctx.edit({ type: "name_stacks", stacks } as PackCommand);
        return { action: spec.action, stackIds: stacks.map((s) => s.stackId) };
      }
      case "edit":
      case "assign": {
        ctx.edit({
          type: "edit_stack",
          stackId: spec.stackId,
          ...(spec.number !== undefined ? { number: spec.number } : {}),
          ...(spec.name !== undefined ? { name: spec.name } : {}),
          ...(spec.systemCode !== undefined ? { systemCode: spec.systemCode } : {}),
          ...(spec.serves !== undefined ? { serves: spec.serves } : {}),
          ...(spec.pipeId !== undefined ? { pipeId: spec.pipeId } : {}),
        } as PackCommand);
        return { action: spec.action, stackIds: [spec.stackId] };
      }
      case "delete":
      case "remove": {
        const ids = typeof spec.stackIds === "string" ? [spec.stackIds] : [...spec.stackIds];
        if (ids.length === 0) throw new ScriptRunError("plumbing.manageStack delete requires at least one stackId.");
        ctx.edit({ type: "delete_stacks", stackIds: ids } as PackCommand);
        return { action: spec.action, stackIds: ids };
      }
      case "checks": {
        ctx.edit({ type: "set_stack_checks", baseClearanceDiameters: spec.baseClearanceDiameters } as PackCommand);
        return { action: "checks", baseClearanceDiameters: spec.baseClearanceDiameters };
      }
    }
  },

  /**
   * Configures the project's pipe insulation schedule (`save_catalog_entry` type
   * `"plumbing_settings"`) using typed size & thickness units, and optionally applies
   * the schedule to routed pipe systems via `set_pipe_insulation`.
   */
  setInsulationSchedule(ctx: ScriptContext, spec: SetInsulationScheduleSpec): SetInsulationScheduleResult {
    if (!spec || !Array.isArray(spec.rows) || spec.rows.length === 0) {
      throw new ScriptRunError(
        'plumbing.setInsulationSchedule requires a non-empty `rows` array, e.g. { rows: [{ systemKinds: ["domestic_hot_water"], belowNominal: units.in(1.5), thickness: units.in(1), material: "fiberglass" }], source: "IECC 2021" }.',
      );
    }
    for (const [idx, row] of spec.rows.entries()) {
      if (!row || !Array.isArray(row.systemKinds) || row.systemKinds.length === 0) {
        throw new ScriptRunError(`plumbing.setInsulationSchedule: rows[${idx}].systemKinds must be a non-empty array of pipe system kinds.`);
      }
      if (row.belowNominal === undefined || row.belowNominal === null) {
        throw new ScriptRunError(`plumbing.setInsulationSchedule: rows[${idx}].belowNominal is required (e.g. units.in(1.5) or 1.5).`);
      }
      if (row.thickness === undefined || row.thickness === null) {
        throw new ScriptRunError(`plumbing.setInsulationSchedule: rows[${idx}].thickness is required (e.g. units.in(1) or 1).`);
      }
    }

    const existing = onWorking(ctx, "plumbing.setInsulationSchedule", (m) => readProjectPlumbingSettingsEntry(m));

    const pipeInsulation = spec.rows.map((r) => ({
      systemKinds: [...r.systemKinds],
      belowNominalIn: lengthIn(r.belowNominal, "Pipe insulation band belowNominal"),
      thicknessIn: lengthIn(r.thickness, "Pipe insulation thickness"),
      ...(r.material ? { material: r.material } : {}),
    }));

    const entry: Record<string, unknown> = {
      ...(existing ?? {}),
      type: "plumbing_settings",
      name: "Project",
      sizingMode: spec.sizingMode ?? (existing?.sizingMode as PipeSizingMode | undefined) ?? "check",
      ...(spec.buildingType ?? existing?.buildingType ? { buildingType: spec.buildingType ?? existing?.buildingType } : {}),
      ...(spec.demandCurve ?? existing?.demandCurve ? { demandCurve: spec.demandCurve ?? existing?.demandCurve } : {}),
      pipeInsulation,
      ...(spec.source ? { pipeInsulationSource: spec.source } : {}),
    };

    ctx.edit({
      type: "save_catalog_entry",
      entry: entry as Extract<Command, { type: "save_catalog_entry" }>["entry"],
    });

    const appliedSystems: Array<{ readonly systemId: string; readonly updatedSegments: number }> = [];
    if (spec.applyToSystems) {
      const plans = onWorking(ctx, "plumbing.setInsulationSchedule:apply", (m) => {
        const targetSystems =
          spec.applyToSystems === true
            ? elementsOfKind(m.elements, "mep_system").filter((s) => s.domain === "pipe")
            : spec.applyToSystems
              ? spec.applyToSystems.map((ref) => resolvePipeSystem(m, ref))
              : [];

        const out: Array<{ systemId: string; systemName: string; pieces: Array<{ segmentId: string; insulation: RunInsulation | null }> }> = [];
        for (const sys of targetSystems) {
          const matchingRows = pipeInsulation
            .filter((r) => r.systemKinds.includes(sys.systemKind))
            .sort((a, b) => a.belowNominalIn - b.belowNominalIn);
          if (matchingRows.length === 0) continue;
          const pieces: Array<{ segmentId: string; insulation: RunInsulation | null }> = [];
          for (const seg of elementsOfKind(m.elements, "run_segment")) {
            if (seg.systemId !== sys.id || seg.size.shape !== "pipe") continue;
            const nomIn = nominalInOf(seg.size);
            const row = matchingRows.find((r) => nomIn < r.belowNominalIn - 1e-9);
            if (!row) continue;
            const ins: RunInsulation | null =
              row.thicknessIn > 0
                ? {
                    kind: "wrap",
                    thicknessMm: Math.round(row.thicknessIn * MM_PER_IN * 1000) / 1000,
                    ...(row.material ? { material: row.material } : {}),
                  }
                : null;
            pieces.push({ segmentId: seg.id, insulation: ins });
          }
          if (pieces.length > 0) out.push({ systemId: sys.id, systemName: sys.name, pieces });
        }
        return out;
      });

      for (const plan of plans) {
        ctx.edit({
          type: "set_pipe_insulation",
          systemId: plan.systemId,
          label: `Apply pipe insulation schedule to ${plan.systemName}`.slice(0, 160),
          pieces: plan.pieces,
        } as Command);
        appliedSystems.push({ systemId: plan.systemId, updatedSegments: plan.pieces.length });
      }
    }

    return {
      saved: true,
      rowCount: pipeInsulation.length,
      source: spec.source ?? null,
      appliedSystems,
    };
  },

  /**
   * Runs `plumbing.gas_system` (IFGC 402.4 zone-by-zone sizing & pressure drops) on a
   * fuel gas system and returns a clean typed readout of total MBH, pressure zones,
   * segment size proposals, and code findings.
   */
  gasReport(ctx: ScriptContext, systemRef: string, opts: GasReportOptions = {}): GasSystemReport {
    const sys = onWorking(ctx, "plumbing.gasReport", (m) => resolvePipeSystem(m, systemRef));
    const res = ctx.calc({
      calc: "plumbing.gas_system",
      inputs: {
        system_id: sys.id,
        ...(opts.method ? { method: opts.method } : {}),
        ...(opts.elementId ? { element_id: opts.elementId } : {}),
      },
      ...codeEditions(opts),
    });

    if (!res.ok) {
      return {
        ok: false,
        systemId: sys.id,
        systemName: sys.name,
        method: opts.method ?? null,
        totalMbh: null,
        zones: [],
        proposals: [],
        findings: [],
        issues: [{ severity: "error", message: res.reason }],
        values: [],
        detail: null,
        reason: res.reason,
      };
    }

    const detailRec = asRecord(res.run.detail);
    return {
      ok: res.run.issues.every((i) => i.severity !== "error") || detailRec !== null,
      systemId: sys.id,
      systemName: sys.name,
      method: typeof detailRec?.method === "string" ? detailRec.method : (opts.method ?? null),
      totalMbh: typeof detailRec?.totalMbh === "number" ? detailRec.totalMbh : null,
      zones: Array.isArray(detailRec?.zones) ? detailRec.zones : [],
      proposals: parseProposalsFromDetail(res.run.detail),
      findings: parseFindingsFromDetail(res.run.detail),
      issues: res.run.issues.map((i) => ({ severity: i.severity, message: i.message })),
      values: res.run.values.map((v) => ({ key: v.key, label: v.label, value: v.value, unit: v.unit })),
      detail: res.run.detail,
    };
  },

  /**
   * Runs `plumbing.size_system`, `plumbing.pipe_system`, and (when supply pressure &
   * fixture head data are available) `plumbing.pressure_report` on a domestic water
   * system, returning a unified typed summary of WSFU, design GPM, critical fixture
   * pressure, allowable friction, pipe proposals, and findings.
   */
  waterReport(ctx: ScriptContext, systemRef: string, opts: WaterReportOptions = {}): WaterSystemReport {
    const sys = onWorking(ctx, "plumbing.waterReport", (m) => resolvePipeSystem(m, systemRef));

    const sizing = ctx.calc({
      calc: "plumbing.size_system",
      inputs: { system_id: sys.id },
      ...codeEditions(opts),
    });

    const hydraulics = ctx.calc({
      calc: "plumbing.pipe_system",
      inputs: {
        system_id: sys.id,
        ...(opts.elementId ? { element_id: opts.elementId } : {}),
      },
    });

    const sizingDetail = sizing.ok ? asRecord(sizing.run.detail) : null;
    const hydDetail = hydraulics.ok ? asRecord(hydraulics.run.detail) : null;
    const designPoint = asRecord(sizingDetail?.designPoint);
    const curveRec = asRecord(sizingDetail?.curve);
    const criticalRec = asRecord(hydDetail?.critical);

    const totalWsfu =
      designPoint && typeof designPoint.wsfu === "number" && designPoint.wsfu > 0
        ? designPoint.wsfu
        : typeof sizingDetail?.totalLoad === "number" && sizingDetail.totalLoad > 0
          ? sizingDetail.totalLoad
          : typeof hydDetail?.totalFixtureUnits === "number" && hydDetail.totalFixtureUnits > 0
            ? hydDetail.totalFixtureUnits
            : typeof hydDetail?.totalFixtureUnits === "number"
              ? hydDetail.totalFixtureUnits
              : typeof sizingDetail?.totalLoad === "number"
                ? sizingDetail.totalLoad
                : null;
    const designGpm =
      designPoint && typeof designPoint.gpm === "number"
        ? designPoint.gpm
        : typeof hydDetail?.peakGpm === "number"
          ? hydDetail.peakGpm
          : null;
    const developedLengthFt = typeof sizingDetail?.developedLengthFt === "number" ? sizingDetail.developedLengthFt : null;

    // Optionally run plumbing.pressure_report when explicit pressure inputs or system supply pressure exist
    let pressureReport: WaterSystemReport["pressureReport"] = null;
    const supplyPsi = opts.pressure?.supplyPsi ?? sys.design?.pipe?.supplyPressurePsi;
    if (opts.pressure || supplyPsi !== undefined) {
      const p = opts.pressure;
      const effSupply = supplyPsi ?? 50;
      const highestFt = p?.highestFixtureHeight !== undefined ? lengthFt(p.highestFixtureHeight, "Highest fixture height") : 0;
      const devFt = p?.developedLength !== undefined ? lengthFt(p.developedLength, "Developed length") : (developedLengthFt ?? undefined);
      const pr = ctx.calc({
        calc: "plumbing.pressure_report",
        inputs: {
          supply: { kind: p?.supplyKind ?? "design_minimum", psi: effSupply },
          ...(p?.meterLossPsi !== undefined ? { meter_loss_psi: p.meterLossPsi } : {}),
          ...(p?.backflowLossPsi !== undefined ? { backflow_loss_psi: p.backflowLossPsi } : {}),
          ...(p?.backflowDevice ? { backflow_device: p.backflowDevice } : {}),
          ...(p?.tapLossPsi !== undefined ? { tap_loss_psi: p.tapLossPsi } : {}),
          ...(p?.prvLossPsi !== undefined ? { prv_loss_psi: p.prvLossPsi } : {}),
          ...(p?.otherLosses ? { other_losses: [...p.otherLosses] } : {}),
          highest_fixture_height_ft: highestFt,
          ...(p?.staticHeadPsiPerFt !== undefined ? { static_head_psi_per_ft: p.staticHeadPsiPerFt } : {}),
          ...(p?.criticalFixture ? { critical_fixture: p.criticalFixture } : {}),
          critical_fixture_psi: p?.criticalFixturePsi ?? sys.design?.pipe?.minFixturePressurePsi ?? 15,
          ...(devFt !== undefined && devFt > 0 ? { developed_length_ft: devFt } : {}),
          ...(totalWsfu !== null ? { total_wsfu: totalWsfu } : {}),
          ...(designGpm !== null ? { design_gpm: designGpm } : {}),
        },
        ...codeEditions(opts),
      });
      if (pr.ok) {
        const prDetail = asRecord(pr.run.detail);
        pressureReport = {
          ok: pr.run.issues.every((i) => i.severity !== "error"),
          availablePsi: typeof prDetail?.availablePsi === "number" ? prDetail.availablePsi : null,
          allowablePsiPer100Ft: typeof prDetail?.allowablePsiPer100Ft === "number" ? prDetail.allowablePsiPer100Ft : null,
          values: pr.run.values.map((v) => ({ key: v.key, label: v.label, value: v.value, unit: v.unit })),
          issues: pr.run.issues.map((i) => ({ severity: i.severity, message: i.message })),
        };
      }
    }

    const issues: WaterSystemReport["issues"] = [
      ...(sizing.ok ? sizing.run.issues.map((i) => ({ severity: i.severity, message: i.message, elementIds: i.elementIds ?? [] })) : [{ severity: "error", message: sizing.reason, elementIds: [] }]),
      ...(hydraulics.ok ? hydraulics.run.issues.map((i) => ({ severity: i.severity, message: i.message, elementIds: i.elementIds ?? [] })) : [{ severity: "error", message: hydraulics.reason, elementIds: [] }]),
    ];

    const hydMethodRec = asRecord(hydDetail?.method);
    return {
      ok: (sizing.ok || hydraulics.ok) && issues.every((i) => i.severity !== "error"),
      systemId: sys.id,
      systemName: sys.name,
      totalWsfu,
      designGpm,
      curve:
        typeof curveRec?.label === "string"
          ? curveRec.label
          : typeof hydMethodRec?.demandCurveLabel === "string"
            ? hydMethodRec.demandCurveLabel
            : typeof curveRec?.id === "string"
              ? curveRec.id
              : typeof hydMethodRec?.demandCurve === "string"
                ? hydMethodRec.demandCurve
                : null,
      availablePsi:
        typeof sizingDetail?.availablePsi === "number"
          ? sizingDetail.availablePsi
          : (pressureReport?.availablePsi ?? null),
      allowablePsiPer100Ft:
        typeof sizingDetail?.allowablePsiPer100Ft === "number"
          ? sizingDetail.allowablePsiPer100Ft
          : (pressureReport?.allowablePsiPer100Ft ?? null),
      developedLengthFt,
      criticalFixture: typeof criticalRec?.label === "string" ? criticalRec.label : null,
      criticalPressurePsi: typeof criticalRec?.pressure === "number" ? criticalRec.pressure : null,
      hydraulicsPass: typeof hydDetail?.pass === "boolean" ? hydDetail.pass : null,
      proposals: sizing.ok ? parseProposalsFromDetail(sizing.run.detail) : [],
      findings: sizing.ok ? parseFindingsFromDetail(sizing.run.detail) : [],
      pressureReport,
      issues,
      sizingRaw: sizing,
      hydraulicsRaw: hydraulics,
    };
  },

  /**
   * Returns the active plumbing code rule thresholds in effect for this model
   * (merging any `plumbing_settings.codeRules` project/jurisdiction overrides over
   * IPC 2021 / ASPE defaults: cleanout spacing & turn limits, wet/circuit/island/stack
   * venting limits, trap to vent distances (Table 909.1), dry vent rise, air admittance
   * valve limits, water velocity & PRV caps, and minimum drain slopes).
   */
  getCodeRules(ctx: ScriptContext): PlumbingCodeRulesResolved {
    const existing = projectCodeSettings(ctx, "plumbing.getCodeRules");
    return resolveCodeRulesFromSettings(existing);
  },

  /**
   * Configures project/jurisdiction plumbing code rule thresholds on the
   * `plumbing_settings` catalog entry (`save_catalog_entry`) so non-IPC
   * jurisdictions (UPC, state amendments) or firm standards control cleanout
   * spacing/direction-change rules, wet/circuit/island/stack venting limits,
   * water velocity/PRV pressure caps, and drainage minimum slopes.
   */
  configureCodeRules(ctx: ScriptContext, spec: PlumbingCodeRulesSpec): PlumbingCodeRulesResolved {
    if (!spec || typeof spec !== "object") {
      throw new ScriptRunError("plumbing.configureCodeRules requires a configuration object (e.g. { codeBasis: 'UPC 2021', cleanouts: { maxDirectionChangeDeg: 135 } }).");
    }
    const existing = projectCodeSettings(ctx, "plumbing.configureCodeRules");
    const prevRules = spec.reset === true ? {} : (asRecord(existing?.codeRules) ?? {});
    const prevCo = asRecord(prevRules.cleanouts) ?? {};
    const prevVe = asRecord(prevRules.venting) ?? {};
    const prevWa = asRecord(prevRules.water) ?? {};
    const prevDr = asRecord(prevRules.drainage) ?? {};

    const nextCleanouts: Record<string, unknown> = {
      ...prevCo,
      ...(spec.cleanouts
        ? {
            ...(spec.cleanouts.maxSpacingFt !== undefined ? { maxSpacingFt: spec.cleanouts.maxSpacingFt } : {}),
            ...(spec.cleanouts.maxSpacingSmallDrainFt !== undefined ? { maxSpacingSmallDrainFt: spec.cleanouts.maxSpacingSmallDrainFt } : {}),
            ...(spec.cleanouts.spacingBySize !== undefined ? { spacingBySize: [...spec.cleanouts.spacingBySize] } : {}),
            ...(spec.cleanouts.maxDirectionChangeDeg !== undefined ? { maxDirectionChangeDeg: spec.cleanouts.maxDirectionChangeDeg } : {}),
            ...(spec.cleanouts.directionChangeRunFt !== undefined ? { directionChangeRunFt: spec.cleanouts.directionChangeRunFt } : {}),
            ...(spec.cleanouts.requireAtStackBase !== undefined ? { requireAtStackBase: spec.cleanouts.requireAtStackBase } : {}),
            ...(spec.cleanouts.requireAtUpperEnd !== undefined ? { requireAtUpperEnd: spec.cleanouts.requireAtUpperEnd } : {}),
            ...(spec.cleanouts.requireAtBuildingExit !== undefined ? { requireAtBuildingExit: spec.cleanouts.requireAtBuildingExit } : {}),
            ...(spec.cleanouts.creditEquivalents !== undefined ? { creditEquivalents: spec.cleanouts.creditEquivalents } : {}),
            ...(spec.cleanouts.existingClearanceFt !== undefined ? { existingClearanceFt: spec.cleanouts.existingClearanceFt } : {}),
          }
        : {}),
    };
    const nextVenting: Record<string, unknown> = {
      ...prevVe,
      ...(spec.venting
        ? {
            ...(spec.venting.wetVentMaxDfuBySizeIn !== undefined
              ? {
                  wetVentMaxDfuBySizeIn: {
                    ...(asRecord(prevVe.wetVentMaxDfuBySizeIn) ?? {}),
                    ...spec.venting.wetVentMaxDfuBySizeIn,
                  },
                }
              : {}),
            ...(spec.venting.circuitVentMaxFixtures !== undefined ? { circuitVentMaxFixtures: spec.venting.circuitVentMaxFixtures } : {}),
            ...(spec.venting.circuitVentMinSizeIn !== undefined ? { circuitVentMinSizeIn: spec.venting.circuitVentMinSizeIn } : {}),
            ...(spec.venting.circuitVentRequireReliefVent !== undefined ? { circuitVentRequireReliefVent: spec.venting.circuitVentRequireReliefVent } : {}),
            ...(spec.venting.islandVentProhibitWaterCloset !== undefined ? { islandVentProhibitWaterCloset: spec.venting.islandVentProhibitWaterCloset } : {}),
            ...(spec.venting.islandVentRequireReturnVent !== undefined ? { islandVentRequireReturnVent: spec.venting.islandVentRequireReturnVent } : {}),
            ...(spec.venting.islandVentRequireCleanout !== undefined ? { islandVentRequireCleanout: spec.venting.islandVentRequireCleanout } : {}),
            ...(spec.venting.stackVentMaxStories !== undefined ? { stackVentMaxStories: spec.venting.stackVentMaxStories } : {}),
            ...(spec.venting.stackVentMaxDfu !== undefined ? { stackVentMaxDfu: spec.venting.stackVentMaxDfu } : {}),
            ...(spec.venting.trapToVentMaxFtByTrapIn !== undefined ? { trapToVentMaxFtByTrapIn: { ...spec.venting.trapToVentMaxFtByTrapIn } } : {}),
            ...Object.fromEntries([...VENTING_NUMBER_KEYS, ...VENTING_BOOLEAN_KEYS].flatMap((k) => (spec.venting?.[k] !== undefined ? [[k, spec.venting[k]]] : []))),
          }
        : {}),
    };
    const nextWater: Record<string, unknown> = {
      ...prevWa,
      ...(spec.water
        ? {
            ...(spec.water.maxColdVelocityFps !== undefined ? { maxColdVelocityFps: spec.water.maxColdVelocityFps } : {}),
            ...(spec.water.maxHotVelocityFps !== undefined ? { maxHotVelocityFps: spec.water.maxHotVelocityFps } : {}),
            ...(spec.water.maxDhwrVelocityFps !== undefined ? { maxDhwrVelocityFps: spec.water.maxDhwrVelocityFps } : {}),
            ...(spec.water.maxStaticPressurePsi !== undefined ? { maxStaticPressurePsi: spec.water.maxStaticPressurePsi } : {}),
          }
        : {}),
    };
    const nextDrainage: Record<string, unknown> = {
      ...prevDr,
      ...(spec.drainage
        ? {
            ...(spec.drainage.minSlopes !== undefined ? { minSlopes: [...spec.drainage.minSlopes] } : {}),
            ...(spec.drainage.vtrIntakeHorizClearanceFt !== undefined ? { vtrIntakeHorizClearanceFt: spec.drainage.vtrIntakeHorizClearanceFt } : {}),
            ...(spec.drainage.vtrIntakeVertClearanceFt !== undefined ? { vtrIntakeVertClearanceFt: spec.drainage.vtrIntakeVertClearanceFt } : {}),
          }
        : {}),
    };

    const nextCodeRules: Record<string, unknown> = {
      ...(spec.codeBasis !== undefined ? { codeBasis: spec.codeBasis } : typeof prevRules.codeBasis === "string" ? { codeBasis: prevRules.codeBasis } : {}),
      ...(Object.keys(nextCleanouts).length > 0 ? { cleanouts: nextCleanouts } : {}),
      ...(Object.keys(nextVenting).length > 0 ? { venting: nextVenting } : {}),
      ...(Object.keys(nextWater).length > 0 ? { water: nextWater } : {}),
      ...(Object.keys(nextDrainage).length > 0 ? { drainage: nextDrainage } : {}),
    };

    const baseEntry: Record<string, unknown> = { ...(existing ?? {}) };
    if (spec.reset === true) {
      delete baseEntry.codeRules;
      delete baseEntry.cleanoutSpacingFt;
      delete baseEntry.cleanoutSpacingBySize;
    }
    const entry: Record<string, unknown> = {
      ...baseEntry,
      type: "plumbing_settings",
      name: "Project",
      sizingMode: (baseEntry.sizingMode as PipeSizingMode | undefined) ?? "check",
      ...(Object.keys(nextCodeRules).length > 0 ? { codeRules: nextCodeRules } : {}),
    };

    ctx.edit({
      type: "save_catalog_entry",
      entry: entry as Extract<Command, { type: "save_catalog_entry" }>["entry"],
    });

    return resolveCodeRulesFromSettings(entry);
  },

  /**
   * Routes combustion exhaust (flue) and optional combustion-air intake from a
   * gas-fired appliance (water heater, boiler, furnace) to its roof or sidewall
   * termination point. Auto-detects flue/intake connectors when declared on the part,
   * or rises cleanly from the top of the equipment envelope.
   */
  connectCombustionVent(ctx: ScriptContext, spec: ConnectCombustionVentSpec): ConnectCombustionVentResult {
    const resolved = onWorking(ctx, "plumbing.connectCombustionVent", (m) => {
      const part = resolvePart(m, spec.equipment);
      const startLevelId = levelOf(ctx, spec.level);
      const targetLevelId = spec.toLevel ? levelOf(ctx, spec.toLevel) : startLevelId;
      const levelShiftMm = levelElevationMm(m, targetLevelId) - levelElevationMm(m, startLevelId);
      const top = equipmentTopPointMm(m, part);

      const exhaustConnId = findMatchingConnectorId(m, part, spec.exhaust?.connectorId, [
        /^flue$/i,
        /combustion[_ -]?exhaust/i,
        /exhaust/i,
        /vent/i,
      ]);
      const intakeSpec = spec.intake === true ? {} : spec.intake || undefined;
      const intakeConnId = intakeSpec
        ? findMatchingConnectorId(m, part, intakeSpec.connectorId, [
            /combustion[_ -]?air/i,
            /intake/i,
            /outdoor[_ -]?air/i,
          ])
        : null;

      const partTypeEl = m.elements[part.typeId];
      const exhaustResolved =
        exhaustConnId && partTypeEl?.kind === "part_type" ? partConnector(part, partTypeEl, exhaustConnId) ?? null : null;
      const intakeResolved =
        intakeConnId && partTypeEl?.kind === "part_type" ? partConnector(part, partTypeEl, intakeConnId) ?? null : null;
      const exhaustAnchor = exhaustResolved?.position ?? null;
      const intakeAnchor = intakeResolved?.position ?? null;
      const exhaustConnDomain: RunDomain | null =
        exhaustResolved?.connector.domain === "duct" || exhaustResolved?.connector.domain === "pipe"
          ? exhaustResolved.connector.domain
          : null;
      const intakeConnDomain: RunDomain | null =
        intakeResolved?.connector.domain === "duct" || intakeResolved?.connector.domain === "pipe"
          ? intakeResolved.connector.domain
          : null;
      return {
        partId: part.id,
        partName: part.mark || part.id,
        partPosition: { x: part.position.x, y: part.position.y },
        obstacles: equipmentObstaclesMm(m, part, startLevelId),
        minStraightMm: m.settings.minStraightMm,
        startLevelId,
        levelShiftMm,
        top,
        exhaustConnId,
        exhaustAnchor,
        exhaustConnDomain,
        intakeSpec,
        intakeConnId,
        intakeAnchor,
        intakeConnDomain,
      };
    });

    // The side a collar-less intake starts on: from the flue's termination toward the intake's (+X when they coincide).
    // A collar-less exhaust that has to leave the top, with its termination straight above, starts on the other side.
    const intakeSide = ((): { x: number; y: number } => {
      const b = resolved.intakeSpec;
      const dx = b?.termination
        ? lengthMm(b.termination.x, "Termination x") - lengthMm(spec.termination.x, "Termination x")
        : lengthMm(b?.offset?.x ?? { kind: "length", value: (2 * MM_PER_FT) / 1000 }, "Intake offset x");
      const dy = b?.termination
        ? lengthMm(b.termination.y, "Termination y") - lengthMm(spec.termination.y, "Termination y")
        : lengthMm(b?.offset?.y ?? { kind: "length", value: 0 }, "Intake offset y");
      const d = Math.hypot(dx, dy);
      return d > 1 ? { x: dx / d, y: dy / d } : { x: 1, y: 0 };
    })();

    // The flue's level legs (plan ends, height above the level, radius), so the intake's can keep off them.
    const flueLevels: { readonly a: { x: number; y: number }; readonly b: { x: number; y: number }; readonly zMm: number; readonly radiusMm: number }[] = [];

    const routeBranch = (
      branch: CombustionVentBranchSpec | undefined,
      isIntake: boolean,
      connId: string | null,
      anchorPt: { x: number; y: number; z: number } | null,
      connDomain: RunDomain | null,
    ): RouteHandle => {
      const domain = branch?.domain ?? connDomain ?? (isIntake ? "duct" : "pipe");
      const dia = branch?.diameter ?? { kind: "length", value: (4 * MM_PER_IN) / 1000 };
      const size: RunSize =
        branch?.size ??
        (domain === "duct" ? routes.round(dia) : routes.pipe(dia, branch?.material ?? "pvc"));
      const system =
        branch?.system ??
        (isIntake
          ? domain === "duct"
            ? { id: "comb-air-1", kind: "outside_air" as SystemKind, name: "Combustion Air Intake" }
            : { id: "comb-air-1", kind: "vent" as SystemKind, name: "Combustion Air Intake" }
          : domain === "duct"
            ? { id: "flue-1", kind: "exhaust_air" as SystemKind, name: "Combustion Exhaust (Flue)" }
            : { id: "flue-1", kind: "vent" as SystemKind, name: "Combustion Exhaust (Flue)" });
      const systemKind: SystemKind = system.kind ?? (domain === "duct" ? (isIntake ? "outside_air" : "exhaust_air") : "vent");
      const minimumLegMm = () => onWorking(ctx, "plumbing.connectCombustionVent", (m) => {
        const el = m.elements[system.id];
        const sys: MepSystem = el?.kind === "mep_system" ? el : {
          id: asElementId(system.id), kind: "mep_system", version: 0, authoredRev: {},
          partition: { level: "", zone: "Z1", discipline: "mechanical" },
          name: system.name ?? system.id, systemKind, domain, entryId: asElementId(""),
        };
        return minLevelLegMm(sys, domain, size, resolved.minStraightMm);
      });

      const termBase = branch?.termination ?? spec.termination;
      const offX = isIntake && !branch?.termination ? lengthMm(branch?.offset?.x ?? { kind: "length", value: (2 * MM_PER_FT) / 1000 }, "Intake offset x") : 0;
      const offY = isIntake && !branch?.termination ? lengthMm(branch?.offset?.y ?? { kind: "length", value: 0 }, "Intake offset y") : 0;
      const termX = measureMm(lengthMm(termBase.x, "Termination x") + offX);
      const termY = measureMm(lengthMm(termBase.y, "Termination y") + offY);
      const termAboveTargetMm = termBase.height ? lengthMm(termBase.height, "Termination height") : (spec.toLevel ? 2 * MM_PER_FT : 10 * MM_PER_FT);
      const termHeight = measureMm(resolved.levelShiftMm + termAboveTargetMm);

      const which = isIntake ? "intake" : "exhaust";
      if (branch?.start && connId) {
        throw new ScriptRunError(
          `plumbing.connectCombustionVent: ${resolved.partName} has an ${which} connector "${connId}", so the ${which} starts there. Remove ${which}.start.`,
        );
      }
      const startZMm = anchorPt ? anchorPt.z : branch?.start?.height ? lengthMm(branch.start.height, `${which}.start height`) : resolved.top.zAboveLevel;
      let horizHeight = branch?.height ?? measureMm(Math.max(startZMm + 600, resolved.top.zAboveLevel + 600));
      const termXMm = lengthMm(termX, "Termination x");
      const termYMm = lengthMm(termY, "Termination y");
      const termZMm = lengthMm(termHeight, "Termination height");
      const radiusMm = runRadiusMm(size);
      // Where the level run heads after the rise: the first of `points`, else the termination.
      const firstPoint = branch?.points?.[0];
      const target = firstPoint ? { x: lengthMm(firstPoint.x, `${which}.points[0] x`), y: lengthMm(firstPoint.y, `${which}.points[0] y`) } : { x: termXMm, y: termYMm };
      let startXMm = anchorPt?.x ?? resolved.top.x;
      let startYMm = anchorPt?.y ?? resolved.top.y;
      if (!anchorPt && branch?.start) {
        startXMm = lengthMm(branch.start.x, `${which}.start x`);
        startYMm = lengthMm(branch.start.y, `${which}.start y`);
      } else if (!anchorPt) {
        // No collar: an intake starts beside the equipment, on the side it terminates (+X by default). An exhaust keeps the
        // top unless a clearance zone (the top clearance to combustibles) covers its riser there; then it starts beside the
        // equipment toward its termination, so its run keeps the plan line it had from the top (away from the intake when
        // the termination is straight above). Either way the open end clears the body and every zone it passes, and sits
        // where its level run is either gone or at least the shortest straight piece long.
        if (isIntake || zoneCoversRiserMm(resolved.top, resolved.obstacles, radiusMm, startZMm, lengthMm(horizHeight, `${which} height`))) {
          const ex = termXMm - resolved.partPosition.x;
          const ey = termYMm - resolved.partPosition.y;
          const toTerm = Math.hypot(ex, ey);
          const dir = isIntake ? intakeSide : toTerm > 1 ? { x: ex / toTerm, y: ey / toTerm } : { x: -intakeSide.x, y: -intakeSide.y };
          const minLeg = minimumLegMm();
          const place = (): void => {
            const beside = besideEquipmentMm(resolved.partPosition, dir, resolved.obstacles, radiusMm, startZMm, lengthMm(horizHeight, `${which} height`));
            const start = clearOfShortLegMm(beside, dir, target, minLeg);
            startXMm = start.x;
            startYMm = start.y;
          };
          place();
          // An intake's level run on the flue's own line, at the flue's height, would run inside it: lift it above (or drop it below) by both radii and a gap.
          if (isIntake && flueLevels.length > 0 && !branch?.height && !firstPoint) {
            const atMm = lengthMm(horizHeight, "Intake height");
            const beside = { x: startXMm, y: startYMm };
            const crossings = flueLevels.flatMap((flue) => {
              const gap = flue.radiusMm + radiusMm + INTAKE_GAP_MM;
              return segmentGapMm(beside, target, flue.a, flue.b) < gap ? [{ z: flue.zMm, gap }] : [];
            });
            const clear = (z: number) => crossings.every((flue) => Math.abs(z - flue.z) >= flue.gap);
            if (!clear(atMm)) {
              const fits = (z: number) => z - startZMm >= resolved.minStraightMm && (Math.abs(termZMm - z) <= 10 || Math.abs(termZMm - z) >= resolved.minStraightMm);
              const next = crossings.flatMap(({ z, gap }) => [z + gap, z - gap]).find((z) => fits(z) && clear(z));
              if (next !== undefined) {
                horizHeight = measureMm(next);
                place();
              }
            }
          }
        }
      }
      const startX = measureMm(startXMm);
      const startY = measureMm(startYMm);
      // No level run when the run heads straight up from its start (the start is under its termination).
      const levelDistance = Math.hypot(target.x - startXMm, target.y - startYMm);
      const levelRun = levelDistance > 10;
      const headerZMm = lengthMm(horizHeight, "Header height");

      const pts: RoutePoint[] = [];
      if (!connId) {
        pts.push({ x: startX, y: startY, height: measureMm(startZMm) });
      }
      // Rise up to horizontal header height above equipment before running horizontally
      if (connId || levelRun || branch?.points) pts.push({ x: startX, y: startY, height: horizHeight });
      if (branch?.points) {
        for (const p of branch.points) pts.push(p);
      }
      // When a roof point is slightly off the collar axis, a level jog can be
      // shorter than the fittings it needs. Extend it past the point, rise,
      // then return above the first leg. Keep both of the specified endpoints.
      const minOffsetMm = !isIntake && anchorPt && !firstPoint && levelRun ? minimumLegMm() : 0;
      if (levelDistance < minOffsetMm && termZMm - headerZMm >= 2 * (minOffsetMm + 0.5)) {
        const leg = minOffsetMm + 0.5; // Allow for millimetre rounding.
        const outer = { x: termXMm + leg * (termXMm - startXMm) / levelDistance, y: termYMm + leg * (termYMm - startYMm) / levelDistance };
        const upper = measureMm(headerZMm + leg);
        pts.push(
          { x: measureMm(outer.x), y: measureMm(outer.y), height: horizHeight },
          { x: measureMm(outer.x), y: measureMm(outer.y), height: upper },
          { x: termX, y: termY, height: upper },
          { x: termX, y: termY, height: termHeight },
        );
        flueLevels.push(
          { a: { x: startXMm, y: startYMm }, b: outer, zMm: headerZMm, radiusMm },
          { a: outer, b: target, zMm: headerZMm + leg, radiusMm },
        );
      } else {
        if (!isIntake && !firstPoint && (levelRun || connId)) {
          flueLevels.push({ a: { x: startXMm, y: startYMm }, b: target, zMm: headerZMm, radiusMm });
        }
        // Run horizontally to termination XY, then rise to termination height.
        const lastPrev = pts[pts.length - 1];
        const prevXMm = lastPrev ? lengthMm(lastPrev.x, "prev x") : 0;
        const prevYMm = lastPrev ? lengthMm(lastPrev.y, "prev y") : 0;
        if (Math.hypot(termXMm - prevXMm, termYMm - prevYMm) > 10) {
          pts.push({ x: termX, y: termY, height: horizHeight });
        }
        if (Math.abs(termZMm - headerZMm) > 10) {
          pts.push({ x: termX, y: termY, height: termHeight });
        }
      }

      return routes.along(ctx, {
        level: resolved.startLevelId,
        domain,
        size,
        system: { id: system.id, kind: systemKind, ...(system.name ? { name: system.name } : {}) },
        ...(connId ? { from: routes.atConnector(resolved.partId, connId), height: horizHeight } : { height: measureMm(startZMm) }),
        points: pts,
        ...(branch?.riseStyle ? { riseStyle: branch.riseStyle } : {}),
        ...(branch?.capEnd ? { capEnd: true } : {}),
        ...(branch?.id ? { id: branch.id } : {}),
      });
    };

    const exhaust = routeBranch(spec.exhaust, false, resolved.exhaustConnId, resolved.exhaustAnchor, resolved.exhaustConnDomain);
    const intake = resolved.intakeSpec
      ? routeBranch(resolved.intakeSpec, true, resolved.intakeConnId, resolved.intakeAnchor, resolved.intakeConnDomain)
      : undefined;

    return {
      equipmentId: resolved.partId,
      exhaust,
      ...(intake ? { intake } : {}),
    };
  },

  /** Read one constant-section pipe in an explicitly bound direction. Positive means falling downstream. */
  drainFall(ctx: ScriptContext, spec: DrainFallSpec): DrainFallReport {
    if (!spec || typeof spec.segment !== "string" || !spec.segment.trim() ||
        !((spec.upstream === "start" && spec.downstream === "end") || (spec.upstream === "end" && spec.downstream === "start"))) {
      throw new ScriptRunError("plumbing.drainFall needs a pipe segment and opposite upstream and downstream endpoints (start and end).");
    }
    const design = readFallBasis(spec.design, "design");
    const minimum = readFallBasis(spec.minimum, "minimum");
    return onWorking(ctx, "plumbing.drainFall", (model): DrainFallReport => {
      const pipe = model.elements[spec.segment];
      if (pipe?.kind !== "run_segment" || pipe.domain !== "pipe" || pipe.size.shape !== "pipe") {
        throw new ScriptRunError(`Read a pipe segment for plumbing.drainFall. Check ${spec.segment} and include run_segment in reads.kinds.`);
      }
      const fall = compareDrainFall(pipe[spec.upstream], pipe[spec.downstream], design, minimum);
      if (!fall) throw new ScriptRunError("The pipe endpoints must have finite coordinates.");
      return { segment: pipe.id, upstream: spec.upstream, downstream: spec.downstream, ...fall };
    });
  },

  /**
   * Required plumbing fixtures from an occupant load, against the fixture table the person supplies, compared with
   * the fixtures modelled (idea 52). The kit ships no code table: `table` carries its rows and where they come from,
   * and the result repeats that source. A group no connection type is mapped to is unknown, never zero; a load that
   * can't be read is unknown, never a pass. Read-only; needs `reads: { all: true }`. Needs a licensed reviewer before it is relied on.
   */
  requiredFixtures(ctx: ScriptContext, spec: RequiredFixturesSpec): RequiredFixturesResult {
    return onCompleteWorking(ctx, "plumbing.requiredFixtures", (m) => {
      try {
        return requiredFixturesOf(m, spec);
      } catch (error) {
        if (error instanceof RangeError) throw new ScriptRunError(error.message);
        throw error;
      }
    }, "plumbing.requiredFixtures counts fixtures and spaces in the active phase, so it needs reads: { all: true }.");
  },
  /**
   * Domestic water and sewer demand for a utility service-availability letter
   * (`plumbing.service_demand`): a unit mix (`{ "1BR": 120, "2BR": 80 }`, or the
   * model's unit spaces) and amenities give total fixture units, peak gpm on a
   * demand curve, average-day gpd, the meter and service size, and sewer average
   * gpd by bedroom and use with the peak factor and peak flow. Every rate has a
   * cited default and an override (the utility's rates govern). With `table`, a
   * "Utility demand summary" static table is placed on a sheet. Preliminary, for
   * coordination. The script reads `calc: ["plumbing.service_demand"]`.
   */
  serviceDemand(ctx: ScriptContext, spec: ServiceDemandSpec): ServiceDemandReport {
    return serviceDemand(ctx, spec);
  },

  /**
   * Audits every gravity drainage branch reaching one or all sewer connections /
   * gravity outfalls (`plumbing.outfall_audit`): checks pipe slope toward the
   * outfall, invert clearance (IPC 712.1), per-branch fixture flood-level rim vs.
   * upstream manhole cover, and IPC 715.1 backwater valve protection (including
   * flagging above-rim branches routed through a shared valve). Vent piping and
   * cleanout/VTR terminals are excluded.
   */
  outfallReport(ctx: ScriptContext, outfallOrOpts?: string | OutfallReportOptions, maybeOpts?: OutfallReportOptions): OutfallReport {
    const opts: OutfallReportOptions =
      typeof outfallOrOpts === "string"
        ? { ...(maybeOpts ?? {}), outfall: outfallOrOpts }
        : (outfallOrOpts ?? {});
    const res = ctx.calc({
      calc: "plumbing.outfall_audit",
      inputs: opts.outfall ? { outfall_id: opts.outfall } : {},
      ...codeEditions(opts),
    });
    const detail = res.ok ? asRecord(res.run.detail) : null;
    const rawOutfalls = Array.isArray(detail?.outfalls) ? detail.outfalls : [];
    const parseFindings = (raw: unknown): OutfallReportFinding[] => {
      if (!Array.isArray(raw)) return [];
      const list: OutfallReportFinding[] = [];
      for (const item of raw) {
        const rec = asRecord(item);
        if (!rec || typeof rec.code !== "string" || typeof rec.message !== "string") continue;
        const fixRec = asRecord(rec.fix);
        list.push({
          code: rec.code,
          message: rec.message,
          selectIds: Array.isArray(rec.selectIds) ? rec.selectIds.filter((s): s is string => typeof s === "string") : [],
          ...(fixRec && typeof fixRec.label === "string" && typeof fixRec.places === "string" && typeof fixRec.at === "string"
            ? { fix: { label: fixRec.label, places: fixRec.places, at: fixRec.at } }
            : {}),
        });
      }
      return list;
    };

    const outfalls: OutfallAuditSummary[] = [];
    const allFindings: OutfallReportFinding[] = [];
    for (const raw of rawOutfalls) {
      const rec = asRecord(raw);
      const oRec = asRecord(rec?.outfall);
      if (!rec || !oRec || typeof oRec.elementId !== "string") continue;
      const rawBranches = Array.isArray(rec.branches) ? rec.branches : [];
      const branches: OutfallBranchAudit[] = [];
      for (const b of rawBranches) {
        const bRec = asRecord(b);
        if (!bRec || typeof bRec.headSegmentId !== "string") continue;
        branches.push({
          headSegmentId: bRec.headSegmentId,
          fixtureId: typeof bRec.fixtureId === "string" ? bRec.fixtureId : null,
          fixtureMark: typeof bRec.fixtureMark === "string" ? bRec.fixtureMark : null,
          levelId: typeof bRec.levelId === "string" ? bRec.levelId : null,
          levelName: typeof bRec.levelName === "string" ? bRec.levelName : null,
          floodRimMm: typeof bRec.floodRimMm === "number" ? bRec.floodRimMm : null,
          floodRimSource: bRec.floodRimSource === "fixture_rim" || bRec.floodRimSource === "part_offset" ? bRec.floodRimSource : "floor",
          downstreamInvertMm: typeof bRec.downstreamInvertMm === "number" ? bRec.downstreamInvertMm : null,
          protectedByValve: bRec.protectedByValve === true,
          findings: parseFindings(bRec.findings),
        });
      }
      const findings = parseFindings(rec.findings);
      allFindings.push(...findings);
      outfalls.push({
        outfallId: oRec.elementId,
        label: typeof oRec.label === "string" ? oRec.label : oRec.elementId,
        invertMm: typeof oRec.invertMm === "number" ? oRec.invertMm : null,
        rimMm: typeof oRec.rimMm === "number" ? oRec.rimMm : null,
        backwater: oRec.backwater === true,
        branches,
        findings,
      });
    }

    const totalBranches = outfalls.reduce((sum, o) => sum + o.branches.length, 0);
    const issues = res.ok ? res.run.issues.map((i) => i.message) : [res.reason];
    return {
      ok: res.ok && allFindings.length === 0,
      outfalls,
      totalBranches,
      findingCount: allFindings.length,
      findings: allFindings,
      issues,
    };
  },
};

export interface OutfallReportOptions {
  /** Specific gravity outfall / sewer manhole element id or mark (omit to audit all outfalls). */
  readonly outfall?: string;
  readonly plumbingEdition?: string;
  readonly plumbing_edition?: string;
  readonly state?: string;
}

export interface OutfallReportFinding {
  readonly code: string;
  readonly message: string;
  readonly selectIds: readonly string[];
  readonly fix?: { readonly label: string; readonly places: string; readonly at: string };
}

export interface OutfallBranchAudit {
  readonly headSegmentId: string;
  readonly fixtureId: string | null;
  readonly fixtureMark: string | null;
  readonly levelId: string | null;
  readonly levelName: string | null;
  readonly floodRimMm: number | null;
  readonly floodRimSource: "fixture_rim" | "part_offset" | "floor";
  readonly downstreamInvertMm: number | null;
  readonly protectedByValve: boolean;
  readonly findings: readonly OutfallReportFinding[];
}

export interface OutfallAuditSummary {
  readonly outfallId: string;
  readonly label: string;
  readonly invertMm: number | null;
  readonly rimMm: number | null;
  readonly backwater: boolean;
  readonly branches: readonly OutfallBranchAudit[];
  readonly findings: readonly OutfallReportFinding[];
}

export interface OutfallReport {
  readonly ok: boolean;
  readonly outfalls: readonly OutfallAuditSummary[];
  readonly totalBranches: number;
  readonly findingCount: number;
  readonly findings: readonly OutfallReportFinding[];
  readonly issues: readonly string[];
}

export type { PlanPoint };
