import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { to } from "@permitzip/bim-units";
import { z } from "zod";
import { LOAD_PATH_BASIS, structuralLoadPath, type LoadPathResult } from "./load-path";

/** A script-facing read of the Structural pack's existing gravity network. */
export const GRAVITY_LOAD_PATH_CALC_ID = "struct.gravity_load_path";
export const GRAVITY_LOAD_PATH_CALC_VERSION = "1.0.0";

const input = z.object({}).strict();
type Output = CalcOutput<LoadPathResult>;
type CalcValue = Output["values"][number];

function value(key: string, label: string, result: number, unit: CalcValue["unit"]): CalcValue {
  return { key, label, value: result, unit, cite: [] };
}

export const GRAVITY_LOAD_PATH_CALC = defineCalc({
  id: GRAVITY_LOAD_PATH_CALC_ID,
  version: GRAVITY_LOAD_PATH_CALC_VERSION,
  domain: "struct",
  title: "Structural gravity load path",
  summary: "Reads the Structural pack's existing gravity load path from one-way decks and member loads through beams, girders, columns and footings. It does not apply load combinations or run a separate solver.",
  codeFamily: null,
  needsModel: true,
  modelKinds: ["level", "beam", "column", "component", "slab", "part", "part_type", "element_type"],
  input,
  example: {},
  run(_i, ctx): Output {
    if (!ctx.model) throw new Error("struct.gravity_load_path requires a complete model slice.");
    const result = structuralLoadPath(ctx.model);
    const girders = new Set<string>();
    for (const beam of result.beams) for (const support of [beam.startSupport, beam.endSupport]) if (support?.kind === "girder") girders.add(support.id);
    const footingTotals = result.footings.reduce((sum, footing) => ({
      dead: sum.dead + to(footing.load.dead, "lbf"),
      live: sum.live + to(footing.load.live, "lbf"),
      equipment: sum.equipment + to(footing.load.equipment, "lbf"),
    }), { dead: 0, live: 0, equipment: 0 });
    return {
      values: [
        value("beam_count", "Analyzed beam count", result.beams.length, null),
        value("girder_count", "Girders receiving beam reactions", girders.size, null),
        value("column_count", "Column count", result.columns.length, null),
        value("footing_count", "Footing count", result.footings.length, null),
        value("unsupported_end_count", "Unsupported beam ends", result.unsupportedBeamEnds.length, null),
        value("footing_dead_total", "Total dead load at footings", footingTotals.dead, "lbf"),
        value("footing_live_total", "Total live load at footings", footingTotals.live, "lbf"),
        value("footing_equipment_total", "Total equipment load at footings", footingTotals.equipment, "lbf"),
      ],
      steps: [{ label: "Gravity network", detail: `${LOAD_PATH_BASIS} Members are analyzed in dependency-safe order; girder point reactions retain source, end and load case.`, cite: [] }],
      issues: result.problems.map((message) => ({ severity: "warning", message, cite: [] })),
      detail: result,
    };
  },
});
