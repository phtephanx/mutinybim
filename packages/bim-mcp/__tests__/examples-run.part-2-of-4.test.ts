/** @jest-environment ./tools/jest/part-environment.cjs */
// One part of examples-run.test.ts, so CI can run it on several workers. Add tests there, not here: see tools/jest/parts.cjs.
import "./examples-run.test";
