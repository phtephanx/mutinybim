import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { qty, to } from "@permitzip/bim-units";
import type { z } from "zod";
import { SIMPLE_BEAM_CALC_ID, SIMPLE_BEAM_CALC_VERSION, SimpleBeamInputError, simpleBeam, simpleBeamCalcInputSchema, type SimpleBeamResult } from "./simple-beam";
import { steelCatalogueFromLookupTable } from "./steel-catalogue/lookup-table";

/** `struct.simple_beam` on the calc point: values in bim-units codes (lbf, lbf.ft, ft, and in for deflection). */

type Output = CalcOutput<SimpleBeamResult | null>;
type Value = Output["values"][number];
type Citation = Value["cite"][number];

export const SIMPLE_BEAM_METHOD: Citation = {
  source: "method",
  code: "AISC Steel Construction Manual",
  edition: "16th",
  clause: "Table 3-23, cases 1 and 8",
  detail: "simple beam, uniform load plus concentrated loads at any point, superposed",
  text: "AISC Manual 16th Ed. Table 3-23, cases 1 and 8 (superposed)",
};

export const SIMPLE_BEAM_DEFLECTION_METHOD: Citation = {
  source: "method",
  code: "AISC Steel Construction Manual",
  edition: "16th",
  clause: "Table 3-23, cases 1 and 8 (deflection)",
  detail: "Euler–Bernoulli elastic deflection of a simple beam, constant EI, bending only, uniform load plus concentrated loads at any point, superposed; peak where the slope is zero",
  text: "AISC Manual 16th Ed. Table 3-23, cases 1 and 8 deflection expressions (Euler–Bernoulli, superposed)",
};

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

/** The calc on parsed inputs. An impossible beam is an issue, never a throw. */
export function runSimpleBeam(i: z.output<typeof simpleBeamCalcInputSchema>): Output {
  let selectedInertia = i.moment_inertia_in4;
  let sectionCitation: Citation | undefined;
  let sectionStep: Output["steps"][number] | undefined;
  if (i.steel_section) {
    if (i.moment_inertia_in4 !== undefined) return refusal("Give either moment_inertia_in4 or a steel_section catalogue source, not both.");
    if (i.elastic_modulus_ksi === undefined) return refusal("A steel_section catalogue supplies Ix for deflection; give elastic_modulus_ksi (E) to use it.");
    try {
      const catalogue = steelCatalogueFromLookupTable(i.steel_section.catalogue);
      const request = catalogue.require(i.steel_section.designation, ["Ix"], { verified: true });
      if (!request.ok) return refusal(request.message);
      const ix = catalogue.value(request.shape, "Ix");
      if (!ix || !ix.verified || !ix.verification) return refusal(`${request.shape.id}: Ix is missing property-specific verification evidence.`);
      const metricIx = catalogue.metricRaw(request.shape, "Ix");
      if (!metricIx || metricIx.raw !== ix.verification.metricValue) return refusal(`${request.shape.id}: Ix metric source value no longer matches its verification evidence.`);
      selectedInertia = to(ix.quantity, "in4");
      const evidence = ix.verification.evidence;
      const metricSource = `${ix.verification.metricValue}${metricIx.scale === 1 ? "" : ` × ${metricIx.scale}`} ${metricIx.unit}`;
      const citeText = [i.steel_section.catalogue.citation.source, i.steel_section.catalogue.citation.section, i.steel_section.catalogue.citation.edition]
        .filter((part): part is string => typeof part === "string" && part.length > 0)
        .join(", ");
      sectionCitation = {
        source: "method",
        code: i.steel_section.catalogue.citation.source,
        edition: i.steel_section.catalogue.citation.edition ?? null,
        clause: `${request.shape.id} ${ix.key}`,
        detail: `${i.steel_section.catalogue.name} (${i.steel_section.catalogue.slot}); ${ix.raw} ${ix.unit} customary / ${metricSource}; property evidence: ${evidence.method}, ${evidence.checkedBy}, ${evidence.checkedAt}, ${evidence.reference}, ${evidence.location}${evidence.note ? `; ${evidence.note}` : ""}`,
        text: `${citeText}: ${request.shape.id} ${ix.raw} ${ix.unit} (review evidence supplied)`,
      };
      sectionStep = {
        label: "Section property",
        detail: `${request.shape.id} Ix = ${ix.raw} ${ix.unit} customary / ${metricSource} from ${citeText}; property evidence: ${evidence.method}, ${evidence.checkedBy}, ${evidence.checkedAt}, ${evidence.reference}, ${evidence.location}${evidence.note ? ` (${evidence.note})` : ""}`,
        cite: [sectionCitation],
      };
    } catch (err) {
      return refusal(`The explicit structural steel catalogue was refused: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  let result: SimpleBeamResult;
  try {
    result = simpleBeam({
      span: qty("length", i.span_ft, "ft"),
      uniform: qty("line_load", i.uniform_plf, "plf"),
      pointLoads: i.point_loads.map((p) => ({ load: qty("force", p.p_lbf, "lbf"), at: qty("length", p.a_ft, "ft"), ...(p.label ? { label: p.label } : {}) })),
      ...(i.allowable_moment_kip_ft !== undefined ? { allowableMoment: qty("moment", i.allowable_moment_kip_ft, "kip.ft") } : {}),
      ...(i.elastic_modulus_ksi !== undefined ? { elasticModulus: qty("stress", i.elastic_modulus_ksi, "ksi") } : {}),
      ...(selectedInertia !== undefined ? { momentOfInertia: qty("second_moment_of_area", selectedInertia, "in4") } : {}),
    });
  } catch (err) {
    if (!(err instanceof SimpleBeamInputError)) throw err;
    console.error("[struct.simple_beam] impossible beam", { message: err.message });
    return { values: [], steps: [], issues: [{ severity: "error", message: err.message, cite: [] }], detail: null };
  }
  const cite = [SIMPLE_BEAM_METHOD];
  const values: Value[] = [
    { key: "start_reaction", label: "Reaction at start", value: round(to(result.startReaction, "lbf"), 1), unit: "lbf", cite },
    { key: "end_reaction", label: "Reaction at end", value: round(to(result.endReaction, "lbf"), 1), unit: "lbf", cite },
    { key: "max_moment", label: "Largest moment", value: round(to(result.maxMoment, "lbf.ft"), 0), unit: "lbf.ft", cite },
    { key: "max_moment_at", label: "Largest moment at", value: round(to(result.maxMomentAt, "ft"), 2), unit: "ft", cite },
    { key: "utilisation", label: "Moment ÷ allowable", value: result.utilisation === null ? null : round(result.utilisation, 3), unit: "ratio", cite },
  ];
  const steps: Output["steps"][number][] = [
    { label: "Reactions", detail: "R start = wL/2 + Σ P(L − a)/L; R end = wL/2 + Σ P·a/L", cite },
    { label: "Largest moment", detail: "Checked at both ends, at each point load and where the shear crosses zero", cite },
  ];
  const issues: Output["issues"][number][] = [{ severity: "info", message: "One supplied service-level load case, unfactored. Load combinations are not applied.", cite: [] }];
  if (sectionCitation) issues.push({
    severity: "info",
    message: "The catalogue supplies review evidence for Ix. Reviewer identity is unconfirmed. Check the selected section and bending axis for this load case.",
    cite: [sectionCitation],
  });
  if (result.utilisation !== null && result.utilisation > 1) issues.push({ severity: "error", message: `The largest moment is ${(result.utilisation * 100).toFixed(0)}% of the allowable`, cite });
  if (result.maxDeflection !== undefined && result.maxDeflectionAt !== undefined) {
    const dCite = [SIMPLE_BEAM_DEFLECTION_METHOD, ...(sectionCitation ? [sectionCitation] : [])];
    values.push(
      { key: "max_deflection", label: "Largest deflection (down +)", value: round(to(result.maxDeflection, "in"), 3), unit: "in", cite: dCite },
      { key: "max_deflection_at", label: "Largest deflection at", value: round(to(result.maxDeflectionAt, "ft"), 2), unit: "ft", cite: dCite },
    );
    steps.push({
      label: "Largest deflection",
      detail: "Uniform: Δ = w·x(L³ − 2L·x² + x³)/24EI; point load P at a (b = L − a): Δ = P·b·x(L² − b² − x²)/6L·EI left of the load, mirrored right of it; superposed, peak found where the slope is zero",
      cite: dCite,
    });
    issues.push({
      severity: "info",
      message: "Deflection is elastic bending only: constant E and I over the span, small deflections, no shear deformation, the same unfactored load case. Positive is down. No deflection limit is checked.",
      cite: [],
    });
  }
  if (sectionStep) steps.push(sectionStep);
  return {
    values,
    steps,
    issues,
    detail: result,
  };
}

function refusal(message: string): Output {
  return { values: [], steps: [], issues: [{ severity: "error", message, cite: [] }], detail: null };
}

export const SIMPLE_BEAM_CALC = defineCalc({
  id: SIMPLE_BEAM_CALC_ID,
  version: SIMPLE_BEAM_CALC_VERSION,
  domain: "struct",
  title: "Simple beam",
  summary: "End reactions, the largest bending moment and its utilisation for a simply supported beam under a uniform load and point loads (one service-level case); given E and I, or E and a verified Ix from an explicit structural lookup table, also the largest elastic deflection and where it is.",
  codeFamily: null,
  needsModel: false,
  input: simpleBeamCalcInputSchema,
  example: { span_ft: 30, uniform_plf: 526, point_loads: [{ p_lbf: 2000, a_ft: 10, label: "RTU-1" }], allowable_moment_kip_ft: 100 },
  run: (input) => runSimpleBeam(input),
});
