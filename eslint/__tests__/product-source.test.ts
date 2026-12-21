/** @jest-environment node */
// @mutinybim-bare-kernel
import { Linter } from "eslint";
import ts from "typescript";
import config from "../../eslint.config.mjs";

const linter = new Linter();
const lint = (filename: string, source: string) =>
  linter.verify(source, config, { filename }).map(({ ruleId, severity }) => [ruleId, severity]);

it.each([
  "packages/bim-editor/src/Panel.tsx",
  "apps/mutinybim-web/client/Panel.tsx",
  "packages/bim-ui/src/usePanel.ts",
])("checks hook order and dependencies in %s", (file) => {
  expect(lint(file, `function Panel({ value }) {
    if (value) useState(0);
    useEffect(() => log(value), []);
  }`)).toEqual([
    ["react-hooks/rules-of-hooks", 2],
    ["react-hooks/exhaustive-deps", 2],
  ]);
  expect(lint(file, `function Panel({ value }) {
    useState(0);
    useEffect(() => log(value), [value]);
  }`)).toEqual([]);
});

it.each([
  "packages/bim-kernel/src/model.ts",
  "apps/mutinybim-web/src/server.ts",
  "services/bim-authority/src/server.ts",
  "services/thermal-worker/src/runner.ts",
])("rejects explicit any in %s", (file) => {
  expect(lint(file, "let input: any;")).toEqual([["@typescript-eslint/no-explicit-any", 2]]);
  expect(lint(file, "let input: unknown;")).toEqual([]);
});

it("allows domain functions named for building use outside React code", () => {
  expect(lint("packages/bim-pack-development/src/cost.ts", "function cost(row) { return useOf(row); }")).toEqual([]);
});

it("leaves test doubles outside product lint", () => {
  expect(lint("packages/bim-editor/src/__tests__/panel.test.tsx", "let mock: any;")).toEqual([]);
});

it.each(["packages/tsconfig.bim.json", "apps/mutinybim-web/tsconfig.json", "services/bim-authority/tsconfig.json"])(
  "requires explicit overrides in %s", (file) => {
    const project = ts.getParsedCommandLineOfConfigFile(file, {}, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw Error(String(diagnostic.messageText)); },
    });
    expect(project?.options.noImplicitOverride).toBe(true);
  },
);

it.each([
  ["item!.name", "@typescript-eslint/no-non-null-assertion"],
  ["item as unknown as Model", "no-restricted-syntax"],
  ["<Model><unknown>item", "no-restricted-syntax"],
  ["JSON.parse(raw) as Model", "no-restricted-syntax"],
  ["<Model>JSON.parse(raw)", "no-restricted-syntax"],
])("flags %s in product code", (expression, rule) => {
  expect(lint("packages/bim-kernel/src/model.ts", expression)).toEqual([[rule, 2]]);
});

it("allows narrowing and treating JSON as unknown", () => {
  expect(lint("packages/bim-kernel/src/model.ts", `
    const value = JSON.parse(raw) as unknown;
    if (isModel(value)) read(value.name);
  `)).toEqual([]);
});

it("checks plumbing fixtures but excludes test data", () => {
  const root = "packages/bim-pack-plumbing/src";
  expect(lint(root + "/fixtures/tap.ts", "let x: any;")).toEqual([["@typescript-eslint/no-explicit-any", 2]]);
  expect(lint(root + "/__fixtures__/tap.ts", "let x: any;")).toEqual([]);
});

it("checks side-effect imports and resolves the viewer's stylesheets by name", () => {
  const project = ts.getParsedCommandLineOfConfigFile("packages/tsconfig.bim.json", {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw Error(String(diagnostic.messageText)); },
  });
  if (!project) throw Error("Missing packages project");
  expect(project.options.noUncheckedSideEffectImports).toBe(true);
  expect(project.options.allowArbitraryExtensions).toBe(true);
  const viewer = "packages/bim-viewer/src/schedules-demo.ts";
  const resolve = (name: string) => ts.resolveModuleName(name, viewer, project.options, ts.sys).resolvedModule;
  expect(resolve("@permitzip/bim-grid/grid.css")).toBeDefined();
  expect(resolve("@permitzip/bim-schedules-ui/schedules.css")).toBeDefined();
  expect(resolve("@permitzip/bim-grid/gird.css")).toBeUndefined();
});
