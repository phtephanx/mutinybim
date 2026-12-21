// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, checks, defineScript, routes, runScript, sliceModel, units, type ClashReport } from "../src";

it("finds services inside structural components and respects their offset, turn and missing thickness", async () => {
  installFirstPartyAddOns();
  const model: ModelState = {
    modelId: "footing-check", revision: asRevision(1), connections: [], settings: DEFAULT_SETTINGS,
    elements: { L1: { id: "L1", kind: "level", name: "Level 1", elevationMm: 3000, authoredRev: {}, version: 1 } as unknown as BimElement },
  };
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      const { mm } = units;
      const level = "L1";
      const xy = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
      const pad = { level, width: mm(1000), baseOffset: mm(-150), thickness: mm(400) };
      building.footing(ctx, { ...pad, id: "pad", at: xy(1500, 0) });
      const strip = { level, width: mm(3000), depth: mm(500), classId: "struct.footing", rotationDeg: 45 };
      building.footing(ctx, { ...strip, id: "turned", at: xy(5000, 0), thickness: mm(500) });
      building.footing(ctx, { ...strip, id: "unknown", at: xy(9000, 0) });
      for (const [id, z] of [["through", -450], ["below", -700]] as const) {
        routes.along(ctx, {
          id, level, domain: "duct", size: routes.round(mm(100)), height: mm(z),
          system: { id: "sa", kind: "supply_air", name: "Supply" }, points: [xy(500, 0), xy(2500, 0)],
        });
      }
      // Two short pipes in the turned strip's bounding box. Only the first touches concrete.
      for (const [id, x, y] of [["inside", 5700, 700], ["corner", 5700, -700], ["no-body", 9000, 0]] as const) {
        routes.along(ctx, {
          id, level, domain: "pipe", size: routes.pipe(units.in(2), "copper"), height: mm(-250),
          system: { id: "dcw", kind: "domestic_cold_water", name: "Water" }, points: [xy(x - 300, y), xy(x + 300, y)],
        });
      }
      ctx.report("hard", checks.clashReport(ctx, { types: ["hard"], scope: "all", includeLinked: false }));
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const result = await runScript(script, { slice, values: {}, scriptHash: "footing-clash" });
  expect(result.kind).toBe("edits");
  if (result.kind !== "edits") return;
  const report = result.report?.find(r => r.label === "hard")?.value as ClashReport;
  expect(report.findings?.map(f => [...f.elementIds].sort()).sort()).toEqual([["inside-s1", "turned"], ["pad", "through-s1"]]);
});

it("reviews pad and floor overlap with linked slab bounds, excluding flush bearing and disabled links", async () => {
  installFirstPartyAddOns();
  const model: ModelState = {
    modelId: "deck-check", revision: asRevision(1), connections: [], settings: DEFAULT_SETTINGS,
    elements: { L1: { id: "L1", kind: "level", name: "Level 1", elevationMm: 0, authoredRev: {}, version: 1 } as unknown as BimElement },
  };
  const script = defineScript({
    kind: "layout", reads: { all: true, linked: true }, parameters: {},
    run(ctx) {
      const { mm } = units;
      const level = "L1";
      const xy = (x: number, y = 1500) => ({ x: mm(x), y: mm(y) });
      for (const [id, x, z] of [["overlap", 1500, -150], ["flush", 3500, -300], ["below", 5500, -600], ["small", 9500, -299]] as const) {
        building.footing(ctx, { id, level, at: xy(x), width: mm(1000), thickness: mm(400), baseOffset: mm(z) });
      }
      building.floor(ctx, { id: "floor", level, points: [xy(7000, 1000), xy(8000, 1000), xy(8000, 2000), xy(7000, 2000)], thickness: mm(150) });
      for (const includeLinked of [false, true]) {
        ctx.report(String(includeLinked), checks.clashReport(ctx, { types: ["hard"], detail: "compact", scope: "all", includeLinked }));
      }
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features, {}, {
    linkedSources: [{ modelId: "shell", label: "Shell", discipline: "architecture", elements: [
      { globalId: "deck", name: "Deck", ifcClass: "IfcSlab", kind: "slab", box: [0, 0, -300, 11000, 3000, 0] },
    ] }],
  });
  const result = await runScript(script, { slice, values: {}, scriptHash: "linked-slab-check" });
  expect(result.kind).toBe("edits");
  if (result.kind !== "edits") return;
  const report = (key: string) => result.report?.find(r => r.label === key)?.value as ClashReport;
  expect(report("false").total).toBe(0);
  const findings = report("true").findings ?? [];
  expect(findings.map(f => [f.elementIds[0], f.linked?.[0]?.globalId]).sort()).toEqual([["floor", "deck"], ["overlap", "deck"]]);
  for (const f of findings) expect(f.message).toMatch(/linked bounds/);
});
