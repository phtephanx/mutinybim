// SPDX-License-Identifier: Apache-2.0

import {
  asRevision,
  DEFAULT_SETTINGS,
  finite,
  locked,
  spaceMeasure,
  type BimElement,
  type DependencySignature,
  type ModelState,
  type ProviderField,
} from "@permitzip/bim-kernel";
import {
  resolveSpaceInternalLoads,
  type LoadAssumptionSource,
  type ResolvedSpaceInternalLoads,
} from "@permitzip/bim-pack-thermal";

/**
 * Live calculated thermal internal-load fields on `gen.space`, paired beside
 * the human-editable `mechanical.*` parameters (`PARAMETER_SET_POINT`) so
 * Excel-style Space Thermal Loads schedules show both editable overrides and
 * resolved effective ASHRAE 90.1 / EnergyPlus 26.1 values in real time.
 */

const SPACE = ["gen.space"];
const DEPS: DependencySignature = { elementKinds: ["space", "room", "load_point"] };

type Elements = Readonly<Record<string, BimElement>>;

function asModel(elements: Elements): ModelState {
  return {
    modelId: "",
    revision: asRevision(0),
    connections: [],
    settings: DEFAULT_SETTINGS,
    elements,
  };
}

function resolvedForSpace(el: BimElement, elements: Elements): ResolvedSpaceInternalLoads | null {
  if (el.kind !== "space") return null;
  const areaM2 = spaceMeasure(elements, el.id)?.areaM2;
  if (typeof areaM2 !== "number" || !Number.isFinite(areaM2) || areaM2 <= 0) return null;
  return resolveSpaceInternalLoads(asModel(elements), el, areaM2);
}

function sourceLabel(src: LoadAssumptionSource): string {
  switch (src) {
    case "authored":
      return "Authored";
    case "space_use":
      return "ASHRAE 90.1 Use";
    case "load_point":
      return "Load Point";
    case "run_override":
      return "Run override";
    case "ashrae_default":
      return "ASHRAE Default";
  }
}

function combinedBasisLabel(loads: ResolvedSpaceInternalLoads): string {
  const l = sourceLabel(loads.sources.lighting);
  const e = sourceLabel(loads.sources.equipment);
  return l === e ? l : `L:${l} / P:${e}`;
}

export const THERMAL_SPACE_FIELDS: readonly ProviderField[] = [
  {
    path: "thermal.resolved_lpd",
    label: "Effective LPD",
    classes: SPACE,
    valueType: "quantity",
    kind: "power_per_area",
    unit: "W/m2",
    aggregation: "none",
    writer: locked("Edit Lighting power density (LPD) to override the space use's ASHRAE 90.1 allowance."),
    deps: DEPS,
    group: "Thermal",
    read: (el, ctx) => finite(resolvedForSpace(el, ctx.elements)?.lpdWPerM2 ?? null),
  },
  {
    path: "thermal.resolved_plug_load",
    label: "Effective plug load density",
    classes: SPACE,
    valueType: "quantity",
    kind: "power_per_area",
    unit: "W/m2",
    aggregation: "none",
    writer: locked("Edit Plug / equipment load density (EPD) to override the space use's plug-load density."),
    deps: DEPS,
    group: "Thermal",
    read: (el, ctx) => finite(resolvedForSpace(el, ctx.elements)?.plugLoadWPerM2 ?? null),
  },
  {
    path: "thermal.lighting_w",
    label: "Lighting heat gain",
    classes: SPACE,
    valueType: "quantity",
    kind: "power_real",
    unit: "W",
    aggregation: "sum",
    writer: locked("Calculated as Effective LPD × floor area; edit LPD override to change."),
    deps: DEPS,
    group: "Thermal",
    read: (el, ctx) => finite(resolvedForSpace(el, ctx.elements)?.lightingW ?? null),
  },
  {
    path: "thermal.plug_load_w",
    label: "Plug / equipment heat gain",
    classes: SPACE,
    valueType: "quantity",
    kind: "power_real",
    unit: "W",
    aggregation: "sum",
    writer: locked("Calculated as Effective plug load density × floor area; edit Plug override to change."),
    deps: DEPS,
    group: "Thermal",
    read: (el, ctx) => finite(resolvedForSpace(el, ctx.elements)?.equipmentW ?? null),
  },
  {
    path: "thermal.load_basis",
    label: "Internal load basis",
    classes: SPACE,
    valueType: "text",
    writer: locked("Shows whether LPD & plug loads come from authored overrides, space-use ASHRAE 90.1 rates, or defaults."),
    deps: DEPS,
    group: "Thermal",
    read: (el, ctx) => {
      const r = resolvedForSpace(el, ctx.elements);
      return r ? combinedBasisLabel(r) : null;
    },
  },
];
