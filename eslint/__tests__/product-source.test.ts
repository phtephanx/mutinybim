/** @jest-environment node */
// @mutinybim-bare-kernel
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Linter } from "eslint";
import { API } from "@typescript/native/sync";
import config from "../../eslint.config.mjs";

const typescript = new API();
afterAll(() => typescript.close());
const compilerOptions = (project: string) => {
  const { options, errors } = typescript.parseConfigFile(project);
  expect(errors).toEqual([]);
  return options;
};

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
    expect(compilerOptions(file).noImplicitOverride).toBe(true);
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
  const options = compilerOptions("packages/tsconfig.bim.json");
  expect(options.noUncheckedSideEffectImports).toBe(true);
  expect(options.allowArbitraryExtensions).toBe(true);
  const resolver = typescript.createModuleResolver(options);
  const resolve = (name: string) => resolver.resolveModuleName(name, "packages/bim-viewer/src").resolvedModule;
  expect(resolve("@permitzip/bim-grid/grid.css")).toBeDefined();
  expect(resolve("@permitzip/bim-schedules-ui/schedules.css")).toBeDefined();
  expect(resolve("@permitzip/bim-grid/gird.css")).toBeUndefined();
});

it("keeps host code out of the kernel and closed packages out of add-ons", () => {
  const kernel = resolve("packages/bim-kernel/src/model.ts");
  const civil = resolve("packages/bim-pack-civil/src/site.ts");
  expect(lint(kernel, 'import "./types";')).toEqual([]);
  expect(lint(civil, 'import "@permitzip/bim-kernel";')).toEqual([]);
  expect(lint(kernel, 'import "@/lib/code-study";'))
    .toContainEqual(["permitzip-mutinybim-proprietary/no-proprietary-in-kernel", 2]);
  expect(lint(civil, 'import "@permitzip/private";'))
    .toContainEqual(["permitzip-mutinybim-oss/no-closed-or-copyleft-import", 2]);
});

it("triggers every local ESLint rule on an invalid source file", () => {
  const directory = resolve(__dirname, "../plugins");
  const local = new Set(readdirSync(directory).filter(file => file.endsWith(".mjs"))
    .map(file => require(resolve(directory, file)).default).filter(plugin => plugin?.rules));
  const rules = config.flatMap(({ plugins }) => Object.entries(plugins ?? {})
    .filter(([, plugin]) => local.has(plugin))
    .flatMap(([name, plugin]) => Object.keys(plugin.rules ?? {}).map(rule => `${name}/${rule}`)));
  expect(rules.length).toBeGreaterThan(0);
  const findings = lint(resolve("packages/bim-lint/src/rules/packs/example.ts"), `
    import "@/lib/code-study";
    import "@permitzip/private";
    async function read(res: Response) { return (await res.json()) as Thing; }
    function run(ctx, el) { try { ctx.emit(check(el)); } catch { return; } }
  `);
  const missing = rules.filter(rule => !findings.some(([id]) => id === rule));
  if (missing.length) throw new Error(`Add invalid source to this test that triggers ${missing.join(", ")}.`);
});
