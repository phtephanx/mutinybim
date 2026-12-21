// SPDX-License-Identifier: Apache-2.0
import { canonicalJson } from "../canonical";
import { contentDigestOfSync } from "../authorship/content-digest";
import { utf8Bytes, type ContentDigest } from "../authorship/canonical";
import { organizationOf } from "../organization/model";
import type { ModelState } from "../types";
import type { SheetScene } from "./sheet";
import { buildSheetSceneFor } from "./views";

/** Which note, run or markup drew a mark. The PDF writer doesn't print these, so recreating an item as it was isn't a change. */
const OWNER_KEYS: ReadonlySet<string> = new Set(["itemId", "noteId", "markupId"]);
/** Only choose where crossing runs break, which a sheet scene has already drawn. */
const CROSSING_KEYS: ReadonlySet<string> = new Set(["runGroup", "runElevationMm"]);

function printedFields(value: object, crossingsBroken: boolean): object {
  // Most primitives (especially dense linework) carry no editor-only fields.
  if (!("itemId" in value || "noteId" in value || "markupId" in value ||
    (crossingsBroken && ("runGroup" in value || "runElevationMm" in value)))) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !OWNER_KEYS.has(key) && !(crossingsBroken && CROSSING_KEYS.has(key))));
}

/** `sha384:` of what a sheet scene prints, leaving out the model revision and what only the editor reads. */
export function printSceneHash(scene: SheetScene, blackOnly = false): ContentDigest {
  const broken = scene.crossingsBroken === true;
  const printed = {
    paper: scene.paper,
    blackOnly,
    crossingsBroken: broken,
    clipRegions: scene.clipRegions ?? {},
    primitives: scene.primitives.map((p) => printedFields(p, broken)),
    textBlocks: (scene.textBlocks ?? []).map((b) => printedFields(b, broken)),
    // A picture with its own address prints from that; its file id then only repeats the item's id.
    images: (scene.images ?? []).map(({ name: _name, fileId, ...image }) => ({ ...printedFields(image, broken), ...(image.uri === undefined ? { fileId } : {}) })),
    // The placement ID is for editing. The detail PDF and its position are unchanged on recreation.
    details: scene.details.map(({ id: _id, ...detail }) => detail),
    fonts: scene.fonts ?? [],
    codeSlot: scene.codeSlot ?? null,
  };
  return contentDigestOfSync(utf8Bytes(canonicalJson(printed)), "sha384");
}

/** The print hash of a sheet drawn from `model`, in colour or black only as its project prints. */
export function sheetPrintHash(model: ModelState, sheetId: string, projectName = ""): ContentDigest {
  // Proof can inspect review markups, but they are excluded from the native print.
  const scene = buildSheetSceneFor(model, sheetId, { projectName });
  return printSceneHash(scene, organizationOf(model).printBlackOnly);
}
