// SPDX-License-Identifier: Apache-2.0
import type { PartSection, PartSectionLink, PartTypeDefinition } from "@permitzip/bim-kernel";
import { HVAC_RATING_PARAMS } from "./hvac-product-data";

/**
 * A packaged unit's air path as part sections: outdoor air and return air meet
 * in the mixing box, then pass the filter, fan, coils and heat to the supply.
 * The kernel draws a cutaway from the sections (`composePartSchematic`) and the
 * energy model reads the same ones, so the drawing and the model agree.
 */
export interface UnitAirPathSpec {
  /** Fan before (`blow_through`) or after (`draw_through`) the cooling coil. */
  readonly fan: "blow_through" | "draw_through";
  /** True: the outdoor and return dampers modulate for free cooling. False: a fixed minimum outdoor position. */
  readonly economizer: boolean;
  /**
   * Outdoor dry bulb (°F) and enthalpy (Btu/lb) above which the economizer returns to minimum outdoor air. The sequence of
   * operation and the energy model both read these. Leave out what the unit's controls don't state.
   */
  readonly economizerHighLimitF?: number;
  readonly economizerHighLimitBtuLb?: number;
  /** One motor linked to both economizer dampers, or a motor on each. Leave out when the product data doesn't say. */
  readonly damperActuators?: "linked" | "separate";
  /** How extra air leaves the unit. Leave out when the unit has no relief. */
  readonly relief?: "barometric" | "powered";
  readonly filterMerv?: number;
  /** A coil after the cooling coil that puts heat back to hold humidity. */
  readonly reheat?: "hot_gas" | "electric";
  readonly heat?: "electric" | "gas";
  /** Compressor stages. Leave out when the product data doesn't say. */
  readonly coolingStages?: number;
  /** Where duct smoke detectors are. */
  readonly smokeDetectors?: readonly ("supply" | "return")[];
  /**
   * The unit's duct connectors. Supply and return default to `sa` and `ra`. Name the outdoor air and relief
   * connectors when the type has them: the coil load calculation starts the outdoor air at its connector.
   */
  readonly connectors?: { readonly supply?: string; readonly return?: string; readonly outdoor?: string; readonly relief?: string };
}

export type UnitAirPath = Required<Pick<PartTypeDefinition, "sections" | "sectionLinks" | "schematic">>;

const BOX_H = 11;
const GAP = 6;
/** Room inside each end of the cabinet for a numbered air state. */
const PAD_X = 7;
/** What the kernel's own row uses: the cabinet is never narrower than all its sections in one row. */
const KERNEL_GAP = 3.5;

interface Draft {
  readonly section: Omit<PartSection, "schematic">;
  readonly label: string;
  readonly widthMm: number;
}
const draft = (id: string, name: string, role: string, label: string, widthMm: number, params?: PartSection["params"]): Draft => ({ section: { id, name, role, ...(params ? { params } : {}) }, label, widthMm });

export function unitAirPath(spec: UnitAirPathSpec): UnitAirPath {
  const supplyPort = spec.connectors?.supply ?? "sa";
  const returnPort = spec.connectors?.return ?? "ra";
  const smoke = new Set(spec.smokeDetectors ?? []);
  const detector = (where: "supply" | "return"): Draft => draft(`${where}_smoke`, `Duct smoke detector, ${where}`, "smoke_detector", "SD", 10);

  const control = { control: spec.economizer ? "modulating" : "fixed", ...(spec.economizer && spec.damperActuators ? { actuators: spec.damperActuators } : {}) };
  const limits = {
    ...(spec.economizerHighLimitF !== undefined ? { [HVAC_RATING_PARAMS.economizerHighLimitF]: spec.economizerHighLimitF } : {}),
    ...(spec.economizerHighLimitBtuLb !== undefined ? { [HVAC_RATING_PARAMS.economizerHighLimitBtuLb]: spec.economizerHighLimitBtuLb } : {}),
  };
  if (!spec.economizer && Object.keys(limits).length > 0) throw new Error("unitAirPath: a unit with no economizer has no economizer high limit. Set economizer: true or leave the limit out.");
  const outdoor: readonly [Draft, Draft] = [
    draft("oa_hood", "Outdoor air hood", "intake", "OA", 10),
    draft("oa_damper", spec.economizer ? "Outdoor air damper, modulating" : "Outdoor air damper, fixed minimum", "damper", spec.economizer ? "MOD" : "MIN", 9, { ...control, ...(spec.economizer ? { economizer: true, ...limits } : {}) }),
  ];
  const ret: readonly [Draft, ...Draft[]] = [
    draft("return_air", "Return air inlet", "return", "RA", 10),
    ...(smoke.has("return") ? [detector("return")] : []),
    draft("ra_damper", "Return air damper", "damper", spec.economizer ? "MOD" : "RA", 9, control),
  ];
  const relief = spec.relief === "powered" ? draft("relief", "Powered relief", "powered_exhaust", "PE", 12) : spec.relief === "barometric" ? draft("relief", "Barometric relief damper", "relief", "RLF", 10) : null;
  const fan = draft("supply_fan", "Supply fan", "fan", "SF", 12);
  const main: readonly [Draft, ...Draft[]] = [
    draft("mixing_box", spec.economizer ? "Economizer mixing box" : "Mixing box", "mixing_box", spec.economizer ? "ECON" : "MIX", 12),
    draft("filter", "Filter", "filter", spec.filterMerv !== undefined ? `M${Math.round(spec.filterMerv)}` : "FLT", 10, spec.filterMerv !== undefined ? { merv: spec.filterMerv } : undefined),
    ...(spec.fan === "blow_through" ? [fan] : []),
    draft("cooling_coil", "DX cooling coil", "cooling_coil", "DX", 11, { medium: "dx", ...(spec.coolingStages !== undefined ? { stages: spec.coolingStages } : {}) }),
    ...(spec.reheat ? [draft("reheat_coil", spec.reheat === "hot_gas" ? "Hot gas reheat coil" : "Electric reheat coil", "reheat", spec.reheat === "hot_gas" ? "HGR" : "ERH", 11, { medium: spec.reheat })] : []),
    ...(spec.fan === "draw_through" ? [fan] : []),
    ...(spec.heat ? [draft("heating_section", spec.heat === "electric" ? "Electric heat" : "Gas heat", "heating_coil", spec.heat === "electric" ? "EH" : "GAS", 11, { medium: spec.heat })] : []),
    ...(smoke.has("supply") ? [detector("supply")] : []),
  ];

  // The return comes in along the top row, over the unit from the duct side; the outdoor air along the bottom row.
  const all = [...ret, ...outdoor, ...(relief ? [relief] : []), ...main];
  const row = relief ? BOX_H + 4.5 : (BOX_H + GAP) / 2;
  // The outdoor sections and the relief sit in the last columns before the mixing box.
  const before = ret.length;
  const outdoorAt = before - outdoor.length;
  const column = (i: number): number => Math.max(outdoor[i - outdoorAt]?.widthMm ?? 0, ret[i]?.widthMm ?? 0, i === before - 1 ? (relief?.widthMm ?? 0) : 0);
  const widths = [...ret.map((_, i) => column(i)), ...main.map((d) => d.widthMm)];
  const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);
  const inner = Math.max(sum(widths) + GAP * (widths.length - 1), sum(all.map((d) => d.widthMm)) + KERNEL_GAP * (all.length - 1));
  const gap = (inner - sum(widths)) / (widths.length - 1);
  const x = (i: number): number => round(-inner / 2 + sum(widths.slice(0, i)) + gap * i + (widths[i] ?? 0) / 2);
  const placed = (d: Draft, at: readonly [number, number]): PartSection => ({ ...d.section, schematic: { label: d.label, widthMm: d.widthMm, heightMm: BOX_H, at: [at[0], at[1]] } });

  const sections: PartSection[] = [
    ...ret.map((d, i) => placed(d, [x(i), row])),
    ...outdoor.map((d, i) => placed(d, [x(i + outdoorAt), -row])),
    ...(relief ? [placed(relief, [x(before - 1), 0])] : []),
    ...main.map((d, i) => placed(d, [x(i + before), 0])),
  ].map((s, order) => ({ ...s, order }));

  const section = (d: Draft): PartSectionLink["from"] => ({ kind: "section", sectionId: d.section.id });
  type Pair = readonly [PartSectionLink["from"], PartSectionLink["to"], PartSectionLink["kind"]];
  /** Air from each section to the next. */
  const through = (path: readonly Draft[], kind: PartSectionLink["kind"]): Pair[] => path.slice(1).flatMap((to, i): Pair[] => (path[i] ? [[section(path[i]), section(to), kind]] : []));
  const pairs: readonly Pair[] = [
    [{ kind: "connector", connectorId: returnPort }, section(ret[0]), "return"],
    ...through([...ret, main[0]], "return"),
    ...(relief ? through([ret[0], relief], "return") : []),
    ...(relief && spec.connectors?.relief ? [[section(relief), { kind: "connector", connectorId: spec.connectors.relief }, "return"] as const] : []),
    ...(spec.connectors?.outdoor ? [[{ kind: "connector", connectorId: spec.connectors.outdoor }, section(outdoor[0]), "flow"] as const] : []),
    ...through([...outdoor, main[0]], "flow"),
    ...through(main, "flow"),
    [section(main.at(-1) ?? main[0]), { kind: "connector", connectorId: supplyPort }, "flow"],
  ];
  const widthMm = round(inner + 2 * PAD_X);
  return {
    sections,
    sectionLinks: pairs.map(([from, to, kind], i) => ({ id: `air_${i + 1}`, from, to, kind })),
    schematic: {
      mode: "auto",
      widthMm,
      heightMm: round(2 * row + BOX_H + 14),
      ports: [
        { connectorId: returnPort, side: "left", at: [round(-widthMm / 2), row], label: "Return" },
        ...(spec.connectors?.outdoor ? [{ connectorId: spec.connectors.outdoor, side: "left" as const, at: [round(-widthMm / 2), -row] as [number, number], label: "Outdoor air" }] : []),
        ...(relief && spec.connectors?.relief ? [{ connectorId: spec.connectors.relief, side: "left" as const, at: [round(-widthMm / 2), 0] as [number, number], label: "Relief" }] : []),
        { connectorId: supplyPort, side: "right", at: [round(widthMm / 2), 0], label: "Supply" },
      ],
    },
  };
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}
