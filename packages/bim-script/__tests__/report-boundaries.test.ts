// SPDX-License-Identifier: Apache-2.0
import { asRevision, DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { defineScript, runScript, sliceModel } from "../src";
import { jsonBytes, MAX_SCRIPT_REPORT_BYTES, MAX_SCRIPT_REPORTS } from "../src/output";

async function report(values: string[]) {
  const script = defineScript({
    kind: "layout", reads: { levels: true }, parameters: {},
    run(ctx) { for (const value of values) ctx.report("row", value); },
  });
  const slice = sliceModel({ modelId: "inventory", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, script.manifest.reads);
  const output = await runScript(script, { slice, values: {}, scriptHash: "report-limits" });
  return output.report ?? [];
}

test("a complete page can use the last report slot", async () => {
  const values = Array.from({ length: MAX_SCRIPT_REPORTS }, (_, i) => String(i));
  expect(await report(values)).toEqual(values.map(value => ({ label: "row", value })));
  const overflow = await report([...values, "extra", "another"]);
  expect(overflow).toHaveLength(MAX_SCRIPT_REPORTS);
  expect(overflow.at(-1)?.label).toBe("more");
  expect(overflow.at(-2)?.value).toBe(values.at(-2));
});

test("counts UTF-8 bytes including brackets and separators, making room for a notice only on overflow", async () => {
  const head = ["é", "測"];
  const available = MAX_SCRIPT_REPORT_BYTES - jsonBytes([...head, ""].map(value => ({ label: "row", value })));
  const exact = [...head, "x".repeat(available)];
  expect(jsonBytes(await report(exact))).toBe(MAX_SCRIPT_REPORT_BYTES);
  for (const values of [[...exact, "extra"], [...head, "x".repeat(available + 1)], ["x".repeat(MAX_SCRIPT_REPORT_BYTES)]]) {
    const rows = await report(values);
    expect(jsonBytes(rows)).toBeLessThanOrEqual(MAX_SCRIPT_REPORT_BYTES);
    expect(rows.at(-1)?.label).toBe("more");
  }
});
