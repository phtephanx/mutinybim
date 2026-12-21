// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, documents, units } from "@permitzip/bim-script";

// Synthetic file ids and digests for a self-contained example. In a real
// job use the bytes returned by the authorized model-files client.
export default defineScript({
  kind: "layout",
  parameters: {},
  reads: { all: true },
  run(ctx) {
    ctx.note({ publicNote: "Link a sample CAD grid and reload its revised 4.8 m line in place to verify the drawing stays calibrated." });
    const level = building.level(ctx, { name: "CAD coordination", elevation: units.mm(0) });
    const vectors = (x: number) => ({
      cadUnit: "mm" as const,
      layers: [{ name: "Grid", visible: true }],
      segments: [[0, 0, x, 0, 0]] as const,
      bounds: { minX: 0, minY: 0, maxX: x, maxY: 0 },
    });
    const expectedDigest = "sha256:" + "a".repeat(64);
    const id = documents.linkCad(ctx, {
      modelFileId: "sample-v1", sourceFileDigest: expectedDigest, name: "Grid.dxf",
      host: { kind: "level", level }, format: "dxf", vectors: vectors(4000),
    });
    documents.reloadCad(ctx, id, {
      expectedDigest, modelFileId: "sample-v2", name: "Grid-revised.dxf",
      sourceFileDigest: "sha256:" + "b".repeat(64), format: "dxf", vectors: vectors(4800),
    });
    ctx.report("Linked drawing", documents.underlays(ctx).find(u => u.id === id));
  },
});
