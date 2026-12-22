/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { OPENING_SILL_KEY } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { acoustics, defineScript, documents, runScript, sliceModel, units } from "../src";
import { sliceHoldsAll } from "../src/slice";

installFirstPartyAddOns();

it("requires wall cuts for saved panel backing and withholds the report when the cut is supplied", async () => {
  const m = twoLevels();
  m.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { heightMm: 3000, thicknessMm: 200 } });
  const product = { product: "Fabric", mount: "wall", role: "absorber" } as const;
  const partType = acoustics.panel({
    ...product, width: units.mm(600), length: units.mm(1200), thickness: units.mm(50),
    reports: [{ ...product, source: "Synthetic", revision: "A", basis: "assumed", gapMm: 25, backing: "Board",
      thicknessMm: 50, bands: [0.15, 0.45, 0.72, 0.81, 0.86, 0.75] }],
  });
  m.ok({ type: "place_part", partId: "panel", typeId: "sample.fabric", partType, levelId: "L1",
    position: { x: 0, y: 0 }, offsetMm: 800, mark: "W03", values: { ac_gap: 25, ac_backing: "Board" },
    host: { kind: "wall_face", elementId: "wall", stationMm: 3000, side: 1 } });
  // A separate wall cut keeps the limited read genuinely partial even when the host brings every one of its own cuts.
  m.ok({ type: "create_element", kind: "wall", elementId: "other", levelId: "L2",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { heightMm: 3000, thicknessMm: 200 } });
  m.ok({ type: "create_hosted", kind: "opening", openingType: "opening", elementId: "other-cut", hostId: "other", side: 1,
    s: 3000, size: { widthMm: 100, heightMm: 100 }, values: { [OPENING_SILL_KEY]: 900 } });
  const before = m.head;
  m.ok({ type: "create_hosted", kind: "opening", openingType: "opening", elementId: "cut", hostId: "wall", side: 1,
    s: 3000, size: { widthMm: 100, heightMm: 100 }, values: { [OPENING_SILL_KEY]: 900 } });
  const study = { speakerId: "a", listenerId: "b", panelIds: ["panel"], height: units.mm(1200) };
  for (const reads of [{ ids: ["wall", "panel"] }, { kinds: ["wall", "part", "part_type"], levels: true }]) {
    const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) {
      const missing = /opening.*reads.kinds/;
      expect(() => ctx.model.ofKind("opening")).toThrow(missing);
      expect(() => acoustics.takeoff(ctx, study.panelIds)).toThrow(missing);
      expect(() => acoustics.paths(ctx, study)).toThrow(missing);
      expect(() => acoustics.response(ctx, study)).toThrow(missing);
      expect(() => acoustics.listeningMap(ctx, { ...study, seatIds: ["a", "b"] })).toThrow(missing);
      expect(() => acoustics.exchange(ctx, "panel", "another")).toThrow(missing);
      ctx.report("Missing cuts", true);
    } });
    const slice = sliceModel(m.head, reads, [], SERVER_FEATURES);
    // Host geometry includes its cuts without granting a complete opening read.
    expect(slice.elements.cut).toMatchObject({ kind: "opening", hostId: "wall" });
    expect(slice.elements["other-cut"]).toBeUndefined();
    expect(sliceHoldsAll(slice, "opening")).toBe(false);
    await runScript(script, { slice, values: {}, scriptHash: "limited" });
  }
  const saved = m.head;
  for (const opening of [false, true]) {
    const reads = { levels: true, kinds: ["wall", "part", "part_type", "element_type", "mounting_plane", "view", ...(opening ? ["opening"] : [])] };
    const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) {
      const view = acoustics.schedule(ctx, "ac.schedule");
      const rows = () => documents.scheduleRows(ctx, view).rows;
      if (!opening) expect(rows).toThrow(/missing .*opening/);
      else expect(rows()[0]?.cells.treatment_basis).toBe("Not proven / mount");
    } });
    await runScript(script, { slice: sliceModel(saved, reads, [], SERVER_FEATURES), values: {}, scriptHash: "schedule" });
  }
  for (const reads of [{ ids: ["wall", "panel"], kinds: ["opening"] }, { all: true }]) {
    for (const model of [before, m.head]) {
      const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) {
        const row = acoustics.takeoff(ctx, study.panelIds).rows[0]!;
        expect(row.basis).toBe(model === before ? "Assumed" : "Not proven / mount");
        expect(row.bands === null).toBe(model !== before);
        ctx.report("Basis", row.basis);
      } });
      await runScript(script, { slice: sliceModel(model, reads, [], SERVER_FEATURES), values: {}, scriptHash: "with-cuts" });
    }
  }
});
