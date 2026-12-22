/** @jest-environment node */
// @mutinybim-bare-kernel
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { typeCheck } from "./support/type-check";

it("reports errors inside imported files unless comparing just the supplied declarations and script", () => {
  const dir = mkdtempSync(join(tmpdir(), "kit-type-check-"));
  try {
    const dependency = join(dir, "value.ts");
    writeFileSync(dependency, 'export const value: number = "wrong";');
    const files = new Map([[join(dir, "script.ts"), 'export { value } from "./value";']]);
    expect(typeCheck(files)).toEqual([expect.objectContaining({ file: dependency.replace(/\\/g, "/"), code: 2322, line: 1 })]);
    expect(typeCheck(files, { rootsOnly: true })).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
