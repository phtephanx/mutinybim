// SPDX-License-Identifier: Apache-2.0

import { canonicalBytes, payloadDigest, siteOf, utf8Bytes, type ModelState } from "@permitzip/bim-kernel";
import { measure, measureIn, type Kind, type UnitFor } from "@permitzip/bim-units";
import { compileModelToEpJson, type EpJsonCompileResult } from "../epjson/compiler";
import { validateEpJsonDocument } from "../epjson/schema-check";
import { resolveSpaceDesignOutdoorAir, resolveSpaceInternalLoads, type DesignOutdoorAirSource, type LoadAssumptionSource } from "../internal-loads";

export interface ThermalDesignDayBasis {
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
    /** `outdoorAir` is `"ventilation_calc"` when the governing ventilation result (Voz) set the figure. */
    readonly sources: Readonly<Record<"occupants" | "lighting" | "equipment" | "infiltration", LoadAssumptionSource>> & { readonly outdoorAir: DesignOutdoorAirSource };
  }[];
  readonly missingFacts: readonly { readonly fact: string; readonly spaceId?: string }[];
  readonly compileWarnings: readonly string[];
  readonly schemaErrors: readonly string[];
}

export interface ThermalEvidenceQuantity<K extends Kind, U extends UnitFor<K>> {
  readonly kind: K;
  readonly value: number;
  readonly unit: U;
}

/** Carry the parsed or normalized unit, and validate it through the units package. */
function reading<K extends Kind, U extends UnitFor<K>>(kind: K, value: number, unit: U): ThermalEvidenceQuantity<K, U> {
  const validated = measure(kind, value, unit);
  return { kind, value: measureIn(validated, unit), unit };
}

/** Describe the same compiler inputs without dispatching them, including missing authored facts. */
export function thermalDesignDayBasis(
  model: ModelState,
  compiled: EpJsonCompileResult = compileModelToEpJson(model),
): ThermalDesignDayBasis {
  // Compile options can override the default. Bind the receipt to the version in the hashed document.
  const versions = compiled.epJson.Version;
  const entries: unknown[] = versions && typeof versions === "object" ? Object.values(versions) : [];
  const version = entries.length === 1 ? entries[0] : undefined;
  const epJsonVersion = version && typeof version === "object" && "version_identifier" in version
    && typeof version.version_identifier === "string" ? version.version_identifier : "";
  const site = siteOf(model);
  const designSource = site.designConditions?.length ? "authored" : "compiler_default";
  const missingFacts: { fact: string; spaceId?: string }[] = [];
  if (!site.location) missingFacts.push({ fact: "site_location" });
  if (designSource === "compiler_default") missingFacts.push({ fact: "site_design_conditions" });
  const expectedZones = Array.from(compiled.zoneNameToSpaceId, ([zoneName, spaceId]) => ({ zoneName, spaceId }));
  const zones: ThermalDesignDayBasis["zones"][number][] = [];
  const boundaryBySpaceId = new Map(compiled.boundaries.spaces.map((s) => [s.spaceId, s]));
  for (const { spaceId } of expectedZones) {
    const boundary = boundaryBySpaceId.get(spaceId);
    const space = model.elements[spaceId];
    if (!boundary || space?.kind !== "space") {
      missingFacts.push({ fact: "native_space", spaceId });
      continue;
    }
    const loads = resolveSpaceInternalLoads(model, space, boundary.floorAreaM2, {
      infiltrationAch: compiled.infiltrationAch,
      hasExteriorExposure: boundary.surfaces.some((surface) => surface.adjacency.kind === "outside"),
    });
    // The outdoor air the compiler wrote for this zone: the governing ventilation result when there is one.
    const outdoorAir = compiled.designOutdoorAir.get(spaceId) ?? resolveSpaceDesignOutdoorAir(model, spaceId, loads);
    const sources = { ...loads.sources, outdoorAir: outdoorAir.source };
    for (const [field, source] of Object.entries(sources)) {
      if (source === "ashrae_default") missingFacts.push({ fact: field, spaceId });
    }
    zones.push({
      spaceId, floorArea: reading("area", boundary.floorAreaM2, "m2"), occupants: reading("count", loads.occupants, "ea"),
      lighting: reading("power_real", loads.lightingW, "W"), equipment: reading("power_real", loads.equipmentW, "W"),
      infiltration: reading("air_change_rate", loads.infiltrationAch, "ACH"), outdoorAir: reading("flow_air", outdoorAir.m3PerS, "m3/s"),
      sources,
    });
  }
  if (expectedZones.length === 0) missingFacts.push({ fact: "thermal_zones" });
  return {
    schema: "thermal-design-day-basis/1", method: "energyplus_design_day_zone_sensible_sizing",
    modelId: model.modelId, modelRevision: model.revision, epJsonVersion, epJsonDigest: compiled.digest,
    expectedZones, siteLocation: site.location ? "authored" : "compiler_default", zones, missingFacts,
    designDays: compiled.designConditions.map((day) => ({
      id: day.id, source: designSource, dryBulb: reading("temperature", day.dryBulbC, "degC"),
      ...(day.wetBulbC !== undefined ? { wetBulb: reading("temperature", day.wetBulbC, "degC") } : {}),
    })),
    compileWarnings: compiled.warnings,
    schemaErrors: validateEpJsonDocument(compiled.epJson).errors.map((e) => e.path + ": " + e.message),
  };
}

interface NativeDesignDayOutput {
  readonly inputDigest?: string;
  readonly runMode?: "design_day" | "weather_file";
  readonly engineVersion?: string;
  readonly errText?: string;
  readonly tabularCsv?: string;
}

interface NativeSizingRow {
  readonly calculatedSensible: ThermalEvidenceQuantity<"thermal_power", "W">;
  readonly userSensible: ThermalEvidenceQuantity<"thermal_power", "W">;
  readonly calculatedAirflow: ThermalEvidenceQuantity<"flow_air", "m3/s">;
  readonly userAirflow: ThermalEvidenceQuantity<"flow_air", "m3/s">;
  readonly designDayName: string | null;
}

export type NativeDesignDayReceipt = {
  readonly schema: "native-design-day-receipt/1";
  readonly basis: ThermalDesignDayBasis;
} & (
  | { readonly state: "unresolved"; readonly problems: readonly string[] }
  | {
    readonly state: "read_back";
    readonly engine: "energyplus_native";
    readonly engineBuild: string;
    readonly csvDigest: string;
    readonly normalizedDigest: string;
    readonly zones: readonly {
      readonly spaceId: string; readonly zoneName: string; readonly heating: NativeSizingRow; readonly cooling: NativeSizingRow;
    }[];
  }
);

function csvCells(line: string): string[] | null {
  const cells: string[] = [];
  // Native sizing rows are single-line records. Preserve escaped commas/quotes in labels.
  const quotedOrPlain = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  while (true) {
    const match = quotedOrPlain.exec(line);
    if (!match) return null;
    cells.push((match[1]?.replaceAll('""', '"') ?? match[2] ?? "").trim());
    if (match[3] !== ",") break;
  }
  return cells;
}

function measuredNumber(cell?: string): number | undefined {
  if (!cell || !/^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(cell)) return undefined;
  const n = Number(cell);
  return Number.isFinite(n) ? n : undefined;
}

const COOLING = "Zone Sensible Cooling";
const HEATING = "Zone Sensible Heating";
const REQUIRED_COLUMNS = [
  "Calculated Design Load [W]", "User Design Load [W]", "Calculated Design Air Flow [m3/s]", "User Design Air Flow [m3/s]", "Design Day Name",
] as const;

function nativeSizingTable(csv: string, title: typeof COOLING | typeof HEATING, known: ReadonlySet<string>) {
  const problems: string[] = [];
  const rows = new Map<string, NativeSizingRow>();
  const lines = csv.split(/\r?\n/);
  const starts = lines.flatMap((line, i) => line.trim() === title ? [i] : []);
  if (starts.length !== 1) return { rows, problems: [title + ": expected exactly one native report table."] };
  let at = starts[0]! + 1;
  while (lines[at]?.trim() === "") at++;
  const header = csvCells(lines[at] ?? "");
  if (!header || REQUIRED_COLUMNS.some((label) => header.filter((h) => h === label).length !== 1)) {
    return { rows, problems: [title + ": required columns with units W and m3/s are missing or ambiguous."] };
  }
  const [calculatedLoad, userLoad, calculatedFlow, userFlow, designDay] = REQUIRED_COLUMNS.map((h) => header.indexOf(h));
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line.startsWith(",")) break;
    const cols = csvCells(line);
    const key = cols?.[1]?.toUpperCase();
    if (!cols || !key || !known.has(key) || rows.has(key)) {
      problems.push(title + ": unknown, unreadable or duplicate zone row " + (key ?? "(unnamed)") + ".");
      continue;
    }
    const watts = measuredNumber(cols[calculatedLoad!]);
    const userWatts = measuredNumber(cols[userLoad!]);
    const flow = measuredNumber(cols[calculatedFlow!]);
    const userFlowValue = measuredNumber(cols[userFlow!]);
    if (watts === undefined || userWatts === undefined || flow === undefined || userFlowValue === undefined) {
      problems.push(title + ": missing numeric sizing values for " + key + ".");
      continue;
    }
    rows.set(key, {
      calculatedSensible: reading("thermal_power", watts, "W"), userSensible: reading("thermal_power", userWatts, "W"),
      calculatedAirflow: reading("flow_air", flow, "m3/s"), userAirflow: reading("flow_air", userFlowValue, "m3/s"),
      designDayName: cols[designDay!] || null,
    });
  }
  for (const key of known) if (!rows.has(key)) problems.push(title + ": no sizing data for " + key + ".");
  return { rows, problems };
}

/** Bind whole native sizing tables to the compiled zones, never substituting a zero or guessed component. */
export function nativeDesignDayReceipt(basis: ThermalDesignDayBasis, output: NativeDesignDayOutput): NativeDesignDayReceipt {
  const header = { schema: "native-design-day-receipt/1" as const, basis };
  const missing = (problems: readonly string[]): NativeDesignDayReceipt => ({ ...header, state: "unresolved", problems });
  if (basis.schemaErrors.length || !basis.expectedZones.length) return missing(["There is no valid compiled zone set."]);
  if (output.inputDigest !== basis.epJsonDigest || output.runMode !== "design_day") {
    return missing(["The worker did not report this exact epJSON input and design-day mode."]);
  }
  const build = /^Program Version,EnergyPlus,\s*Version\s+([^,\s]+),/m.exec(output.errText ?? "")?.[1];
  const majorMinor = build?.split(".").slice(0, 2).join(".");
  const completed = /EnergyPlus Completed Successfully--\s*\d+ Warning;\s*0 Severe Errors;/i.test(output.errText ?? "");
  if (!build || majorMinor !== basis.epJsonVersion || !output.engineVersion || build.split("-")[0] !== output.engineVersion || !completed) {
    return missing(["The exact EnergyPlus build or successful completion without severe errors was not confirmed."]);
  }
  if (!output.tabularCsv) return missing(["The worker did not return native EnergyPlus sizing tables."]);
  const known = new Set(basis.expectedZones.map((z) => z.zoneName.toUpperCase()));
  if (known.size !== basis.expectedZones.length) return missing(["Compiled zone names are ambiguous after EnergyPlus case folding."]);
  const heat = nativeSizingTable(output.tabularCsv, HEATING, known);
  const cool = nativeSizingTable(output.tabularCsv, COOLING, known);
  if (heat.problems.length > 0 || cool.problems.length > 0) return missing([...heat.problems, ...cool.problems]);
  const zones = basis.expectedZones.map(({ spaceId, zoneName }) => ({
    spaceId, zoneName, heating: heat.rows.get(zoneName.toUpperCase())!, cooling: cool.rows.get(zoneName.toUpperCase())!,
  }));
  const result = { engine: "energyplus_native" as const, engineBuild: build, zones };
  return {
    ...header, state: "read_back", ...result,
    csvDigest: payloadDigest(utf8Bytes(output.tabularCsv)),
    normalizedDigest: payloadDigest(canonicalBytes({ basis, ...result })),
  };
}
