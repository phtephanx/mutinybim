/** Jest for every package and the model server. TypeScript is compiled by esbuild (tools/jest). */
module.exports = {
  testEnvironment: "jsdom",
  // Avoid repeated VM global lookups in numeric loops while keeping each test realm's own objects.
  sandboxInjectedGlobals: ["Math", "Number"],
  testSequencer: "<rootDir>/tools/jest/sequencer.cjs",
  testMatch: ["**/__tests__/**/*.test.[jt]s?(x)", "**/?(*.)+(spec|test).[jt]s?(x)"],
  testPathIgnorePatterns: ["/node_modules/"],
  transform: { "^.+\\.(c|m)?[jt]sx?$": "<rootDir>/tools/jest/esbuild-transform.cjs" },
  // three (0.187+), three/examples, Lucide icons, jose, manifold-3d and @node-projects/acad-ts ship ES modules only.
  transformIgnorePatterns: ["/node_modules/(?!(three|lucide-react/dist/esm|jose|manifold-3d|@node-projects/acad-ts)/)"],
  moduleFileExtensions: ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "json"],
  moduleNameMapper: {
    "\\.(css|less|scss)$": "<rootDir>/tools/jest/style-stub.cjs",
    "^three$": "<rootDir>/node_modules/three/build/three.module.js",
    "^manifold-3d$": "<rootDir>/node_modules/manifold-3d/manifold.js",
    "^@node-projects/acad-ts$": "<rootDir>/node_modules/@node-projects/acad-ts/dist/index.js",
  },
  setupFiles: ["<rootDir>/tools/jest/polyfills.cjs"],
  setupFilesAfterEnv: ["<rootDir>/tools/jest/setup.cjs"],
  restoreMocks: true,
  testTimeout: Number(process.env.JEST_TEST_TIMEOUT || 20000),
  forceExit: true,
};
