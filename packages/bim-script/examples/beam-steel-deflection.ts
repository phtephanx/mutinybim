// This fabricated W-shape row demonstrates the explicit lookup_table input
// path only. It is not AISC data and must not be used for engineering design.
import { defineScript } from "@permitzip/bim-script";

const catalogue = {
  id: "struct.steel_sections.example",
  slot: "struct.steel_sections",
  name: "Synthetic structural steel section example",
  columns: [
    { key: "record", label: "Record" },
    { key: "family", label: "Shape family" },
    { key: "manual", label: "Manual designation" },
    { key: "edi", label: "EDI designation" },
    { key: "metric_manual", label: "Metric manual designation" },
    { key: "metric_edi", label: "Metric EDI designation" },
    { key: "special_note", label: "Special note" },
    { key: "source_publication", label: "Source publication" },
    { key: "source_release", label: "Source release" },
    { key: "source_consistent_with", label: "Consistent with" },
    { key: "source_release_date", label: "Source release date" },
    { key: "source_notice", label: "Source notice" },
    { key: "verification_state", label: "Verification model" },
    { key: "verification_note", label: "Legacy verification note" },
    { key: "customary:Ix", label: "Ix (customary)", unit: "in4" },
    { key: "metric:Ix", label: "Ix (metric)", unit: "mm4" },
    { key: "verification:Ix", label: "Ix property verification evidence" },
  ],
  rows: [
    ["catalogue", null, null, null, null, null, null, "Synthetic sample", "example-only", "fabricated row", null, "Invented values; not AISC data.", "property-level", null, null, null, null],
    ["shape", "W", "W-DEMO", "W-DEMO", "W-DEMO-M", "W-DEMO-M", "F", null, null, null, null, null, null, null, "100", "41.6", JSON.stringify({
      state: "verified",
      designation: "W-DEMO",
      family: "W",
      propertyKey: "Ix",
      unit: "in4",
      kind: "second_moment_of_area",
      metricUnit: "mm4",
      metricScale: 1000000,
      sourcePublication: "Synthetic sample",
      sourceRelease: "example-only",
      sourceValue: "100",
      metricValue: "41.6",
      evidence: {
        method: "other",
        reference: "Synthetic example fixture",
        location: "W-DEMO Ix row",
        checkedBy: "Example fixture only",
        checkedAt: "2026-01-01T00:00:00.000Z",
        note: "Fabricated success-path data; not AISC engineering evidence.",
      },
    })],
  ],
  citation: { source: "Synthetic sample", section: "fabricated row", edition: "example-only" },
} as const;

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const answer = ctx.calc({
      calc: "struct.simple_beam",
      inputs: {
        span_ft: 20,
        uniform_plf: 500,
        elastic_modulus_ksi: 29000,
        steel_section: { designation: "W-DEMO", catalogue },
      },
    });
    if (!answer.ok) throw new Error(answer.reason);
    const value = (key: string) => answer.run.values.find((item) => item.key === key)?.value ?? null;
    ctx.report("Synthetic catalogue deflection example", {
      warning: "Fabricated section data; not an engineering design or an AISC shape.",
      section: "W-DEMO",
      IxIn4: 100,
      maxDeflectionIn: value("max_deflection"),
      source: "Synthetic sample, example-only",
      verification: "Synthetic property-evidence fixture only; not engineering data.",
    });
    ctx.label("Explicit steel lookup-table example; fabricated data only");
  },
});
