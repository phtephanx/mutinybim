/** Jest for every package and the model server. TypeScript is compiled by esbuild (tools/jest). */
// Leave the dual-published CommonJS build alone. Transform only the ESM-only package.
const path = require("node:path");
const hashesDir = path.dirname(require.resolve("@noble/hashes/sha2.js", { paths: [path.join(__dirname, "packages/bim-kernel")] }));
const hashesPattern = require(path.join(hashesDir, "package.json")).type === "module" ? "|@noble/hashes" : "";

module.exports = {
  // A name filter can omit the test that triggers a rule. Check full suites only.
  globals: {
    ruleExamples: process.argv.some(arg => /^(?:-[A-Za-z]*t|--testNamePattern|--test-name-pattern|--watch|--watchAll)(?:=|$)/.test(arg))
      ? {} : require("./tools/jest/rule-examples.json"),
  },
  testEnvironment: "jsdom",
  // Avoid repeated VM global lookups in numeric loops while keeping each test realm's own objects.
  sandboxInjectedGlobals: ["Math", "Number"],
  testSequencer: "<rootDir>/tools/jest/sequencer.cjs",
  testMatch: ["**/__tests__/**/*.test.[jt]s?(x)", "**/?(*.)+(spec|test).[jt]s?(x)"],
  testPathIgnorePatterns: ["/node_modules/"],
  // Runs a very slow test file as its parts, unless it's asked for by name.
  filter: "<rootDir>/tools/jest/parts.cjs",
  transform: { "^.+\\.(c|m)?[jt]sx?$": "<rootDir>/tools/jest/esbuild-transform.cjs" },
  // three (0.187+), three/examples, Lucide icons, jose, manifold-3d, @node-projects/acad-ts, TypeScript 7 and @noble/hashes 2 ship ES modules only.
  transformIgnorePatterns: [`/node_modules/(?!(three|lucide-react/dist/esm|jose|manifold-3d|@node-projects/acad-ts|@typescript/native${hashesPattern})/)`],
  moduleFileExtensions: ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "json"],
  moduleNameMapper: {
    "\\.(css|less|scss)$": "<rootDir>/tools/jest/style-stub.cjs",
    "^three$": "<rootDir>/node_modules/three/build/three.module.js",
    "^manifold-3d$": "<rootDir>/node_modules/manifold-3d/manifold.js",
    "^@node-projects/acad-ts$": "<rootDir>/node_modules/@node-projects/acad-ts/dist/index.js",
  },
  globalSetup: "<rootDir>/tools/jest/run-folder.cjs",
  setupFiles: ["<rootDir>/tools/jest/polyfills.cjs"],
  setupFilesAfterEnv: ["<rootDir>/tools/jest/setup.cjs"],
  restoreMocks: true,
  testTimeout: Number(process.env.JEST_TEST_TIMEOUT || 20000),
  forceExit: true,
};
