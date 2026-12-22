import {
  convert,
  qty,
  to,
  type Quantity,
} from "@permitzip/bim-units";
import {
  elementsOfKind,
  paramValue,
  resolveConnectors,
  resolveField,
  spaceOf,
  spacesOfZone,
  zonesServedBy,
  type BimElement,
  type ElementId,
  type ParamValue,
  type PartInstance,
  type PartTypeDefinition,
  type Zone,
} from "@permitzip/bim-kernel";
import { pressurizationOf } from "../../balance/pressurization";
import { AIRFLOW_KEY } from "../../kinds";
import { UNIT_OUTDOOR_AIR_PARAMS, VentilationEngine } from "./engine";
import {
  registeredVentilationReader,
  VENTILATION_NOT_LOADED,
  type VentilationCite,
  type VentilationReader,
  type VentilationStandardId,
} from "./kernel-seam";
import { checkRecirculation, type RecirculationCheck, type RecirculationZone } from "./recirculation";
import { useRowCite } from "./space";
import { EZ_RANGE, standardCite, ventilationCite, VENTILATION_STANDARDS } from "./standards";

/**
 * Multi-zone system ventilation efficiency (Ev) and required outdoor air
 * intake (Vot) per ASHRAE 62.1-2019 §6.2.5 / Normative Appendix A and
 * IMC 2021 403.3.1.1.2.3.3.
 *
 * Pure solver (`evaluateMultiZoneVentilation`) plus a model-backed adapter
 * (`evaluateMultiZoneSystemFromModel`) that gathers served zones, their
 * ventilation requirements (`Voz`, `Vbz`, `Ez`, `Rp·Pz`, `Ra·Az`), per-zone
 * primary airflows (`Vpz`), and serving unit outdoor-air / exhaust parameters.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type MultiZoneMethod = "simplified" | "appendix_a";
export type MultiZoneUnitComparison = "meets" | "short" | "unknown";

/** ASHRAE 62.1-2019 §6.2.5.3.1 / Table 6-3 simplified method ceiling on max(Zpz). */
export const MULTI_ZONE_SIMPLIFIED_MAX_ZPZ = 0.55;

/** Unit parameters read as stated minimum outdoor air, first found wins. */
export const UNIT_MIN_OUTDOOR_AIR_PARAMS = [
  "min_outdoor_cfm",
  "min_oa_cfm",
  "min_outdoor_air_cfm",
  "minimum_outdoor_cfm",
  "minimum_oa_cfm",
] as const;

/** Unit parameters read as exhaust airflow, first found wins. */
export const UNIT_EXHAUST_PARAMS = ["exhaust_cfm", "ea_cfm", "exhaust_air_cfm"] as const;

/** Unit parameters read as explicit system primary airflow Vps override, first found wins. */
export const UNIT_VPS_PARAMS = ["vps_cfm", "primary_airflow_cfm", "primary_cfm"] as const;

/** Scheduled values only. A maximum flow is not an operating point. */
const SCHEDULED_SUPPLY_PARAMS = [
  "supply_cfm",
  "primary_cfm",
  "total_cfm",
  "airflow",
  "design_airflow_cfm",
] as const;

/** Unit parameters read as supply airflow (single-zone Vpz fallback), first found wins. */
export const UNIT_SUPPLY_AIR_PARAMS = [...SCHEDULED_SUPPLY_PARAMS, "max_cfm"] as const;

/** Zone parameter keys checked for zone primary airflow Vpz (cfm), first found wins. */
export const ZONE_PRIMARY_AIRFLOW_PARAMS = [
  "primary_airflow_cfm",
  "vpz_cfm",
  "primary_cfm",
  "supply_cfm",
  "design_supply_cfm",
  "airflow_cfm",
  "airflow",
] as const;

/** Zone parameter keys checked for zone discharge airflow Vdz (cfm). */
export const ZONE_DISCHARGE_AIRFLOW_PARAMS = [
  "discharge_airflow_cfm",
  "vdz_cfm",
  "discharge_cfm",
] as const;

/** Zone parameter keys checked for primary air fraction Ep = Vpz / Vdz. */
export const ZONE_EP_PARAMS = ["primary_air_fraction", "ep"] as const;

/** Zone parameter keys checked for secondary recirculation fraction Er. */
export const ZONE_ER_PARAMS = ["local_recirculation_er", "secondary_recirculation_er", "er"] as const;

/** Air terminal parameter keys checked for supply airflow (cfm). */
export const TERMINAL_SUPPLY_AIRFLOW_PARAMS = ["airflow", "supply_cfm", "cfm", "airflow_cfm", "design_cfm", AIRFLOW_KEY] as const;

const ZONE_NAME_PARAMS = ["zone", "serves_zone", "serves"] as const;

export interface MultiZoneZoneInput {
  readonly zoneId: string;
  readonly name: string;
  /** Required zone outdoor airflow Voz = Vbz / Ez (cfm). */
  readonly vozCfm: number;
  /** Breathing-zone outdoor airflow Vbz = Rp·Pz + Ra·Az (cfm). Defaults to Voz × Ez when omitted. */
  readonly vbzCfm?: number;
  /** People outdoor airflow component Rp·Pz (cfm), for exact ASHRAE 62.1 Eq. 6-6 Vou = D·Σ(Rp·Pz) + Σ(Ra·Az). */
  readonly rpPzCfm?: number;
  /** Area outdoor airflow component Ra·Az (cfm), for exact ASHRAE 62.1 Eq. 6-6 Vou = D·Σ(Rp·Pz) + Σ(Ra·Az). */
  readonly raAzCfm?: number;
  /** Zone air distribution effectiveness Ez (default 1.0). */
  readonly ez?: number;
  /** Zone primary airflow delivered from the central air handler Vpz (cfm). */
  readonly primaryAirflowVpzCfm: number;
  /** Zone discharge airflow Vdz (cfm). Defaults to Vpz (or Vpz / Ep when Ep is provided). */
  readonly dischargeAirflowVdzCfm?: number;
  /**
   * ASHRAE 62.1 Normative Appendix A secondary recirculation fraction Er ∈ [0, 1]
   * (0 = local recirculation directly from the zone; >0..1 = fraction of secondary air
   * representative of average system return air / plenum). Default 0.
   */
  readonly localRecirculationEr?: number;
  /**
   * Primary air fraction Ep = Vpz / Vdz ∈ (0, 1].
   * Defaults to Vpz / Vdz when dischargeAirflowVdzCfm is supplied, else 1.0.
   */
  readonly primaryAirFractionEp?: number;
}

export interface MultiZoneVentilationInput {
  readonly systemLabel?: string;
  readonly standard?: VentilationStandardId;
  readonly method?: MultiZoneMethod;
  /** System occupant diversity D ∈ (0, 1] (default 1.0). */
  readonly occupantDiversityD?: number;
  /** System primary airflow Vps (cfm). Defaults to Σ Vpz across zones. */
  readonly systemPrimaryAirflowVpsCfm?: number;
  /** Serving unit scheduled/commanded outdoor air intake (cfm). */
  readonly unitOutdoorAirCfm?: number | null;
  /** Serving unit stated minimum outdoor air intake (cfm); surfaced as a conflict if > unitOutdoorAirCfm. */
  readonly unitMinOutdoorAirCfm?: number | null;
  /** Serving unit exhaust airflow (cfm). */
  readonly unitExhaustCfm?: number | null;
  readonly zones: readonly MultiZoneZoneInput[];
}

export interface MultiZoneIssue {
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly cite: readonly VentilationCite[];
}

export interface MultiZoneStep {
  readonly label: string;
  readonly detail: string;
  readonly cite: readonly VentilationCite[];
}

export interface MultiZoneZoneResult {
  readonly zoneId: string;
  readonly name: string;
  readonly vozCfm: number;
  readonly vbzCfm: number;
  readonly ez: number;
  readonly primaryAirflowVpzCfm: number;
  readonly dischargeAirflowVdzCfm: number;
  readonly primaryAirFractionEp: number;
  readonly localRecirculationEr: number;
  readonly zpz: number | null;
  readonly zdz: number | null;
  readonly fa: number | null;
  readonly fb: number | null;
  readonly fc: number | null;
  readonly evz: number | null;
  readonly isCritical: boolean;
}

export interface MultiZoneVentilationResult {
  readonly systemLabel: string;
  readonly standard: VentilationStandardId;
  readonly standardLabel: string;
  readonly method: MultiZoneMethod;
  readonly isSingleZone: boolean;
  readonly occupantDiversityD: number;
  readonly vouCfm: number;
  readonly vou: Quantity<"flow_air">;
  readonly sumVpzCfm: number;
  readonly vpsCfm: number;
  readonly vps: Quantity<"flow_air">;
  readonly xs: number | null;
  readonly ev: number | null;
  readonly votCfm: number | null;
  readonly vot: Quantity<"flow_air"> | null;
  readonly criticalZoneId: string | null;
  readonly criticalZoneName: string | null;
  readonly unitOutdoorAirCfm: number | null;
  readonly unitMinOutdoorAirCfm: number | null;
  readonly unitExhaustCfm: number | null;
  readonly unitComparison: MultiZoneUnitComparison;
  readonly unitMarginCfm: number | null;
  /** Explicit schedule/design conflicts preserved without silently picking one figure. */
  readonly conflicts: readonly string[];
  /** Model mode only: whether air from rooms that must be exhausted can come back in this unit's supply beyond their use's limit. */
  readonly recirculation?: RecirculationCheck;
  readonly zones: readonly MultiZoneZoneResult[];
  readonly steps: readonly MultiZoneStep[];
  readonly issues: readonly MultiZoneIssue[];
  readonly cites: readonly VentilationCite[];
}

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;
const FMT_CFM = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const FMT_RATIO = new Intl.NumberFormat("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 4 });
const fmtCfm = (v: number): string => FMT_CFM.format(v);
const fmtRatio = (v: number | null): string => (v === null ? "—" : FMT_RATIO.format(v));
const finiteOrNull = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function multiZoneCitations(standard: VentilationStandardId, method: MultiZoneMethod, isSingleZone: boolean): {
  readonly primary: VentilationCite;
  readonly vou: VentilationCite;
  readonly vot: VentilationCite;
  readonly methodCite: VentilationCite;
} {
  const std = VENTILATION_STANDARDS[standard];
  const primary = standardCite(std, isSingleZone ? "singleZone" : "multiZone");
  const vou =
    standard === "ashrae_62_1"
      ? ventilationCite("ASHRAE 62.1", "2019", "6.2.5.3, Equation 6-6", false, "uncorrected outdoor air intake Vou")
      : ventilationCite("IMC", "2021", "403.3.1.1.2.3.3, Equation 4-6", false, "uncorrected outdoor air intake Vou");
  const vot =
    standard === "ashrae_62_1"
      ? ventilationCite("ASHRAE 62.1", "2019", "6.2.5.4, Equation 6-8", false, "outdoor air intake Vot = Vou / Ev")
      : ventilationCite("IMC", "2021", "403.3.1.1.2.3.3, Equation 4-8", false, "outdoor air intake Vot = Vou / Ev");
  const methodCite =
    method === "simplified"
      ? standard === "ashrae_62_1"
        ? ventilationCite("ASHRAE 62.1", "2019", "6.2.5.3.1 / Table 6-3", false, "simplified multi-zone system ventilation efficiency")
        : ventilationCite("IMC", "2021", "403.3.1.1.2.3.3 / Table 403.3.1.1.2.3.3", false, "simplified multi-zone system ventilation efficiency")
      : standard === "ashrae_62_1"
        ? ventilationCite("ASHRAE 62.1", "2019", "Normative Appendix A, Equations A-1 through A-3", false, "multiple-zone recirculating system ventilation efficiency")
        : ventilationCite("ASHRAE 62.1", "2019", "Normative Appendix A, Equations A-1 through A-3", false, "referenced from IMC 2021 403.3.1.1.2.3.3 for multi-zone Ev");
  return { primary, vou, vot, methodCite };
}

function dedupeCites(cites: readonly VentilationCite[]): VentilationCite[] {
  const seen = new Set<string>();
  const out: VentilationCite[] = [];
  for (const c of cites) {
    if (seen.has(c.text)) continue;
    seen.add(c.text);
    out.push(c);
  }
  return out;
}

/**
 * Pure ASHRAE 62.1-2019 §6.2.5 / Normative Appendix A (and IMC 403.3.1.1.2.3.3)
 * multi-zone system ventilation efficiency (Ev) and outdoor air intake (Vot) solver.
 *
 * Appendix A Eq. A-2 mass-balance verification:
 *   Fa = Ep + (1 − Ep)·Er
 *   Fb = Ep
 *   Fc = 1 − (1 − Ez)·(1 − Er)·(1 − Ep)
 *   Evz = (Fa + Xs·Fb − Zdz·Fc) / Fa   (equivalently (Fa + Xs·Fb − Zpz·Ep·Fc) / Fa since Zdz = Voz/Vdz = Zpz·Ep)
 * When Ep = 1 and Er = 0 (single-path primary air with no zone secondary recirculation),
 * Fa = 1, Fb = 1, Fc = 1, Zdz = Zpz, and Evz reduces identically to 1 + Xs − Zpz.
 */
export function evaluateMultiZoneVentilation(input: MultiZoneVentilationInput): MultiZoneVentilationResult {
  const systemLabel = input.systemLabel?.trim() || "Multi-zone system";
  const standard: VentilationStandardId = input.standard ?? "ashrae_62_1";
  const std = VENTILATION_STANDARDS[standard];
  const method: MultiZoneMethod = input.method ?? "appendix_a";
  const isSingleZone = input.zones.length === 1;
  const citesMap = multiZoneCitations(standard, method, isSingleZone);
  const unitOutdoorAirCfm = finiteOrNull(input.unitOutdoorAirCfm);
  const unitMinOutdoorAirCfm = finiteOrNull(input.unitMinOutdoorAirCfm);
  const unitExhaustCfm = finiteOrNull(input.unitExhaustCfm);

  const issues: MultiZoneIssue[] = [];
  const steps: MultiZoneStep[] = [];
  const conflicts: string[] = [];

  const occupantDiversityD = input.occupantDiversityD ?? 1.0;
  let hasBlockingError = false;

  if (!Number.isFinite(occupantDiversityD) || occupantDiversityD <= 0 || occupantDiversityD > 1) {
    hasBlockingError = true;
    issues.push({
      severity: "error",
      message: `Occupant diversity D (${String(occupantDiversityD)}) must be in (0, 1].`,
      cite: [citesMap.vou],
    });
  }

  if (input.zones.length === 0) {
    issues.push({
      severity: "error",
      message: `${systemLabel}: at least one zone is required for multi-zone ventilation evaluation.`,
      cite: [citesMap.primary],
    });
    return {
      systemLabel,
      standard,
      standardLabel: std.label,
      method,
      isSingleZone: false,
      occupantDiversityD,
      vouCfm: 0,
      vou: qty("flow_air", 0, "cfm"),
      sumVpzCfm: 0,
      vpsCfm: 0,
      vps: qty("flow_air", 0, "cfm"),
      xs: null,
      ev: null,
      votCfm: null,
      vot: null,
      criticalZoneId: null,
      criticalZoneName: null,
      unitOutdoorAirCfm,
      unitMinOutdoorAirCfm,
      unitExhaustCfm,
      unitComparison: "unknown",
      unitMarginCfm: null,
      conflicts,
      zones: [],
      steps,
      issues,
      cites: [citesMap.primary],
    };
  }

  // Normalize and validate zone inputs.
  interface NormalizedZone {
    readonly zoneId: string;
    readonly name: string;
    readonly vozCfm: number;
    readonly vbzCfm: number;
    readonly rpPzCfm: number | null;
    readonly raAzCfm: number | null;
    readonly ez: number;
    readonly vpz: number;
    readonly vdz: number;
    readonly ep: number;
    readonly er: number;
    readonly hasExplicitVbz: boolean;
  }

  const normalized: NormalizedZone[] = [];
  for (const z of input.zones) {
    const ez = z.ez ?? 1;
    if (!Number.isFinite(ez) || ez <= 0) {
      hasBlockingError = true;
      issues.push({ severity: "error", message: `${z.name}: Ez (${String(ez)}) must be a positive number.`, cite: [citesMap.primary] });
    } else if (ez < EZ_RANGE.min || ez > EZ_RANGE.max) {
      issues.push({
        severity: "warning",
        message: `${z.name}: Ez (${ez}) is outside the standard table range ${EZ_RANGE.min}–${EZ_RANGE.max}.`,
        cite: [standardCite(std, "ez")],
      });
    }

    if (!Number.isFinite(z.vozCfm) || z.vozCfm < 0) {
      hasBlockingError = true;
      issues.push({ severity: "error", message: `${z.name}: Voz (${String(z.vozCfm)}) must be a non-negative number.`, cite: [citesMap.primary] });
    }

    const vpz = z.primaryAirflowVpzCfm;
    if (!Number.isFinite(vpz) || vpz <= 0) {
      hasBlockingError = true;
      issues.push({
        severity: "error",
        message: `${z.name}: primary airflow Vpz (${String(vpz)} cfm) must be greater than zero.`,
        cite: [citesMap.primary],
      });
    }

    const er = z.localRecirculationEr ?? 0;
    if (!Number.isFinite(er) || er < 0 || er > 1) {
      hasBlockingError = true;
      issues.push({
        severity: "error",
        message: `${z.name}: secondary recirculation fraction Er (${String(er)}) must be in [0, 1].`,
        cite: [citesMap.methodCite],
      });
    }

    let vdz = vpz;
    let ep = 1;
    if (z.dischargeAirflowVdzCfm !== undefined && z.primaryAirFractionEp !== undefined) {
      vdz = z.dischargeAirflowVdzCfm;
      ep = z.primaryAirFractionEp;
      if (!Number.isFinite(vdz) || vdz <= 0) {
        hasBlockingError = true;
        issues.push({ severity: "error", message: `${z.name}: discharge airflow Vdz (${String(vdz)} cfm) must be greater than zero.`, cite: [citesMap.methodCite] });
      } else if (Number.isFinite(vpz) && vdz + 1e-6 < vpz) {
        hasBlockingError = true;
        issues.push({ severity: "error", message: `${z.name}: discharge airflow Vdz (${fmtCfm(vdz)} cfm) cannot be less than primary airflow Vpz (${fmtCfm(vpz)} cfm).`, cite: [citesMap.methodCite] });
      }
      if (!Number.isFinite(ep) || ep <= 0 || ep > 1) {
        hasBlockingError = true;
        issues.push({ severity: "error", message: `${z.name}: primary air fraction Ep (${String(ep)}) must be in (0, 1].`, cite: [citesMap.methodCite] });
      } else if (Number.isFinite(vpz) && Number.isFinite(vdz) && vdz > 0 && Math.abs(ep - vpz / vdz) > 0.01) {
        issues.push({
          severity: "warning",
          message: `${z.name}: stated Ep (${fmtRatio(ep)}) differs from Vpz / Vdz (${fmtRatio(vpz / vdz)}); using Zdz = Voz / Vdz and stated Ep.`,
          cite: [citesMap.methodCite],
        });
      }
    } else if (z.dischargeAirflowVdzCfm !== undefined) {
      vdz = z.dischargeAirflowVdzCfm;
      if (!Number.isFinite(vdz) || vdz <= 0) {
        hasBlockingError = true;
        issues.push({ severity: "error", message: `${z.name}: discharge airflow Vdz (${String(vdz)} cfm) must be greater than zero.`, cite: [citesMap.methodCite] });
      } else if (Number.isFinite(vpz) && vdz + 1e-6 < vpz) {
        hasBlockingError = true;
        issues.push({ severity: "error", message: `${z.name}: discharge airflow Vdz (${fmtCfm(vdz)} cfm) cannot be less than primary airflow Vpz (${fmtCfm(vpz)} cfm).`, cite: [citesMap.methodCite] });
      } else if (Number.isFinite(vpz) && vpz > 0) {
        ep = Math.min(1, vpz / vdz);
      }
    } else if (z.primaryAirFractionEp !== undefined) {
      ep = z.primaryAirFractionEp;
      if (!Number.isFinite(ep) || ep <= 0 || ep > 1) {
        hasBlockingError = true;
        issues.push({ severity: "error", message: `${z.name}: primary air fraction Ep (${String(ep)}) must be in (0, 1].`, cite: [citesMap.methodCite] });
      } else if (Number.isFinite(vpz) && vpz > 0) {
        vdz = vpz / ep;
      }
    }

    const hasRpRa = z.rpPzCfm !== undefined || z.raAzCfm !== undefined;
    const rpPzCfm = hasRpRa ? (z.rpPzCfm ?? 0) : null;
    const raAzCfm = hasRpRa ? (z.raAzCfm ?? 0) : null;
    if (rpPzCfm !== null && (!Number.isFinite(rpPzCfm) || rpPzCfm < 0)) {
      hasBlockingError = true;
      issues.push({ severity: "error", message: `${z.name}: Rp·Pz (${String(rpPzCfm)} cfm) must be non-negative.`, cite: [citesMap.vou] });
    }
    if (raAzCfm !== null && (!Number.isFinite(raAzCfm) || raAzCfm < 0)) {
      hasBlockingError = true;
      issues.push({ severity: "error", message: `${z.name}: Ra·Az (${String(raAzCfm)} cfm) must be non-negative.`, cite: [citesMap.vou] });
    }
    if (z.vbzCfm !== undefined && (!Number.isFinite(z.vbzCfm) || z.vbzCfm < 0)) {
      hasBlockingError = true;
      issues.push({ severity: "error", message: `${z.name}: Vbz (${String(z.vbzCfm)} cfm) must be non-negative.`, cite: [citesMap.vou] });
    }

    const vbzCfm =
      z.vbzCfm !== undefined
        ? z.vbzCfm
        : rpPzCfm !== null && raAzCfm !== null
          ? rpPzCfm + raAzCfm
          : z.vozCfm * ez;

    normalized.push({
      zoneId: z.zoneId,
      name: z.name,
      vozCfm: round6(z.vozCfm),
      vbzCfm: round6(vbzCfm),
      rpPzCfm,
      raAzCfm,
      ez,
      vpz: round6(vpz),
      vdz: round6(vdz),
      ep: round6(ep),
      er: round6(er),
      hasExplicitVbz: z.vbzCfm !== undefined,
    });
  }

  // Uncorrected outdoor air intake Vou.
  let vouSum = 0;
  let sumRpPz = 0;
  let sumRaAz = 0;
  let sumVbz = 0;
  let allRpRa = true;
  let anyRpRa = false;
  let allEzOneAndNoDistinctVbz = true;

  for (const z of normalized) {
    sumVbz += z.vbzCfm;
    if (z.rpPzCfm !== null && z.raAzCfm !== null) {
      anyRpRa = true;
      sumRpPz += z.rpPzCfm;
      sumRaAz += z.raAzCfm;
      vouSum += occupantDiversityD * z.rpPzCfm + z.raAzCfm;
    } else {
      allRpRa = false;
      vouSum += occupantDiversityD * z.vbzCfm;
    }
    if (Math.abs(z.ez - 1) > 1e-9 || (z.hasExplicitVbz && Math.abs(z.vbzCfm - z.vozCfm) > 1e-6)) {
      allEzOneAndNoDistinctVbz = false;
    }
  }
  const vouCfm = round6(vouSum);

  if (allRpRa) {
    steps.push({
      label: "Uncorrected outdoor air (Vou)",
      detail: `Vou = D × Σ(Rp·Pz) + Σ(Ra·Az) = ${occupantDiversityD} × ${fmtCfm(sumRpPz)} + ${fmtCfm(sumRaAz)} = ${fmtCfm(vouCfm)} cfm`,
      cite: [citesMap.vou],
    });
  } else if (anyRpRa) {
    steps.push({
      label: "Uncorrected outdoor air (Vou)",
      detail: `Vou = Σ[D·(Rp·Pz) + (Ra·Az) where split, else D·Vbz] = ${fmtCfm(vouCfm)} cfm (D = ${occupantDiversityD})`,
      cite: [citesMap.vou],
    });
  } else if (Math.abs(occupantDiversityD - 1) <= 1e-9 && allEzOneAndNoDistinctVbz) {
    steps.push({
      label: "Uncorrected outdoor air (Vou)",
      detail: `Vou = Σ Voz = ${fmtCfm(vouCfm)} cfm (D = 1.0, Ez = 1.0 so Vbz = Voz)`,
      cite: [citesMap.vou],
    });
  } else {
    steps.push({
      label: "Uncorrected outdoor air (Vou)",
      detail: `Vou = D × Σ Vbz = ${occupantDiversityD} × ${fmtCfm(sumVbz)} = ${fmtCfm(vouCfm)} cfm`,
      cite: [citesMap.vou],
    });
  }

  // System primary airflow Vps and average outdoor air fraction Xs.
  const sumVpzCfm = round6(normalized.reduce((acc, z) => acc + (Number.isFinite(z.vpz) ? z.vpz : 0), 0));
  const specifiedVps = input.systemPrimaryAirflowVpsCfm;
  if (specifiedVps !== undefined && (!Number.isFinite(specifiedVps) || specifiedVps <= 0)) {
    hasBlockingError = true;
    issues.push({
      severity: "error",
      message: `${systemLabel}: system primary airflow Vps (${String(specifiedVps)} cfm) must be greater than zero.`,
      cite: [citesMap.primary],
    });
  }
  const vpsRaw = specifiedVps !== undefined && Number.isFinite(specifiedVps) ? specifiedVps : normalized.reduce((acc, z) => acc + (Number.isFinite(z.vpz) ? z.vpz : 0), 0);
  const vpsCfm = round6(vpsRaw);
  const xsRaw = vpsRaw > 0 && Number.isFinite(vouSum) ? vouSum / vpsRaw : null;
  const xs = xsRaw === null ? null : round6(xsRaw);

  steps.push({
    label: "System primary airflow & average OA fraction",
    detail: `Vps = ${fmtCfm(vpsCfm)} cfm${specifiedVps !== undefined ? ` (specified; Σ Vpz = ${fmtCfm(sumVpzCfm)} cfm)` : " (Σ Vpz)"}; Xs = Vou / Vps = ${fmtCfm(vouCfm)} / ${fmtCfm(vpsCfm)} = ${fmtRatio(xs)}`,
    cite: [citesMap.primary],
  });

  if (xs !== null && xs > 1 + 1e-9) {
    hasBlockingError = true;
    issues.push({
      severity: "error",
      message: `${systemLabel}: average outdoor air fraction Xs = ${fmtRatio(xs)} exceeds 1.0 (Vou ${fmtCfm(vouCfm)} cfm > Vps ${fmtCfm(vpsCfm)} cfm).`,
      cite: [citesMap.primary],
    });
  }

  // Single-zone special case: Ev = 1.0, Vot = Voz.
  let zoneResults: MultiZoneZoneResult[] = [];
  let ev: number | null = null;
  let votCfm: number | null = null;
  let criticalZoneId: string | null = null;
  let criticalZoneName: string | null = null;

  if (isSingleZone) {
    const z = normalized[0] as NormalizedZone;
    const zpz = z.vpz > 0 ? round6(z.vozCfm / z.vpz) : null;
    const zdz = z.vdz > 0 ? round6(z.vozCfm / z.vdz) : null;
    if (zpz !== null && zpz > 1 + 1e-9) {
      hasBlockingError = true;
      issues.push({
        severity: "error",
        message: `${z.name}: zone outdoor air fraction Zpz = ${fmtRatio(zpz)} exceeds 1.0 (Voz ${fmtCfm(z.vozCfm)} cfm > Vpz ${fmtCfm(z.vpz)} cfm); increase primary airflow.`,
        cite: [citesMap.primary],
      });
    }
    if (zdz !== null && zdz > 1 + 1e-9 && Math.abs(z.vdz - z.vpz) > 1e-6) {
      hasBlockingError = true;
      issues.push({
        severity: "error",
        message: `${z.name}: zone discharge outdoor air fraction Zdz = ${fmtRatio(zdz)} exceeds 1.0 (Voz ${fmtCfm(z.vozCfm)} cfm > Vdz ${fmtCfm(z.vdz)} cfm).`,
        cite: [citesMap.primary],
      });
    }

    ev = hasBlockingError ? null : 1;
    votCfm = hasBlockingError ? null : round6(z.vozCfm);
    criticalZoneId = z.zoneId;
    criticalZoneName = z.name;

    zoneResults = [
      {
        zoneId: z.zoneId,
        name: z.name,
        vozCfm: z.vozCfm,
        vbzCfm: z.vbzCfm,
        ez: z.ez,
        primaryAirflowVpzCfm: z.vpz,
        dischargeAirflowVdzCfm: z.vdz,
        primaryAirFractionEp: z.ep,
        localRecirculationEr: z.er,
        zpz,
        zdz,
        fa: null,
        fb: null,
        fc: null,
        evz: ev,
        isCritical: true,
      },
    ];

    if (votCfm !== null) {
      steps.push({
        label: "Single-zone system",
        detail: `${z.name}: single-zone system (${std.code} ${std.edition} ${std.clauses.singleZone}) → Ev = 1.000, Vot = Voz = ${fmtCfm(votCfm)} cfm (Zpz = ${fmtRatio(zpz)})`,
        cite: [citesMap.primary],
      });
    }
  } else {
    // Multi-zone evaluation (ASHRAE 62.1-2019 §6.2.5.3.1 simplified or Normative Appendix A).
    const draftZones: Array<Omit<MultiZoneZoneResult, "isCritical"> & { readonly evzRaw: number | null }> = [];

    for (const z of normalized) {
      const zpzRaw = z.vpz > 0 ? z.vozCfm / z.vpz : null;
      const zdzRaw = z.vdz > 0 ? z.vozCfm / z.vdz : null;
      const zpz = zpzRaw !== null ? round6(zpzRaw) : null;
      const zdz = zdzRaw !== null ? round6(zdzRaw) : null;

      if (zpz !== null && zpz > 1 + 1e-9) {
        hasBlockingError = true;
        issues.push({
          severity: "error",
          message: `${z.name}: primary outdoor air fraction Zpz = ${fmtRatio(zpz)} exceeds 1.0 (Voz ${fmtCfm(z.vozCfm)} cfm > Vpz ${fmtCfm(z.vpz)} cfm); increase zone primary airflow.`,
          cite: [citesMap.methodCite],
        });
      }
      if (zdz !== null && zdz > 1 + 1e-9 && Math.abs(z.vdz - z.vpz) > 1e-6) {
        hasBlockingError = true;
        issues.push({
          severity: "error",
          message: `${z.name}: discharge outdoor air fraction Zdz = ${fmtRatio(zdz)} exceeds 1.0 (Voz ${fmtCfm(z.vozCfm)} cfm > Vdz ${fmtCfm(z.vdz)} cfm).`,
          cite: [citesMap.methodCite],
        });
      }

      let fa: number | null = null;
      let fb: number | null = null;
      let fc: number | null = null;
      let evzRaw: number | null = null;
      let evz: number | null = null;

      if (method === "simplified") {
        if (zpz !== null && zpz > MULTI_ZONE_SIMPLIFIED_MAX_ZPZ + 1e-9 && zpz <= 1 + 1e-9) {
          issues.push({
            severity: "warning",
            message: `${z.name}: Zpz = ${fmtRatio(zpz)} exceeds ${MULTI_ZONE_SIMPLIFIED_MAX_ZPZ}; ${std.label} simplified procedure requires Zpz ≤ ${MULTI_ZONE_SIMPLIFIED_MAX_ZPZ} — use Normative Appendix A.`,
            cite: [citesMap.methodCite],
          });
        }
        if (z.er > 1e-9 || z.ep < 1 - 1e-9) {
          issues.push({
            severity: "info",
            message: `${z.name}: simplified method evaluates Evz = 1 + Xs − Zpz and ignores Ep/Er secondary recirculation; select method "appendix_a" to include zone recirculation.`,
            cite: [citesMap.methodCite],
          });
        }
        evzRaw = xsRaw !== null && zpzRaw !== null ? 1 + xsRaw - zpzRaw : null;
        evz = evzRaw !== null ? round6(evzRaw) : null;
        steps.push({
          label: `Zone ${z.name}`,
          detail: `Voz = ${fmtCfm(z.vozCfm)} cfm, Vpz = ${fmtCfm(z.vpz)} cfm, Zpz = ${fmtRatio(zpz)}, Evz = 1 + ${fmtRatio(xs)} − ${fmtRatio(zpz)} = ${fmtRatio(evz)}`,
          cite: [citesMap.methodCite],
        });
      } else {
        const faRaw = z.ep + (1 - z.ep) * z.er;
        const fbRaw = z.ep;
        const fcRaw = 1 - (1 - z.ez) * (1 - z.er) * (1 - z.ep);
        fa = round6(faRaw);
        fb = round6(fbRaw);
        fc = round6(fcRaw);
        if (faRaw <= 0) {
          hasBlockingError = true;
          issues.push({
            severity: "error",
            message: `${z.name}: Appendix A factor Fa = ${fmtRatio(fa)} must be positive.`,
            cite: [citesMap.methodCite],
          });
        } else if (xsRaw !== null && zdzRaw !== null) {
          // Appendix A Eq. A-2: Evz = (Fa + Xs·Fb − Zdz·Fc) / Fa (where Zdz = Voz / Vdz = Zpz·Ep).
          evzRaw = (faRaw + xsRaw * fbRaw - zdzRaw * fcRaw) / faRaw;
          evz = round6(evzRaw);
        }
        const dischargePart = Math.abs(z.vdz - z.vpz) > 1e-6 ? `, Vdz = ${fmtCfm(z.vdz)} cfm, Zdz = ${fmtRatio(zdz)}` : "";
        const appAPart =
          Math.abs(z.ep - 1) > 1e-9 || z.er > 1e-9 || Math.abs(z.ez - 1) > 1e-9
            ? `, Ep = ${fmtRatio(z.ep)}, Er = ${fmtRatio(z.er)}, Ez = ${fmtRatio(z.ez)}, Fa = ${fmtRatio(fa)}, Fb = ${fmtRatio(fb)}, Fc = ${fmtRatio(fc)}`
            : "";
        steps.push({
          label: `Zone ${z.name}`,
          detail: `Voz = ${fmtCfm(z.vozCfm)} cfm, Vpz = ${fmtCfm(z.vpz)} cfm${dischargePart}, Zpz = ${fmtRatio(zpz)}${appAPart}, Evz = ${fmtRatio(evz)}`,
          cite: [citesMap.methodCite],
        });
      }

      draftZones.push({
        zoneId: z.zoneId,
        name: z.name,
        vozCfm: z.vozCfm,
        vbzCfm: z.vbzCfm,
        ez: z.ez,
        primaryAirflowVpzCfm: z.vpz,
        dischargeAirflowVdzCfm: z.vdz,
        primaryAirFractionEp: z.ep,
        localRecirculationEr: z.er,
        zpz,
        zdz,
        fa,
        fb,
        fc,
        evz,
        evzRaw,
      });
    }

    // Critical zone: lowest Evz, tie-broken by highest Zpz then zoneId.
    let critical: (Omit<MultiZoneZoneResult, "isCritical"> & { readonly evzRaw: number | null }) | null = null;
    for (const z of draftZones) {
      if (z.evzRaw === null) continue;
      if (!critical || critical.evzRaw === null) {
        critical = z;
        continue;
      }
      if (z.evzRaw < critical.evzRaw - 1e-12) {
        critical = z;
      } else if (Math.abs(z.evzRaw - critical.evzRaw) <= 1e-12) {
        const zZpz = z.zpz ?? -Infinity;
        const cZpz = critical.zpz ?? -Infinity;
        if (zZpz > cZpz + 1e-12 || (Math.abs(zZpz - cZpz) <= 1e-12 && z.zoneId < critical.zoneId)) {
          critical = z;
        }
      }
    }

    let evRaw: number | null = null;
    if (critical && critical.evzRaw !== null && critical.evz !== null) {
      evRaw = critical.evzRaw;
      ev = critical.evz;
      criticalZoneId = critical.zoneId;
      criticalZoneName = critical.name;
    }

    zoneResults = draftZones.map(({ evzRaw: _raw, ...z }) => ({
      ...z,
      isCritical: criticalZoneId !== null && z.zoneId === criticalZoneId,
    }));

    if (evRaw !== null && evRaw <= 0) {
      hasBlockingError = true;
      issues.push({
        severity: "error",
        message: `${systemLabel}: system ventilation efficiency Ev = ${fmtRatio(ev)} ≤ 0 at critical zone "${criticalZoneName ?? ""}"; outdoor air intake Vot cannot be met at current primary airflows.`,
        cite: [citesMap.methodCite, citesMap.vot],
      });
    }

    if (!hasBlockingError && evRaw !== null && evRaw > 0) {
      votCfm = round6(vouSum / evRaw);
      steps.push({
        label: "System ventilation efficiency & outdoor air intake",
        detail: `Critical zone: ${criticalZoneName ?? criticalZoneId} (Ev = min(Evz) = ${fmtRatio(ev)}); Vot = Vou / Ev = ${fmtCfm(vouCfm)} / ${fmtRatio(ev)} = ${fmtCfm(votCfm)} cfm`,
        cite: [citesMap.methodCite, citesMap.vot],
      });
    }
  }

  // Unit comparison & schedule conflict surfacing.
  let unitComparison: MultiZoneUnitComparison = "unknown";
  let unitMarginCfm: number | null = null;

  if (unitOutdoorAirCfm !== null && unitOutdoorAirCfm < 0) {
    issues.push({
      severity: "error",
      message: `${systemLabel}: unit outdoor air (${fmtCfm(unitOutdoorAirCfm)} cfm) cannot be negative.`,
      cite: [],
    });
  }
  if (unitMinOutdoorAirCfm !== null && unitMinOutdoorAirCfm < 0) {
    issues.push({
      severity: "error",
      message: `${systemLabel}: unit minimum outdoor air (${fmtCfm(unitMinOutdoorAirCfm)} cfm) cannot be negative.`,
      cite: [],
    });
  }
  if (unitExhaustCfm !== null && unitExhaustCfm < 0) {
    issues.push({
      severity: "error",
      message: `${systemLabel}: unit exhaust (${fmtCfm(unitExhaustCfm)} cfm) cannot be negative.`,
      cite: [],
    });
  }

  if (unitOutdoorAirCfm !== null && unitMinOutdoorAirCfm !== null && unitOutdoorAirCfm + 1e-6 < unitMinOutdoorAirCfm) {
    const complianceSuffix =
      votCfm !== null && unitOutdoorAirCfm + 1e-6 < votCfm && unitMinOutdoorAirCfm + 1e-6 >= votCfm
        ? ` (commanded ${fmtCfm(unitOutdoorAirCfm)} cfm is short of Vot ${fmtCfm(votCfm)} cfm, whereas stated minimum ${fmtCfm(unitMinOutdoorAirCfm)} cfm meets Vot)`
        : "";
    const msg = `${systemLabel}: scheduled/commanded outdoor air (${fmtCfm(unitOutdoorAirCfm)} cfm) is below the unit's stated minimum outdoor air (${fmtCfm(unitMinOutdoorAirCfm)} cfm)${complianceSuffix}; resolve the schedule conflict rather than silently adopting one value.`;
    conflicts.push(msg);
    issues.push({ severity: "warning", message: msg, cite: [citesMap.vot] });
  }

  if (unitOutdoorAirCfm !== null && vpsCfm > 0 && unitOutdoorAirCfm > vpsCfm + 1e-6) {
    const msg = `${systemLabel}: scheduled unit outdoor air (${fmtCfm(unitOutdoorAirCfm)} cfm) exceeds system primary airflow Vps (${fmtCfm(vpsCfm)} cfm).`;
    conflicts.push(msg);
    issues.push({ severity: "warning", message: msg, cite: [citesMap.primary] });
  }

  if (unitMinOutdoorAirCfm !== null && vpsCfm > 0 && unitMinOutdoorAirCfm > vpsCfm + 1e-6) {
    const msg = `${systemLabel}: stated minimum unit outdoor air (${fmtCfm(unitMinOutdoorAirCfm)} cfm) exceeds system primary airflow Vps (${fmtCfm(vpsCfm)} cfm).`;
    conflicts.push(msg);
    issues.push({ severity: "warning", message: msg, cite: [citesMap.primary] });
  }

  if (unitExhaustCfm !== null && unitOutdoorAirCfm !== null && unitExhaustCfm > unitOutdoorAirCfm + 1e-6) {
    issues.push({
      severity: "warning",
      message: `${systemLabel}: unit exhaust (${fmtCfm(unitExhaustCfm)} cfm) exceeds unit outdoor air (${fmtCfm(unitOutdoorAirCfm)} cfm) by ${fmtCfm(unitExhaustCfm - unitOutdoorAirCfm)} cfm.`,
      cite: [],
    });
  }

  if (unitOutdoorAirCfm !== null && unitOutdoorAirCfm >= 0 && votCfm !== null) {
    unitMarginCfm = round6(unitOutdoorAirCfm - votCfm);
    unitComparison = unitOutdoorAirCfm + 1e-6 >= votCfm ? "meets" : "short";
    const extras = [
      unitMinOutdoorAirCfm !== null ? `min OA ${fmtCfm(unitMinOutdoorAirCfm)} cfm` : null,
      unitExhaustCfm !== null ? `exhaust ${fmtCfm(unitExhaustCfm)} cfm` : null,
    ]
      .filter((s): s is string => s !== null)
      .join(", ");
    steps.push({
      label: "Serving unit outdoor air check",
      detail: `${systemLabel}: unit OA ${fmtCfm(unitOutdoorAirCfm)} cfm vs required Vot ${fmtCfm(votCfm)} cfm → ${
        unitComparison === "meets"
          ? `meets (+${fmtCfm(Math.max(0, unitMarginCfm))} cfm)`
          : `SHORT by ${fmtCfm(Math.abs(unitMarginCfm))} cfm`
      }${extras ? ` (${extras})` : ""}`,
      cite: [citesMap.vot],
    });
    if (unitComparison === "short") {
      issues.push({
        severity: "warning",
        message: `${systemLabel}: unit outdoor air (${fmtCfm(unitOutdoorAirCfm)} cfm) is short of required Vot (${fmtCfm(votCfm)} cfm) by ${fmtCfm(Math.abs(unitMarginCfm))} cfm.`,
        cite: [citesMap.vot],
      });
    }
  }

  const allCites = dedupeCites([
    citesMap.primary,
    ...steps.flatMap((s) => s.cite),
    ...issues.flatMap((i) => i.cite),
  ]);

  return {
    systemLabel,
    standard,
    standardLabel: std.label,
    method,
    isSingleZone,
    occupantDiversityD,
    vouCfm,
    vou: qty("flow_air", vouCfm, "cfm"),
    sumVpzCfm,
    vpsCfm,
    vps: qty("flow_air", vpsCfm, "cfm"),
    xs,
    ev,
    votCfm,
    vot: votCfm === null ? null : qty("flow_air", votCfm, "cfm"),
    criticalZoneId,
    criticalZoneName,
    unitOutdoorAirCfm,
    unitMinOutdoorAirCfm,
    unitExhaustCfm,
    unitComparison,
    unitMarginCfm,
    conflicts,
    zones: zoneResults,
    steps,
    issues,
    cites: allCites,
  };
}

// ------------------------------------------------------------------ model helper

export interface MultiZoneFromModelOptions {
  /** Explicit ventilation engine / reader (defaults to `registeredVentilationReader()`). */
  readonly engine?: VentilationReader;
  readonly standard?: VentilationStandardId;
  readonly method?: MultiZoneMethod;
  readonly occupantDiversityD?: number;
  readonly systemPrimaryAirflowVpsCfm?: number;
  /** Optional per-zone primary airflow Vpz overrides (cfm), keyed by zone ElementId. */
  readonly zoneAirflows?: Readonly<Record<string, number>>;
}

function readUnitNumber(elements: Elements, unit: BimElement, paramNames: readonly string[]): number | null {
  for (const name of paramNames) {
    const resolved = resolveField(elements, unit.id, `param.${name}`).value;
    if (typeof resolved === "number" && Number.isFinite(resolved)) return resolved;
    if ("values" in unit && unit.values && typeof unit.values === "object") {
      const raw = (unit.values as Readonly<Record<string, ParamValue>>)[name];
      if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    }
  }
  return null;
}

/** Both the printed coil scenario and the ventilation calculation use the
 * same scheduled flows. Leave absent values null for the caller to flag. */
export function scheduledUnitAirflows(elements: Elements, unit: BimElement) {
  return {
    supplyCfm: readUnitNumber(elements, unit, SCHEDULED_SUPPLY_PARAMS),
    outdoorCfm: readUnitNumber(elements, unit, UNIT_OUTDOOR_AIR_PARAMS),
    minimumOutdoorCfm: readUnitNumber(elements, unit, UNIT_MIN_OUTDOOR_AIR_PARAMS),
  };
}

function readZoneNumber(zone: Zone, paramNames: readonly string[]): number | null {
  const values = zone.values;
  if (!values) return null;
  for (const name of paramNames) {
    const raw = values[name];
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  }
  return null;
}

function readPartText(def: PartTypeDefinition | null, part: PartInstance, name: string): string | null {
  if (def) {
    try {
      const v = paramValue(def, part.values, name);
      if (typeof v === "string" && v.trim() !== "") return v.trim();
    } catch {
      // fall through to instance values
    }
  }
  const raw = part.values[name];
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
}

function isSupplyAirTerminal(def: PartTypeDefinition | null, part: PartInstance): boolean {
  if (def) {
    if (def.category !== "air_terminal") return false;
    try {
      const ducts = resolveConnectors(def, part.values).filter((c) => c.domain === "duct");
      if (ducts.length > 0) return ducts.some((c) => c.systemKind === "supply_air");
    } catch {
      // fall through to connector definitions
    }
    const rawDucts = def.connectors.filter((c) => c.domain === "duct");
    if (rawDucts.length > 0) return rawDucts.some((c) => c.systemKind === "supply_air");
    return true;
  }
  // Minimal model without a PartTypeElement: recognise explicit supply_cfm/airflow when not exhaust/return.
  if (part.values.exhaust_cfm !== undefined || part.values.return_cfm !== undefined) return false;
  return part.values.supply_cfm !== undefined || part.values.airflow !== undefined;
}

function partBelongsToZone(
  elements: Elements,
  part: PartInstance,
  def: PartTypeDefinition | null,
  zone: Zone,
  spaceIds: ReadonlySet<ElementId>,
): boolean {
  const sp = spaceOf(elements, part.id);
  if (sp && spaceIds.has(sp.id)) return true;
  const zoneNameLower = zone.name.trim().toLowerCase();
  const zoneIdLower = zone.id.toLowerCase();
  for (const key of ZONE_NAME_PARAMS) {
    const named = readPartText(def, part, key);
    if (!named) continue;
    const lowered = named.toLowerCase();
    if (lowered === zoneNameLower || lowered === zoneIdLower) return true;
  }
  return false;
}

function sumZoneTerminalSupplyCfm(elements: Elements, zone: Zone, unitId: ElementId): number | null {
  const spaceIds = new Set<ElementId>(spacesOfZone(elements, zone.id).map((s) => s.id));
  let total = 0;
  let found = 0;

  for (const part of elementsOfKind(elements, "part")) {
    if (part.id === unitId) continue;
    const typeEl = elements[part.typeId];
    const def = typeEl?.kind === "part_type" ? typeEl.definition : null;
    if (!isSupplyAirTerminal(def, part)) continue;
    if (!partBelongsToZone(elements, part, def, zone, spaceIds)) continue;
    const cfm = readUnitNumber(elements, part, TERMINAL_SUPPLY_AIRFLOW_PARAMS);
    if (cfm !== null && cfm > 0) {
      total += cfm;
      found += 1;
    }
  }

  return found > 0 ? round6(total) : null;
}

function emptyErrorResult(
  systemLabel: string,
  standard: VentilationStandardId,
  method: MultiZoneMethod,
  occupantDiversityD: number,
  message: string,
): MultiZoneVentilationResult {
  const std = VENTILATION_STANDARDS[standard];
  const cite = standardCite(std, "multiZone");
  return {
    systemLabel,
    standard,
    standardLabel: std.label,
    method,
    isSingleZone: false,
    occupantDiversityD,
    vouCfm: 0,
    vou: qty("flow_air", 0, "cfm"),
    sumVpzCfm: 0,
    vpsCfm: 0,
    vps: qty("flow_air", 0, "cfm"),
    xs: null,
    ev: null,
    votCfm: null,
    vot: null,
    criticalZoneId: null,
    criticalZoneName: null,
    unitOutdoorAirCfm: null,
    unitMinOutdoorAirCfm: null,
    unitExhaustCfm: null,
    unitComparison: "unknown",
    unitMarginCfm: null,
    conflicts: [],
    zones: [],
    steps: [],
    issues: [{ severity: "error", message, cite: [cite] }],
    cites: [cite],
  };
}

/**
 * Evaluate multi-zone system ventilation efficiency (Ev) and required outdoor
 * air intake (Vot) for a serving unit in a BIM model.
 *
 * Reads:
 * - Served zones via `zonesServedBy(elements, unitId)`.
 * - Per-zone Voz, Vbz, Ez, Rp·Pz, and Ra·Az from `opts.engine` or `registeredVentilationReader()`.
 * - Per-zone primary airflow Vpz from (1) `opts.zoneAirflows[zoneId]`, (2) zone parameters
 *   (`zone.values`), (3) supply `air_terminal` parts located in or assigned to the zone, or
 *   (4) for a single-zone system, the serving unit's supply airflow parameter.
 * - Serving unit outdoor air (`UNIT_OUTDOOR_AIR_PARAMS`), stated minimum outdoor air
 *   (`UNIT_MIN_OUTDOOR_AIR_PARAMS`), and exhaust (`UNIT_EXHAUST_PARAMS`).
 */
export function evaluateMultiZoneSystemFromModel(
  elements: Elements,
  unitId: ElementId,
  opts: MultiZoneFromModelOptions = {},
): MultiZoneVentilationResult {
  const method: MultiZoneMethod = opts.method ?? "appendix_a";
  const occupantDiversityD = opts.occupantDiversityD ?? 1.0;
  const reader = opts.engine ?? registeredVentilationReader();
  const fallbackStandard: VentilationStandardId =
    opts.standard ?? (reader instanceof VentilationEngine ? reader.governing.standard : "ashrae_62_1");

  const unit = elements[unitId];
  if (!unit) {
    return emptyErrorResult(unitId, fallbackStandard, method, occupantDiversityD, `Unit "${unitId}" was not found in the model.`);
  }

  const unitMark = "mark" in unit && typeof unit.mark === "string" && unit.mark.trim() !== "" ? unit.mark.trim() : unit.id;

  if (!reader) {
    return emptyErrorResult(unitMark, fallbackStandard, method, occupantDiversityD, VENTILATION_NOT_LOADED);
  }

  const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
  const servedZones = [...zonesServedBy(elements, unitId)].sort(
    (a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

  if (servedZones.length === 0) {
    return emptyErrorResult(
      unitMark,
      fallbackStandard,
      method,
      occupantDiversityD,
      `${unitMark} serves no zones in the model. Assign zones to ${unitMark} (servedBy) before evaluating multi-zone ventilation.`,
    );
  }

  // Resolve standard from opts, else the ventilation reader's governing standard.
  const firstZoneRead = reader.zone(elements, servedZones[0]!.id);
  const standard: VentilationStandardId = opts.standard ?? firstZoneRead?.governing.standard ?? fallbackStandard;

  const { outdoorCfm: unitOutdoorAirCfm, minimumOutdoorCfm: unitMinOutdoorAirCfm, supplyCfm } = scheduledUnitAirflows(elements, unit);
  const unitExhaustCfm = readUnitNumber(elements, unit, UNIT_EXHAUST_PARAMS);
  const unitExplicitVpsCfm = readUnitNumber(elements, unit, UNIT_VPS_PARAMS);
  const unitSupplyCfm =
    supplyCfm ?? readUnitNumber(elements, unit, ["max_cfm"]) ??
    ("totalCfm" in unit && typeof unit.totalCfm === "number" && Number.isFinite(unit.totalCfm) && unit.totalCfm > 0 ? unit.totalCfm : null);

  const missingMessages: string[] = [];
  const zoneInputs: MultiZoneZoneInput[] = [];

  for (const z of servedZones) {
    const zv = reader.zone(elements, z.id);
    const zStd = zv?.standards[standard] ?? null;
    if (!zStd || zStd.voz === null) {
      const detail =
        zStd && zStd.missing.length > 0
          ? zStd.missing.map((m) => `${m.label} (${m.reason})`).join("; ")
          : "no calculable spaces in zone";
      missingMessages.push(`${z.name}: zone outdoor air Voz is unavailable (${detail}).`);
      continue;
    }

    const vozCfm = round6(to(zStd.voz, "cfm"));

    // Gather per-space Vbz, Rp·Pz, and Ra·Az when available from the reader.
    const zoneSpaces = spacesOfZone(elements, z.id);
    let sumVbzCfm = 0;
    let sumRpPzCfm = 0;
    let sumRaAzCfm = 0;
    let hasAllSpaces = zoneSpaces.length > 0;
    let hasAllComponents = zoneSpaces.length > 0;

    for (const sp of zoneSpaces) {
      const sv = reader.space(elements, sp.id);
      const sStd = sv?.standards[standard];
      if (!sv || !sStd || sStd.vbz === null) {
        hasAllSpaces = false;
        hasAllComponents = false;
        break;
      }
      sumVbzCfm += to(sStd.vbz, "cfm");
      if (sStd.status === "not_required") {
        continue;
      }
      const areaFt2 = sv.areaM2 === null ? null : convert(sv.areaM2, "m2", "ft2");
      if ((sStd.rp && sv.occupants === null) || (sStd.ra && areaFt2 === null)) {
        hasAllComponents = false;
      } else {
        sumRpPzCfm += sStd.rp && sv.occupants !== null ? to(sStd.rp.value, "cfm/occ") * sv.occupants : 0;
        sumRaAzCfm += sStd.ra && areaFt2 !== null ? to(sStd.ra.value, "cfm/ft2") * areaFt2 : 0;
      }
    }

    const vbzCfm = hasAllSpaces ? round6(sumVbzCfm) : vozCfm;
    const ez = vozCfm > 0 && hasAllSpaces ? round6(vbzCfm / vozCfm) : 1;

    // Resolve zone primary airflow Vpz: explicit override -> zone params -> supply air terminals -> single-zone unit fallback.
    const overrideVpz = opts.zoneAirflows?.[z.id];
    const zoneParamVpz = readZoneNumber(z, ZONE_PRIMARY_AIRFLOW_PARAMS);
    const terminalVpz = sumZoneTerminalSupplyCfm(elements, z, unitId);
    const singleZoneUnitVpz = servedZones.length === 1 ? unitSupplyCfm : null;
    const vpz = overrideVpz ?? zoneParamVpz ?? terminalVpz ?? singleZoneUnitVpz;

    if (vpz === null || !Number.isFinite(vpz) || vpz <= 0) {
      missingMessages.push(
        `${z.name}: zone primary airflow Vpz is missing. Set a supply/primary airflow parameter on the zone (${ZONE_PRIMARY_AIRFLOW_PARAMS[0]} / supply_cfm) or place supply air_terminal parts in its spaces.`,
      );
      continue;
    }

    const vdz = readZoneNumber(z, ZONE_DISCHARGE_AIRFLOW_PARAMS);
    const ep = readZoneNumber(z, ZONE_EP_PARAMS);
    const er = readZoneNumber(z, ZONE_ER_PARAMS);

    zoneInputs.push({
      zoneId: z.id,
      name: z.name,
      vozCfm,
      vbzCfm,
      ...(hasAllComponents ? { rpPzCfm: round6(sumRpPzCfm), raAzCfm: round6(sumRaAzCfm) } : {}),
      ez,
      primaryAirflowVpzCfm: vpz,
      ...(vdz !== null ? { dischargeAirflowVdzCfm: vdz } : {}),
      ...(ep !== null ? { primaryAirFractionEp: ep } : {}),
      ...(er !== null ? { localRecirculationEr: er } : {}),
    });
  }

  if (missingMessages.length > 0) {
    const std = VENTILATION_STANDARDS[standard];
    const cite = standardCite(std, servedZones.length === 1 ? "singleZone" : "multiZone");
    return {
      systemLabel: unitMark,
      standard,
      standardLabel: std.label,
      method,
      isSingleZone: servedZones.length === 1,
      occupantDiversityD,
      vouCfm: 0,
      vou: qty("flow_air", 0, "cfm"),
      sumVpzCfm: 0,
      vpsCfm: 0,
      vps: qty("flow_air", 0, "cfm"),
      xs: null,
      ev: null,
      votCfm: null,
      vot: null,
      criticalZoneId: null,
      criticalZoneName: null,
      unitOutdoorAirCfm,
      unitMinOutdoorAirCfm,
      unitExhaustCfm,
      unitComparison: "unknown",
      unitMarginCfm: null,
      conflicts: [],
      zones: [],
      steps: [],
      issues: missingMessages.map((message) => ({ severity: "error", message, cite: [cite] })),
      cites: [cite],
    };
  }

  const vpsOverride = opts.systemPrimaryAirflowVpsCfm ?? unitExplicitVpsCfm ?? undefined;

  const result = evaluateMultiZoneVentilation({
    systemLabel: unitMark,
    standard,
    method,
    occupantDiversityD,
    ...(vpsOverride !== undefined ? { systemPrimaryAirflowVpsCfm: vpsOverride } : {}),
    unitOutdoorAirCfm,
    unitMinOutdoorAirCfm,
    unitExhaustCfm,
    zones: zoneInputs,
  });
  // The use rows (and so their recirculation limits) are the first-party engine's; another pack's reader has none to read.
  if (!(reader instanceof VentilationEngine) || result.zones.length === 0) return result;
  if (!result.zones.some((z) => spacesOfZone(elements, z.zoneId as ElementId).some((sp) => reader.useRowOf(sp)?.recirculation))) return result;
  // Exhaust drawn for one zone alone: a fan shared by several zones isn't split between them, so it counts for none.
  const drawnExhaust = new Map<string, number>();
  for (const c of pressurizationOf(elements).contributors) {
    const zoneId = c.zoneIds.length === 1 ? c.zoneIds[0] : undefined;
    if (c.role !== "exhaust" || c.value === null || zoneId === undefined) continue;
    drawnExhaust.set(zoneId, (drawnExhaust.get(zoneId) ?? 0) + to(c.value, "cfm"));
  }
  const recirculation = checkRecirculation({
    systemLabel: unitMark,
    systemSupplyCfm: result.vpsCfm,
    unitOutdoorAirCfm,
    zones: result.zones.map((z): RecirculationZone => ({
      zoneId: z.zoneId,
      name: z.name,
      supplyCfm: z.primaryAirflowVpzCfm,
      drawnExhaustCfm: drawnExhaust.get(z.zoneId) ?? null,
      spaces: spacesOfZone(elements, z.zoneId as ElementId).map((sp) => {
        const limit = reader.useRowOf(sp)?.recirculation;
        const read = limit ? reader.space(elements, sp.id) : null;
        // The exhaust the governing standard asks for, else the one the library's own citation gives.
        const exhaust = read ? (read.standards[standard].exhaust ?? Object.values(read.standards).find((r) => r.exhaust !== null)?.exhaust ?? null) : null;
        return {
          spaceId: sp.id,
          label: read?.label ?? sp.id,
          useName: read?.useName ?? null,
          limit: limit ? { maxSupplyFraction: limit.maxSupplyFraction, cite: useRowCite(limit.cite) } : null,
          requiredExhaustCfm: exhaust === null ? null : to(exhaust, "cfm"),
        };
      }),
    })),
  });
  if (recirculation.steps.length === 0 && recirculation.issues.length === 0) return result;
  return {
    ...result,
    recirculation,
    steps: [...result.steps, ...recirculation.steps],
    issues: [...result.issues, ...recirculation.issues],
    cites: dedupeCites([...result.cites, ...recirculation.steps.flatMap((s) => s.cite), ...recirculation.issues.flatMap((i) => i.cite)]),
  };
}
