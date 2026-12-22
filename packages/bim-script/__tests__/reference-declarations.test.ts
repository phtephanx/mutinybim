/**
 * Upstream guardrail mirroring the host app's `d15-kit-reference`:
 * every entry/recipe example in `@permitzip/bim-script` must pass `lintScript`,
 * type-check cleanly against `kitDeclarations()` with strict TypeScript, and
 * execute + pass `checkScriptOutput` with current protocol and record features.
 */
import { runInNewContext } from "node:vm";
import { API, ModuleKind, ScriptTarget } from "@typescript/native/sync";
import { kitExampleSource } from "../src/example-source";
import { DEFAULT_SETTINGS, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import * as kit from "@permitzip/bim-script";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import { typeCheck } from "./support/type-check";

const { KIT_ENTRIES, KIT_RECIPES, kitDeclarations, lintScript } = kit;

it("requires a runnable source for each named reference example", () => {
  const name = "aav-trap-arm";
  expect(kitExampleSource(name)).toBe(kit.KIT_EXAMPLE_SOURCES[name]);
  expect(() => kitExampleSource("missing-test-recipe")).toThrow("Missing BIMScript example: missing-test-recipe");
});

const NEEDS_MODEL_CONTENT = new Set([
  "routes.atConnector",
  "routes.connectInto",
  "equipment.place",
  "documents.editSchedule",
  "documents.keynote",
  "civil.terrainWallContact",
]);

function head(): ModelState {
  const els = [
    { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 },
    { id: "L2", version: 1, authoredRev: {}, kind: "level", name: "Level 2", elevationMm: 4000 },
  ] as unknown as BimElement[];
  return {
    modelId: "kit-ref-guard",
    revision: 4 as Revision,
    elements: Object.fromEntries(els.map((e) => [e.id, e])),
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

function scriptAsPlainCode(api: API, source: string): string {
  const js = api.transpileModule(source, {
    compilerOptions: {
      target: ScriptTarget.ES2022,
      module: ModuleKind.CommonJS,
    },
  }).outputText;
  return `const require = (id) => { if (id === "@permitzip/bim-script") return __kit; throw new Error("unexpected import: " + id); };\nconst exports = __exports;\n${js}`;
}

describe("kit reference declarations and examples", () => {
  it("narrows declared kinds without expanding the slice or rejecting dynamic kinds", () => {
    const slice = kit.sliceModel(head(), { levels: true, kinds: ["service_catalog", "service_link", "vendor.device"] });
    const reader = kit.sliceReader(slice, () => kit.sliceAsModel(slice));
    expect(reader.ofKind("level").map(level => level.elevationMm)).toEqual([0, 4000]);
    expect(reader.ofKind("service_catalog").map(row => row.entry)).toEqual([]);
    expect(reader.ofKind("service_link").map(link => [link.role, link.electrical])).toEqual([]);
    const dynamic = (kind: string): BimElement[] => reader.ofKind(kind);
    expect(dynamic("vendor.device")).toEqual([]);
    expect(() => dynamic("wall")).toThrow(kit.ScriptReadError);
  });

  it("preserves the requested literal kind in standalone declarations and keeps untyped fields unknown", () => {
    const files = new Map<string, string>([
      ["/kit/bim-script.d.ts", kitDeclarations()],
      ["/ex/of-kind.ts", `
        import type { SliceReader, BimElement } from "@permitzip/bim-script";
        declare const model: SliceReader;
        declare const dynamic: string;
        const records: BimElement[] = model.ofKind(dynamic);
        const catalog: "service_catalog" = model.ofKind("service_catalog")[0].kind;
        const link: "service_link" = model.ofKind("service_link")[0].kind;
        const device: "vendor.device" = model.ofKind("vendor.device")[0].kind;
        const elevation: number = model.ofKind("level")[0].elevationMm;
        const systems = new Set(["supply", "transfer"]);
        model.ofKind("run_segment").filter(segment => systems.has(segment.systemId));
        const fittingSystem: string = model.ofKind("run_fitting")[0].systemId;
        const fittingLevel: string = model.ofKind("run_fitting")[0].levelId;
        // @ts-expect-error a dynamic record need not belong to a routed system
        systems.has(model.ofKind(dynamic)[0].systemId);
        // @ts-expect-error a vendor record does not inherit the kernel's routing fields
        systems.has(model.ofKind("vendor.device")[0].systemId);
        // @ts-expect-error a dynamic argument cannot promise any particular kind
        const fixed: "level" = model.ofKind(dynamic)[0].kind;
        // @ts-expect-error a literal kind does not establish an add-on field's type
        const units: string = model.ofKind("vendor.device")[0].units;
        // @ts-expect-error different literal kinds are distinct
        const wrong: "service_link" = model.ofKind("service_catalog")[0].kind;
      `],
    ]);
    expect(typeCheck(files)).toEqual([]);
  }, 120_000);

  it("every example passes lintScript", () => {
    const failing = [...KIT_ENTRIES, ...KIT_RECIPES]
      .map((e) => ({ name: e.name, findings: lintScript(e.example) }))
      .filter((r) => r.findings.length > 0);
    expect(failing).toEqual([]);
  });

  it("every example type-checks against kitDeclarations()", () => {
    const files = new Map<string, string>([["/kit/bim-script.d.ts", kitDeclarations()]]);
    [...KIT_ENTRIES, ...KIT_RECIPES].forEach((e, i) =>
      files.set(`/ex/${i}-${e.name.replace(/\W/g, "_")}.ts`, e.example),
    );
    // The editor must accept the same trial ACH as the runtime compiler.
    files.set("/ex/thermal-design-day-receipt.ts", kit.KIT_EXAMPLE_SOURCES["thermal-design-day-receipt"]!);
    // Read a saved door's rating through the editor's generic element declaration.
    files.set("/ex/fire-rating-durations.ts", kit.KIT_EXAMPLE_SOURCES["fire-rating-durations"]!);
    // A trunk reads reducer ports and rectangular sizes from the editor's model declarations.
    files.set("/ex/flat-top-reducers.ts", kit.KIT_EXAMPLE_SOURCES["flat-top-reducers"]!);
    files.set("/ex/unit-components-once.ts", kit.KIT_EXAMPLE_SOURCES["unit-components-once"]!);
    files.set("/ex/unit-air-states.ts", `
      import { thermal, parts, type ScriptContext } from "@permitzip/bim-script";
      declare const ctx: ScriptContext;
      const air = parts.unitAirPath({ fan: "blow_through", economizer: true, economizerHighLimitF: 70,
        economizerHighLimitBtuLb: 28, coolingStages: 2, damperActuators: "linked",
        connectors: { outdoor: "oa", relief: "relief" } });
      const ids: string[] = air.sections.map(section => section.id);
      const states = thermal.unitAirStates(ctx, "rtu-1");
      const names: string[] = states.parts.map(part => part.objectName);
      const readings: (number | null)[] = states.values.map(row => row.value);
      // @ts-expect-error A missing simulation value cannot be treated as a number.
      const assumed: number[] = states.values.map(row => row.value);
      // @ts-expect-error Unknown motor arrangements are not authored choices.
      parts.unitAirPath({ fan: "draw_through", economizer: true, damperActuators: "unspecified" });
    `);
    // The stored script schema requires labeled options, unlike a part parameter.
    files.set("/ex/script-choice.ts", `
      import type { ParameterDecl } from "@permitzip/bim-script";
      const step: ParameterDecl = { type: "choice", label: "Step", choices: [{ value: "clear", label: "Clear" }] };
      // @ts-expect-error A bare string cannot be saved as a script choice.
      const invalid: ParameterDecl = { type: "choice", label: "Step", choices: ["clear"] };
    `);
    files.set("/ex/calc-issue.ts", `
      import type { ScriptContext } from "@permitzip/bim-script";
      declare const ctx: ScriptContext;
      const result = ctx.calc({ calc: "other.example", inputs: {} });
      if (result.ok) for (const issue of result.run.issues) {
        const severity: "error" | "warning" | "info" = issue.severity;
        const messages: string[] = [issue.message, ...issue.cite.map(c => c.text)];
        const ids: readonly string[] = issue.elementIds ?? [];
        // @ts-expect-error The result is read-only.
        issue.message = "changed";
      }
    `);
    files.set("/ex/parameter-contract.ts", `
      import type { ParameterDecl, Measure } from "@permitzip/bim-script";
      const part: ParameterDecl = { type: "part_type", label: "Type", category: "fixture" };
      const note: ParameterDecl = { type: "text", label: "Note", description: "Brief note", maxLength: 60 };
      // @ts-expect-error A part type is selected by category, with no stored default.
      const invalid: ParameterDecl = { type: "part_type", label: "Type", default: "unused" };
      declare const distance: Measure;
      const length: ParameterDecl = { type: "quantity", label: "Length", kind: "length", unit: "mm", min: distance, default: 0 };
    `);
    expect(typeCheck(files)).toEqual([]);
  }, 120_000);

  it("every standalone example runs and passes checkScriptOutput with current protocol and record features", async () => {
    const m = head();
    // Include registered record gates as well as the protocol flags used by older examples.
    const features = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];
    const failures: { name: string; error: string }[] = [];
    const api = new API();
    for (const e of [...KIT_ENTRIES, ...KIT_RECIPES]) {
      if (NEEDS_MODEL_CONTENT.has(e.name) || ("needsModelContent" in e && e.needsModelContent)) continue;
      try {
        const slot: { default?: kit.ScriptDefinition } = {};
        runInNewContext(scriptAsPlainCode(api, e.example), { __kit: kit, __exports: slot }, { filename: "script.ts" });
        const definition = slot.default;
        if (!definition) throw new Error("no default export");
        const output = await kit.runScript(definition, {
          slice: kit.sliceModel(m, definition.manifest.reads, [], features),
          values: kit.resolveValues(definition.manifest),
          scriptHash: "sha256:ref-guard",
        });
        const check = kit.checkScriptOutput(m, output, { features, pictures: false });
        if (!check.ok) {
          failures.push({
            name: e.name,
            error: JSON.stringify(
              check.kind === "edits"
                ? check.batches.map((b) => b.message)
                : check.kind === "part_types"
                  ? check.types.map((t) => t.problems)
                  : check.problems,
            ),
          });
        }
      } catch (err) {
        failures.push({ name: e.name, error: err instanceof Error ? err.message : String(err) });
      }
    }
    api.close();
    expect(failures).toEqual([]);
  }, 120_000);
});
