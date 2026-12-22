/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { cutInput } from "../src/ifc-plan-input";
import { placement } from "../src/ifc-references";
import { packagePlanWorker } from "../src/ifc-plan-package";

test("the packaged plan worker cuts a rotated IFC without a TS loader, shared cache or host credentials", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ifc-worker-"));
  try {
    const worker = await packagePlanWorker(dir);
    await expect(packagePlanWorker(dir)).rejects.toMatchObject({ code: "EEXIST" });
    const file = fileURLToPath(new URL("../../../scripts/bim/studio.ifc", import.meta.url));
    const spec = {
      id: "studio", label: "Entry", discipline: "architecture",
      placement: [[0, -1, 0, 2], [1, 0, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]],
      cut: { kind: "plan", level: "Level 1", cutHeightMm: 1200 },
    };
    const run = (file: string) => promisify(execFile)(process.execPath,
      ["--max-old-space-size=1536", worker, file, JSON.stringify(spec)], {
        cwd: dir, env: { PATH: process.env.PATH, TMPDIR: dir }, timeout: 45_000, killSignal: "SIGKILL",
      });
    const { stdout } = await run(file);
    expect(JSON.parse(stdout).plan).toMatchObject({
      id: "studio", bounds: { min: { x: -5315, y: -2134 }, max: { x: -3182, y: -2007 } },
    });

    const fixture = await readFile(file, "utf8");
    const sample = join(dir, "sample.ifc");
    // A stray direction in the body emits a web-ifc diagnostic alongside the valid extrusion.
    await writeFile(sample, fixture.replace("(#46)", "(#46,#11)"));
    const noisy = await run(sample);
    expect(noisy.stderr).toContain("[WEB-IFC]");
    expect(JSON.parse(noisy.stdout).plan.layers).toEqual(JSON.parse(stdout).plan.layers);

    // No body means there is no reliable placement. Return no paths, labels or partial plan.
    await writeFile(sample, fixture.replace("#49,#48,", "#49,$,"));
    expect(JSON.parse((await run(sample)).stdout)).toEqual({ failure: "frame" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("the plan worker accepts host placements and rejects incomplete matrices", () => {
  const input = { id: "studio", label: "Entry", discipline: "architecture", cut: { kind: "plan", level: "Level 1", cutHeightMm: 1200 } };
  const matrix = placement({ x: 2, y: 0, z: 0, rotationDeg: 90 });
  expect(cutInput.parse({ ...input, placement: matrix }).placement).toEqual(matrix);
  expect(cutInput.parse({ ...input, placement: null }).placement).toBeNull();
  expect(cutInput.safeParse({ ...input, placement: matrix?.slice(1) }).success).toBe(false);
  expect(cutInput.safeParse({ ...input, placement: matrix?.map(row => row.slice(1)) }).success).toBe(false);
});
