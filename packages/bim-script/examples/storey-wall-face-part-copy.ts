// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {
    showcase: { type: "boolean", label: "Review the single-device branch on E-101", default: false },
    source: { type: "text", label: "Source mounted part ID", default: "review-receptacle", maxLength: 160 },
    sourceWall: { type: "text", label: "Exact source wall ID", default: "lower-wall", maxLength: 160 },
    targetWall: { type: "text", label: "Exact destination wall ID", default: "upper-wall", maxLength: 160 },
    copyId: { type: "text", label: "Unused part ID for the copy", default: "upper-receptacle", maxLength: 160 },
    stationMm: { type: "number", label: "Station from the target wall's drawn start (mm)", default: 900, min: 0, max: 10000000 },
    leftFace: { type: "boolean", label: "Left face looking down the destination wall", default: false },
    digest: { type: "text", label: "Exact remap digest (blank to review only)", default: "", maxLength: 135 },
  },
  run(ctx, values) {
    const result = building.storeyWallFacePartCopy(ctx, values.showcase ? {
      sourcePartId: "rec-remap", sourceWallId: "w-l1-studio-div", targetWallId: "w-l2-core", copyId: "rec-remap-l2",
      // Between Q-201 and the wet wall. CO201 now occupies the original 900 mm station.
      targetStation: units.mm(5500), targetSide: -1,
      circuit: { sourceLinkId: "ckt-lp-remap", copyLinkId: "ckt-lp-remap-l2", panelId: "lp-1", position: 19 },
      ...(values.digest ? { reviewDigest: values.digest } : {}),
    } : {
      sourcePartId: values.source, sourceWallId: values.sourceWall, targetWallId: values.targetWall, copyId: values.copyId,
      targetStation: units.mm(values.stationMm), targetSide: values.leftFace ? 1 : -1,
      ...(values.digest ? { reviewDigest: values.digest } : {}),
    });
    if (result.state === "staged") {
      ctx.label("Copy the reviewed wall-face part");
      ctx.note({ publicNote: values.showcase ? "Remap the reviewed receptacle and its dedicated branch to Level 2 on LP-1." : "Place only the reviewed device on the destination wall. No connection or circuit is copied." });
    }
    ctx.report("Mounted part remap", result);
  },
});
