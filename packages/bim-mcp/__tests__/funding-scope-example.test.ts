/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { resolve } from "node:path";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { costReportDigest, elementsOfKind, fundingMapDigest, takeoffWithContributors, type CostReport, type FundingMap } from "@permitzip/bim-kernel";
import { runScriptThroughCoreTools } from "../src/examples";

test("reviews an actual saved Showcase wall in the existing core script tools without a model change", async () => {
  const model = createShowcaseDemoModel("funding-live-proof");
  const row = elementsOfKind(model.elements, "wall").find((wall) => Math.abs(wall.start.x - wall.end.x) > 500)!;
  const measured = takeoffWithContributors(model.elements).find((q) => q.measure.kind === "length" && q.contributors.some((c) => c.elementId === row.id))!;
  const estimate: CostReport = { id: "scope-demo", revision: "01", kind: "detail_estimate", scope: { projectId: model.modelId, scopeId: "cost-test", basis: "direct", currency: "USD" },
    lines: [{ sourceLine: "Costs!19", line: "North wall", category: "Building", amount: { minor: 45000, currency: "USD" }, objectIds: [row.id] }] };
  const digest = costReportDigest(estimate), evidence = { id: "demo", revision: "01", digest, sourceLine: "R1" };
  const map: FundingMap = { format: "mutiny-funding-map/v1", estimateDigest: digest, model: { id: model.modelId, revision: model.revision }, assignments: [
    { sourceLine: "Costs!19", workBreakdown: ["Shell"], fundingScope: null, eligibility: "unreviewed", evidence: null,
      basis: { kind: "model", key: measured.key, objects: [{ id: row.id, version: row.version }] },
      boundary: { id: "split", source: evidence, axis: "x", coordinateMm: (row.start.x + row.end.x) / 2 } },
  ] };
  const budget: CostReport = { ...estimate, id: "approved", kind: "approved_budget",
    lines: [{ sourceLine: "Budget!15", line: "North wall", category: "Building", amount: { minor: 42000, currency: "USD" } }] };
  const args = JSON.stringify(JSON.stringify({ estimate: { report: estimate, digest }, map: { map, digest: fundingMapDigest(map) }, budget: { report: budget, digest: costReportDigest(budget) } }));
  const script = (reads: { kinds: string[]; levels: true } | { all: true }) => `
    import { defineScript, cost } from "@permitzip/bim-script";
    export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {}, run(ctx) {
      const inputs = JSON.parse(${args});
      ctx.report("Funding", cost.reviewFunding(ctx, inputs.estimate, inputs.map, inputs.budget));
    } });
  `;
  const options = { repoRoot: resolve(__dirname, "../../.."), apply: false };
  const limited = await runScriptThroughCoreTools(model, script({ kinds: ["wall"], levels: true }), options);
  expect(JSON.stringify(limited.preview)).toContain("Include all model kinds (set reads: { all: true })");
  // The model can have more kinds than the 50 allowed in a selective read.
  const result = await runScriptThroughCoreTools(model, script({ all: true }), options);
  if (result.preview?.status !== "reported") throw new Error(JSON.stringify(result.preview ?? result.checked));
  expect(result.preview).toMatchObject({ status: "reported", report: [{ label: "Funding", value: {
    model: map.model, counts: { splitReview: 1 },
    budgetComparison: { overall: { difference: { minor: 3000, currency: "USD" } } },
    declaredEstimateTotals: { unreviewed: { minor: 45000, currency: "USD" } },
    rows: [{ mode: "model", boundary: { status: "split_review", crossingObjects: [row.id] } }],
  } }] });
  expect(result.preview?.apply_with).toBeUndefined();
  expect(result.model).toEqual(model);
}, 120_000);
