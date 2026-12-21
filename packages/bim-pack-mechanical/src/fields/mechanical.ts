import type { Kind, UnitCode } from "@permitzip/bim-units";
import { isSourceConnector, resolveConnectors, terminalFlowOf, EXHAUST_CFM_PARAMS, finite, locked, MAKEUP_AIR_CFM_PARAMS, OUTDOOR_AIR_CFM_PARAMS, resolvedNumber, resolveField, typeParam, type FieldProvider, type FieldReader, type ProviderField } from "@permitzip/bim-kernel";
import { PRESSURIZATION_FIELDS } from "./pressurization";
import { VENDOR_FIELDS } from "./vendor";

/**
 * `own.*`: what an item itself draws (SCHEDULES-PLAN §5d), summed on its own
 * system and never on the systems it serves. Gas input (`own.mbh`) is the gas
 * provider's; electrical load reads the circuit engine through the resolver;
 * nameplate values read the part's parameters by their library names.
 */

const EQUIPMENT = ["mep.equipment"];

/** The first of `names` the part has a number for (instance value, else its type's). */
function firstParam(names: readonly string[]): FieldReader {
  return (el, ctx) => {
    for (const n of names) {
      const v = finite(resolveField(ctx.elements, el.id, `param.${n}`).value);
      if (v !== null) return v;
    }
    return null;
  };
}

const nameplate = (path: string, label: string, kind: Kind, unit: UnitCode, names: readonly string[]): ProviderField => ({
  path,
  label,
  classes: EQUIPMENT,
  valueType: "quantity",
  kind,
  unit,
  writer: typeParam(names[0] as string),
  deps: { elementKinds: ["part", "part_type"] },
  group: "Own load",
  read: firstParam(names),
});

export const MECHANICAL_FIELD_PROVIDER: FieldProvider = {
  id: "mep.mechanical",
  fields: [
    // IFC 4.3 Pset_DuctSegmentTypeCommon permits occurrence overrides.
    ...(["width", "height", "diameter"] as const).map((dimension): ProviderField => ({
      path: `run.${dimension}`,
      label: `Nominal ${dimension}`,
      classes: ["mep.duct"],
      valueType: "quantity",
      kind: "length",
      unit: "mm",
      storedUnit: "mm",
      writer: locked("Read from the run size."),
      deps: { elementKinds: ["run_segment"] },
      ifc: { pset: "Pset_DuctSegmentTypeCommon", property: dimension === "height" ? "NominalHeight" : "NominalDiameterOrWidth" },
      read: (el) => {
        if (el.kind !== "run_segment") return null;
        const size = el.size;
        if (dimension === "diameter") return size.shape === "round" ? size.diameter : null;
        return size.shape === "rect" || size.shape === "oval" ? size[dimension] : null;
      },
    })),

    {
      path: "own.va",
      label: "Electrical load",
      classes: EQUIPMENT,
      valueType: "quantity",
      kind: "power_apparent",
      unit: "VA",
      writer: locked("Read from its electrical connectors and connection type."),
      deps: { elementKinds: ["part", "part_type", "service_link", "service_catalog"] },
      group: "Own load",
      read: resolvedNumber("load"),
    },
    nameplate("own.hp", "Motor", "power_mechanical", "hp", ["motor_hp", "hp"]),
    nameplate("own.mca", "Minimum circuit ampacity", "current", "A", ["mca"]),
    nameplate("own.mocp", "Maximum overcurrent protection", "current", "A", ["mocp"]),
    {
      path: "supply.terminal_flow",
      label: "Connected supply terminals vs scheduled outlet flow",
      classes: ["mep.mechanical_equipment"],
      valueType: "text",
      group: "Airflow",
      writer: locked("Calculated from the unit outlet and joined supply terminals."),
      deps: { elementKinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system", "service_catalog", "load_point"] },
      read: (el, { elements }) => {
        if (el.kind !== "part") return null;
        const type = elements[el.typeId];
        if (type?.kind !== "part_type") return null;
        const outlets = resolveConnectors(type.definition, el.values).filter((c) =>
          c.systemKind === "supply_air" && el.links?.[c.id] && isSourceConnector(elements, el, c.id));
        if (!outlets.length) return null;
        return outlets.map((c) => {
          const row = terminalFlowOf(elements, el, c.id);
          const prefix = outlets.length > 1 ? c.id + " " : "";
          if (row.sharedWith.length) return prefix + "Shared supply";
          if (row.incomplete || row.unknownTerminals) return prefix + "At least " + row.connectedFlow + " CFM (incomplete)";
          const verdict = row.difference === null ? "no schedule" : row.state === "matches" ? "matches"
            : Math.abs(row.difference) + " " + (row.state === "over" ? "over" : "short");
          return prefix + row.connectedFlow + " CFM (" + verdict + ")";
        }).join(", ");
      },
    },
    nameplate("own.cfm", "Supply airflow", "flow_air", "cfm", ["supply_cfm", "airflow", "supply_airflow"]),
    nameplate("own.gpm", "Design flow", "flow_liquid", "gpm", ["gpm", "flow_gpm"]),
    // What the part moves into or out of the building (balance/pressurization.ts reads the same names).
    nameplate("own.exhaust_cfm", "Exhaust airflow", "flow_air", "cfm", EXHAUST_CFM_PARAMS),
    nameplate("own.makeup_air_cfm", "Makeup airflow", "flow_air", "cfm", MAKEUP_AIR_CFM_PARAMS),
    nameplate("own.outdoor_cfm", "Outdoor airflow", "flow_air", "cfm", OUTDOOR_AIR_CFM_PARAMS),
    ...PRESSURIZATION_FIELDS,
    ...VENDOR_FIELDS,
  ],
};
