/**
 * @jest-environment node
 *
 * An imported wall's kept net quantities stop describing it once an opening is cut in it, and both readers say so
 * from the same check (`keptSetsCurrent`): `ifc.keptSets` reports them out of date, and the IFC writer leaves them
 * out with a warning. A solid 4 × 3 × 0.2 m wall with NetSideArea 12 m² and NetVolume 2.4 m³ gets a 1 × 2 m opening;
 * then a resize; then undoing the opening brings them back as current. A second imported wall nobody touches is the
 * control. Synthetic STEP only.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { exportIfc, importIfc } from "@permitzip/bim-ifc";
import { landImport, type ModelState } from "@permitzip/bim-kernel";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { hostModel, IfcText } from "../../bim-ifc/__tests__/i9-fixtures";
import { defineScript, ifc, runScript, sliceModel } from "../src";
import type { IfcKeptSetsRead } from "../src/kit-ifc";

beforeAll(() => installFirstPartyAddOns());

const PROJECT = { id: "8a0c1d2e-3f40-4a5b-9c6d-7e8f90a1b2c3", name: "Net quantities" };
const STAMP = "2026-12-18T00:00:00Z";
const opts = { model: hostModel(), referenceId: "ref", sourceKey: "net", sourceId: "ver-1", label: "Net quantities", disciplines: ["architecture"] };

/** Two solid 4 × 3 × 0.2 m walls, each with its net side area and net volume. */
function twoSolidWalls(): string {
  const f = IfcText.start();
  f.storey("Level 1", 0);
  for (const [name, y] of [["Cut wall", 0], ["Control wall", 5000]] as const) {
    const wall = f.wall("Level 1", name, [0, y], 4000, 200, 3000);
    const area = f.add("IFCQUANTITYAREA", "'NetSideArea',$,$,12.,$");
    const volume = f.add("IFCQUANTITYVOLUME", "'NetVolume',$,$,2.4,$");
    const qto = f.add("IFCELEMENTQUANTITY", `${f.guid()},$,'Qto_WallBaseQuantities',$,$,(#${area},#${volume})`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${qto}`);
  }
  return f.text();
}

function landed(): { log: Log; cut: string; control: string } {
  const plan = importIfc(twoSolidWalls(), opts);
  const land = landImport(opts.model, plan.records);
  expect(land.dropped).toEqual([]);
  const walls = Object.values(land.model.elements).filter((e) => e.kind === "wall");
  // The cut wall runs along y = 0, the control wall 5 m north of it.
  const at = (y: number) => walls.find((w) => w.kind === "wall" && Math.abs(w.start.y - y) < 1)?.id;
  const cut = at(0);
  const control = at(5000);
  if (!cut || !control) throw new Error("both walls should land");
  return { log: new Log(land.model), cut, control };
}

/** What `ifc.keptSets` and `ifc.keptValue` say of one wall, read by a script that reads that wall only. */
async function kitRead(model: ModelState, wallId: string): Promise<{ kept: IfcKeptSetsRead; area: unknown }> {
  let out: { kept: IfcKeptSetsRead; area: unknown } | undefined;
  const script = defineScript({
    kind: "layout", reads: { ids: [wallId] }, parameters: {},
    run(ctx) {
      out = { kept: ifc.keptSets(ctx, wallId), area: ifc.keptValue(ctx, wallId, "Qto_WallBaseQuantities", "NetSideArea") };
      ctx.report("Quantities current", out.kept.quantitiesCurrent);
    },
  });
  await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "sha256:net-quantities" });
  if (!out) throw new Error("the script didn't run");
  return out;
}

/** The writer's view: whether each wall's quantity set is in the file, and the warnings. */
function written(model: ModelState) {
  const exported = exportIfc({ model, project: PROJECT, timeStamp: STAMP });
  return {
    qtoSets: exported.text.match(/'Qto_WallBaseQuantities'/g)?.length ?? 0,
    netArea: (exported.text.match(/'NetSideArea',\$,\$,12\./g) ?? []).length,
    warnings: exported.report.warnings.join("\n"),
  };
}

describe("an opening cut into an imported wall: its kept net quantities, read by a script and by the IFC writer", () => {
  it("refuses to report an empty wall when its openings were omitted from the read", async () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    f.wall("Level 1", "Wall", [0, 0], 4000, 200, 3000);
    const log = new Log(landImport(opts.model, importIfc(f.text(), opts).records).model);
    const hostId = Object.values(log.head.elements).find((e) => e.kind === "wall")!.id;
    log.ok({ type: "create_hosted", elementId: "opening-1", kind: "opening", openingType: "window", hostId, s: 2000, side: 1, size: { widthMm: 1000, heightMm: 1200 } });
    const read = (kinds: string[]) => {
      const script = defineScript({
        kind: "layout", reads: { kinds }, parameters: {},
        run(ctx) { ctx.report("holes", ifc.holes(ctx, hostId).holes.length); },
      });
      return runScript(script, { slice: sliceModel(log.head, script.manifest.reads), values: {}, scriptHash: "sha256:wall-holes" });
    };
    await expect(read(["wall"])).rejects.toThrow(/opening.*reads.kinds/);
    expect((await read(["wall", "opening"])).report).toEqual([{ label: "holes", value: 1 }]);
  });

  it("as landed, both walls' net quantities are current to both readers", async () => {
    const { log, cut, control } = landed();
    for (const id of [cut, control]) {
      const read = await kitRead(log.head, id);
      expect(read.kept.quantitiesCurrent).toBe(true);
      expect(read.area).toMatchObject({ kind: "quantity", value: 12 });
    }
    expect(written(log.head)).toMatchObject({ qtoSets: 2, netArea: 2 });
    expect(written(log.head).warnings).not.toMatch(/kept from imported files left out/);
  });

  it("a 1 × 2 m opening withholds the cut wall's stale net quantities, with a warning; the control wall's stay; undo brings them back", async () => {
    const { log, cut, control } = landed();
    const opening = log.ok({ type: "create_hosted", elementId: "cut-opening", kind: "opening", openingType: "window", hostId: cut, s: 2000, side: 1, size: { widthMm: 1000, heightMm: 2000 }, values: { "opening.sill_mm": 500 } });

    const cutRead = await kitRead(log.head, cut);
    expect(cutRead.kept.quantitiesCurrent).toBe(false);
    // The file's value is still there to read, as the file wrote it; `quantitiesCurrent` says it no longer describes the wall.
    expect(cutRead.area).toMatchObject({ kind: "quantity", value: 12 });
    expect((await kitRead(log.head, control)).kept.quantitiesCurrent).toBe(true);
    const afterCut = written(log.head);
    expect(afterCut).toMatchObject({ qtoSets: 1, netArea: 1 });
    expect(afterCut.warnings).toMatch(/1 quantity set kept from imported files left out/);

    log.ok({ type: "undo", revision: opening.revision });
    expect((await kitRead(log.head, cut)).kept.quantitiesCurrent).toBe(true);
    expect(written(log.head)).toMatchObject({ qtoSets: 2, netArea: 2 });
    expect(written(log.head).warnings).not.toMatch(/kept from imported files left out/);
  });

  it("a resize withholds them too; the control wall's stay", async () => {
    const { log, cut, control } = landed();
    log.ok({ type: "set_element_thickness", elementIds: [cut], thicknessMm: 300 });
    expect((await kitRead(log.head, cut)).kept.quantitiesCurrent).toBe(false);
    expect((await kitRead(log.head, control)).kept.quantitiesCurrent).toBe(true);
    const after = written(log.head);
    expect(after).toMatchObject({ qtoSets: 1, netArea: 1 });
    expect(after.warnings).toMatch(/1 quantity set kept from imported files left out/);
  });
});
