/** Read the four independent Structural Code of Record slots without supplying defaults. */
import { defineScript } from "@permitzip/bim-script";

const CODES = [
  { key: "code_of_record.structural", label: "IBC" },
  { key: "code_of_record.structural.asce7", label: "ASCE 7" },
  { key: "code_of_record.structural.aisc360", label: "AISC 360" },
  { key: "code_of_record.structural.aci318", label: "ACI 318" },
] as const;

export default defineScript({
  kind: "layout",
  reads: { kinds: ["determination"] },
  parameters: {},
  run(ctx) {
    const determinations = ctx.model.ofKind("determination");
    const records = CODES.map(({ key, label }) => {
      const record = determinations.find((item) =>
        item.kind === "determination" &&
        item.determination.subject.kind === "model" &&
        item.determination.key === key &&
        item.determination.status === "recorded",
      );
      if (!record || record.kind !== "determination") return { family: label, status: "unresolved" };
      const sourceReference = record.determination.inputs.find((input) => input.key === "source_reference")?.value;
      return {
        family: label,
        status: "recorded",
        code: record.determination.value,
        edition: record.determination.edition ?? null,
        sourceReference: typeof sourceReference === "string" ? sourceReference : null,
      };
    });
    ctx.report("Structural Codes of Record", records);
    ctx.label("Read the project's independent Structural code records");
  },
});
