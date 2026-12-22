/**
 * `kitDeclarations()` is how an agent learns the shapes `ctx.decisions` returns
 * without running anything. These tests hold the declared decision types to the
 * runtime ones (issue #278): a script that is correct at runtime must type-check,
 * a script that reads a field the helpers never return must not, and each
 * declared shape must have exactly the runtime's fields with the same optionality.
 */
import { join } from "node:path";
import { kitDeclarations } from "@permitzip/bim-script";
import { typeCheck } from "./support/type-check";

const slash = (p: string) => p.replace(/\\/g, "/");

const READS = `reads: { levels: true, kinds: ["part", "determination", "drawing_item", "view", "sheet", "viewport", "mep_system", "service_link", "run_segment"] }`;

/** Correct at runtime (the helpers return these fields), so it must type-check. */
const RUNTIME_OK = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  ${READS},
  parameters: {},
  run(ctx) {
    const dep = ctx.decisions.dependsOn("fco-1");
    const d = dep.detailImpacts[0];
    ctx.report("detail", { view: d?.viewName, notice: d?.notice, matched: d?.matchedElementIds, systems: d?.matchedSystemIds, deleted: d?.deletedElementIds });
    const more: number = dep.requirements.more;
    const deltas = dep.requirements.quantityDeltas.map((q) => q.label + " " + q.delta + " " + q.unit);
    const first = dep.requirements.items[0];
    ctx.report("requirements", { more, deltas, empty: dep.requirements.empty, label: first?.label, cause: first?.cause, weight: first?.weight, node: first?.node.id });
    const w = ctx.decisions.why("rpz-1");
    const whyMore: number = w.requirements.more;
    ctx.report("why", { whyMore, first: w.requirements.items[0]?.label });
    const q = ctx.decisions.query({ elementIds: ["rpz-1"] });
    const keys: string[] = q.map((x) => x.key + " " + x.status + " " + x.subjectId);
    ctx.report("decisions", keys);
    const code = q.find((x) => x.key === "code_of_record.electrical");
    const value: number | string | boolean | undefined = code?.value;
    ctx.report("code of record", { value, unit: code?.unit, edition: code?.edition });
  },
});
`;

/** Reads fields the helpers never return, so it must not type-check. */
const READS_UNDEFINED = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  ${READS},
  parameters: {},
  run(ctx) {
    const d = ctx.decisions.dependsOn("fco-1").detailImpacts[0];
    ctx.report("reasons", d ? d.reasons : null);
    ctx.report("decision reasoning", ctx.decisions.query({ elementIds: ["rpz-1"] }).map((x) => x.reasoning));
  },
});
`;

describe("kitDeclarations() decision helper types match the runtime (#278)", () => {
  it("a script that reads what the decision helpers return type-checks", () => {
    const files = new Map([
      ["/kit/bim-script.d.ts", kitDeclarations()],
      ["/ex/runtime-ok.ts", RUNTIME_OK],
    ]);
    expect(typeCheck(files)).toEqual([]);
  }, 120_000);

  it("a script that reads fields the decision helpers never return fails the type check", () => {
    const files = new Map([
      ["/kit/bim-script.d.ts", kitDeclarations()],
      ["/ex/reads-undefined.ts", READS_UNDEFINED],
    ]);
    expect(typeCheck(files).map((f) => f.text)).toEqual([
      expect.stringContaining("Property 'reasons' does not exist on type 'ScriptDetailImpact'"),
      expect.stringContaining("Property 'reasoning' does not exist on type 'DecisionImpactSummary'"),
    ]);
  }, 120_000);

  it("each declared decision shape has exactly the runtime's fields and optionality", () => {
    const declared = kitDeclarations().replace('declare module "@permitzip/bim-script"', 'declare module "@kit/declared"');
    // A real path inside the repo so "@permitzip/*" resolve to the packages' sources.
    const drift = slash(join(__dirname, "__declared-vs-runtime__.ts"));
    const source = `import type * as K from "@kit/declared";
import type * as R from "@permitzip/bim-script";
import type * as G from "@permitzip/bim-kernel";

type Unbrand<T> = T extends G.ElementId ? string
  : T extends readonly (infer U)[] ? readonly Unbrand<U>[]
  : T extends object ? { [P in keyof T]: Unbrand<T[P]> }
  : T;
type RequiredKeys<T> = { [P in keyof T]-?: {} extends Pick<T, P> ? never : P }[keyof T];
type Same<D, Rt> =
  [Exclude<keyof D, keyof Rt>] extends [never]
    ? [Exclude<keyof Rt, keyof D>] extends [never]
      ? [Exclude<RequiredKeys<Rt>, RequiredKeys<D>>] extends [never]
        ? [Exclude<RequiredKeys<D>, RequiredKeys<Rt>>] extends [never]
          ? [Rt] extends [D]
            ? [D] extends [Unbrand<Rt>] ? true : "declared type is wider than the runtime type"
            : "runtime type is not assignable to the declared type"
          : ["declared required but optional at runtime", Exclude<RequiredKeys<D>, RequiredKeys<Rt>>]
        : ["required at runtime but optional in the declaration", Exclude<RequiredKeys<Rt>, RequiredKeys<D>>]
      : ["missing from the declaration", Exclude<keyof Rt, keyof D>]
    : ["declared but never returned", Exclude<keyof D, keyof Rt>];
type Dec = K.ScriptContext["decisions"];
type Run = R.ScriptDecisions;

export const checks: {
  ScriptDetailImpact: Same<K.ScriptDetailImpact, R.ScriptDetailImpact>;
  DecisionImpactSummary: Same<K.DecisionImpactSummary, G.DecisionImpactSummary>;
  RankedItem: Same<K.RankedItem, G.RankedItem>;
  RankedAnswer: Same<K.RankedAnswer, G.RankedAnswer>;
  DependsOnAnswer: Same<K.DependsOnAnswer, G.DependsOnAnswer>;
  QuantityDelta: Same<K.QuantityDelta, G.QuantityDelta>;
  GraphEdge: Same<K.GraphEdge, G.GraphEdge>;
  NodeRef: Same<K.NodeRef, G.NodeRef>;
  StorybookEntry: Same<K.StorybookEntry, G.StorybookEntry>;
  StorybookIndex: Same<K.StorybookIndex, G.StorybookIndex>;
  ScriptWhyResult: Same<K.ScriptWhyResult, R.ScriptWhyResult>;
  ScriptDependsOnResult: Same<K.ScriptDependsOnResult, R.ScriptDependsOnResult>;
  query: Same<ReturnType<Dec["query"]>[number], ReturnType<Run["query"]>[number]>;
  why: Same<ReturnType<Dec["why"]>, ReturnType<Run["why"]>>;
  dependsOn: Same<ReturnType<Dec["dependsOn"]>, ReturnType<Run["dependsOn"]>>;
  storybook: Same<ReturnType<Dec["storybook"]>, ReturnType<Run["storybook"]>>;
} = {
  ScriptDetailImpact: true, DecisionImpactSummary: true, RankedItem: true, RankedAnswer: true,
  DependsOnAnswer: true, QuantityDelta: true, GraphEdge: true, NodeRef: true, StorybookEntry: true,
  StorybookIndex: true, ScriptWhyResult: true, ScriptDependsOnResult: true,
  query: true, why: true, dependsOn: true, storybook: true,
};
`;
    const files = new Map([
      ["/kit/declared.d.ts", declared],
      [drift, source],
    ]);
    expect(typeCheck(files, { rootsOnly: true })).toEqual([]);
  }, 120_000);
});
