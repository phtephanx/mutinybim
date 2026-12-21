/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinPartType, type BimElement, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { liveDisplayOf } from "../src/live-display";

installFirstPartyAddOns();

it("does not let the Equipment switch hide generic imported geometry in live 3D", () => {
  const rtu = builtinPartType("builtin:rtu-5-ton@1");
  if (!rtu) throw new Error("missing synthetic equipment type");
  const log = twoLevels("generic-import-3d");
  log.ok({ type: "place_part", partId: "generic-steel", typeId: "generic-steel-type", partType: { ...rtu.definition, category: "generic", familyName: "Synthetic imported steel geometry" }, levelId: "L1", position: { x: 1000, y: 1000 } });
  log.ok({ type: "place_part", partId: "rtu", typeId: "rtu-type", partType: rtu.definition, levelId: "L1", position: { x: 2000, y: 1000 } });
  const model = log.head as ModelState;
  const generic = model.elements["generic-steel"] as BimElement;
  const equipment = model.elements.rtu as BimElement;
  const view: Pick<ViewElement, "props"> = { props: { hiddenCategories: ["equipment"] } };
  const display = liveDisplayOf(model, {}, view);
  expect(display?.(generic).visible).toBe(true);
  expect(display?.(equipment).visible).toBe(false);
});
