/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
import { PackSet, PackSetError, runPackConformance } from "@permitzip/bim-pack";
import { installedFirstPartyPacks } from "@permitzip/bim-pack/runtime";
import { ARCHITECTURE_ADDON } from "@permitzip/bim-first-party";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { moduleSpecifiers } from "./helpers/module-specifiers";
import { OPENINGS_PACK } from "../src";

const SRC = join(__dirname, "..", "src");
// bim-kernel/lifecycle is the kernel's public stage entry (bim-pack itself imports it); src uses only currentStageIdOf.
const ALLOWED = new Set(["@permitzip/bim-pack/runtime", "@permitzip/bim-kernel", "@permitzip/bim-kernel/rated-routes", "@permitzip/bim-kernel/lifecycle", "@permitzip/bim-units", "zod"]);
// Batch 16: bim-units, for lengths (review on #437). The kernel itself depends on it, so a bare kernel has it too.

function srcFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? srcFiles(join(dir, d.name)) : d.name.endsWith(".ts") ? [join(dir, d.name)] : []));
}

describe("openings on a bare kernel", () => {
  it("runs with no first-party add-ons installed", () => {
    expect(installedFirstPartyPacks()).toEqual([]);
  });

  it("refuses conformance without the architecture add-on", () => {
    const res = runPackConformance(OPENINGS_PACK);
    expect(res.ok).toBe(false);
    expect(res.problems.join("\n")).toMatch(/architecture/);
  });

  it("passes conformance beside the architecture add-on", () => {
    expect(runPackConformance(OPENINGS_PACK, { with: [ARCHITECTURE_ADDON] })).toEqual({ ok: true, problems: [] });
  });

  it("refuses a pack set without architecture, naming it", () => {
    expect(() => PackSet.create([OPENINGS_PACK])).toThrow(PackSetError);
    expect(() => PackSet.create([OPENINGS_PACK])).toThrow(/architecture/);
  });

  it("builds a pack set with architecture first", () => {
    expect(PackSet.create([ARCHITECTURE_ADDON, OPENINGS_PACK]).has("openings")).toBe(true);
  });

  it("src imports only the runtime entry, the kernel, rated routes, units, zod and its own files", () => {
    const bad: string[] = [];
    for (const { path, spec } of moduleSpecifiers(srcFiles(SRC).map((file) => ({ path: file, text: readFileSync(file, "utf8") })))) {
      if (spec.startsWith(".")) {
        const target = join(path, "..", spec);
        if (!target.startsWith(SRC)) bad.push(`${path}: ${spec}`);
      } else if (!ALLOWED.has(spec)) bad.push(`${path}: ${spec}`);
    }
    expect(bad).toEqual([]);
  });
});
