// SPDX-License-Identifier: Apache-2.0
// Parse an untrusted, host-selected IFC out of process, without the web host's credentials.
import { readFile } from "node:fs/promises";
import { IfcAPI } from "web-ifc";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { linkedPlanDisplay, matchLinkedStorey } from "@permitzip/bim-kernel";
import { cutIfcPlan, fromRowMajor, IDENTITY4, listStoreys } from "@permitzip/bim-sheets/ifc-plan";
import { cutInput } from "./ifc-plan-input";

const [file, spec] = process.argv.slice(2);
if (!file || !spec) throw new Error("Missing plan input.");
const input = cutInput.safeParse(JSON.parse(spec));
if (!input.success) throw new Error("Invalid plan input.");
const { id, label, discipline, placement, cut } = input.data;
const bytes = await readFile(file);
const ifcToHostMetres = placement ? fromRowMajor(placement) : IDENTITY4;
installFirstPartyAddOns();
// web-ifc binds console.log at init, including for WASM diagnostics. The
// isolated worker reserves stdout for exactly one JSON response.
console.log = console.error;
const api = new IfcAPI();
await api.Init();
const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
let phase: "frame" | "cut" = "frame";
try {
  const match = matchLinkedStorey(listStoreys(api, model, ifcToHostMetres), {
    level: cut.level, levelElevationMm: cut.levelElevationMm, linkLabel: label, chosen: cut.linkedStoreys?.[id],
  });
  if (!match.ok) {
    process.stdout.write(JSON.stringify({ referenceId: id, label, reason: match.question, levelChoice: {
      linkId: id, level: cut.level, options: match.candidates.map(s => s.name),
    } }));
  } else {
    phase = "cut";
    const { plan } = cutIfcPlan(api, model, {
      id, file: "linked.ifc", bytes, discipline, ifcToHostMetres,
      storeyName: match.storey.name, cutAboveLevelMm: cut.cutHeightMm,
      hiddenLines: cut.hiddenLines, minObjectMm: cut.minObjectMm, detail: cut.detailLevel,
      lookingUp: cut.lookingUp, underlayBelow: cut.underlayBelow,
      lowestAboveLevelMm: cut.lowestAboveLevelMm, topAboveLevelMm: cut.topAboveLevelMm,
      display: linkedPlanDisplay(),
      ...(cut.hiddenElements?.[id]?.length ? { skipGlobalIds: cut.hiddenElements[id] } : {}),
    });
    process.stdout.write(JSON.stringify({ label, plan }));
  }
} catch {
  process.stdout.write(JSON.stringify({ failure: phase }));
} finally {
  api.CloseModel(model);
}
