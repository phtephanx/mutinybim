/**
 * @jest-environment node
 *
 * `parts.connectorAt` and `parts.placement`: a placed part's connector in
 * model terms (plan x and y, z above the level, elevation, facing, size) and
 * its base height, read with the kernel's own connector read. Before them a
 * script turned the type's local connector offset by hand and guessed the
 * base height; a pipe leg out of a turned unit along its facing was then
 * refused for running off east-west. Both now hold: the read matches an
 * independent calculation, and a route built from `ahead()` is accepted.
 */
import { DEFAULT_SETTINGS, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { defineScript, kitDeclarations, parts, routes, runScript, searchReference, sliceModel, equipment, units, type PartConnectorRead, type PartPlacementRead } from "../src";

const FEATURES = Object.values(PROTOCOL_FEATURES);
const LEVEL_MM = 3048;

function baseModel(): ModelState {
  const level = { id: "L2", version: 1, authoredRev: {}, kind: "level", name: "Level 2", elevationMm: LEVEL_MM } as unknown as BimElement;
  return { modelId: "connector-at-kit", revision: 1 as Revision, elements: { L2: level }, connections: [], settings: DEFAULT_SETTINGS };
}

type Ctx = Parameters<Parameters<typeof defineScript>[0]["run"]>[0];

/** A synthetic unit: condensate connector 300 mm along +X, 100 mm toward -Y, 200 mm up, facing +X. Turned `rot`° at (5000, 4000), 600 mm off the level. */
function placeUnit(ctx: Ctx, rot: number): string {
  const b = parts.part("Synthetic unit", { category: "mechanical_equipment", type: "Test" });
  b.box({ length: units.mm(600), width: units.mm(400), height: units.mm(400) });
  b.connectorAt({ id: "cd", label: "Condensate", domain: "pipe", systemKind: "condensate", shape: "round", diameter: units.in(0.75), at: [units.mm(300), units.mm(-100), units.mm(200)], facing: [1, 0, 0], flowDirection: "out" });
  ctx.edit({ type: "save_part_types", types: [{ typeId: "test.unit", definition: b.build() }] });
  return equipment.place(ctx, { level: "L2", type: "test.unit", at: { x: units.mm(5000), y: units.mm(4000) }, height: units.mm(600), rotationDeg: rot, mark: "U-1" }).id;
}

async function run(body: (ctx: Ctx) => void) {
  const script = defineScript({ kind: "route", reads: { all: true }, parameters: {}, run: (ctx) => body(ctx) });
  return runScript(script, { slice: sliceModel(baseModel(), { all: true }, [], FEATURES), values: {}, scriptHash: "sha256:connector-at-kit" });
}

const mm = (m: { kind: string; value: number }) => units.in_(m as Parameters<typeof units.in_>[0], "mm");

describe("parts.connectorAt and parts.placement", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("reports a connector rounded to east as 0°", async () => {
    const out = await run((ctx) => {
      ctx.report("heading", parts.connectorAt(ctx, placeUnit(ctx, 359.9999999), "cd").headingDeg);
    });
    expect(out.report?.find((r) => r.label === "heading")?.value).toBe(0);
  });

  it("reads a turned part's connector where it is and the way it faces, with the part's base height", async () => {
    const rot = 30;
    const out = await run((ctx) => {
      const id = placeUnit(ctx, rot);
      const c = parts.connectorAt(ctx, id, "cd");
      ctx.report("c", { ...c, ahead: c.ahead(units.mm(1000), units.mm(500)) });
      ctx.report("p", parts.placement(ctx, id));
    });
    expect(out.kind).toBe("edits");
    const c = out.report?.find((r) => r.label === "c")?.value as Omit<PartConnectorRead, "ahead"> & { ahead: { x: { kind: string; value: number }; y: { kind: string; value: number } } };
    const p = out.report?.find((r) => r.label === "p")?.value as PartPlacementRead;
    // Independent: turn (300, -100) by 30° about the insertion point.
    const a = (rot * Math.PI) / 180;
    const ex = 5000 + 300 * Math.cos(a) + 100 * Math.sin(a);
    const ey = 4000 + 300 * Math.sin(a) - 100 * Math.cos(a);
    expect(mm(c.x)).toBeCloseTo(ex, 2);
    expect(mm(c.y)).toBeCloseTo(ey, 2);
    expect(mm(c.z)).toBeCloseTo(800, 3);
    expect(mm(c.elevation)).toBeCloseTo(LEVEL_MM + 800, 3);
    expect(c.direction.x).toBeCloseTo(Math.cos(a), 5);
    expect(c.direction.y).toBeCloseTo(Math.sin(a), 5);
    expect(c.headingDeg).toBeCloseTo(30, 3);
    expect(c.size).toMatchObject({ shape: "round" });
    if (c.size.shape === "round") expect(mm(c.size.diameter)).toBeCloseTo(19.05, 2);
    expect(c).toMatchObject({ partId: p.id, connectorId: "cd", domain: "pipe", systemKind: "condensate", levelId: "L2", joinedTo: null });
    // 1000 along the facing and 500 to its left.
    expect(mm(c.ahead.x)).toBeCloseTo(ex + 1000 * Math.cos(a) - 500 * Math.sin(a), 2);
    expect(mm(c.ahead.y)).toBeCloseTo(ey + 1000 * Math.sin(a) + 500 * Math.cos(a), 2);
    expect(mm(p.base)).toBeCloseTo(600, 3);
    expect(mm(p.baseElevation)).toBeCloseTo(LEVEL_MM + 600, 3);
    expect(mm(p.levelElevation)).toBeCloseTo(LEVEL_MM, 3);
    expect(p.rotationDeg).toBe(rot);
    expect(mm(p.x)).toBeCloseTo(5000, 3);
  });

  it.each([30, 6, 0.41])("a condensate run from ahead() points leaves a unit turned %s° straight and runs square to it", async (rot) => {
    const out = await run((ctx) => {
      const id = placeUnit(ctx, rot);
      const c = parts.connectorAt(ctx, id, "cd");
      routes.along(ctx, {
        id: "cd", level: "L2", domain: "pipe", size: routes.pipe(units.in(0.75), "pvc"), system: { id: "sys-cd", kind: "condensate", name: "Condensate" },
        from: { kind: "part", partId: id, connectorId: "cd" },
        points: [c.ahead(units.ft(2)), c.ahead(units.ft(2), units.ft(-4)), c.ahead(units.ft(8), units.ft(-4))],
      });
      ctx.report("joined", parts.connectorAt(ctx, id, "cd").joinedTo);
    });
    if (out.kind !== "edits") throw new Error(JSON.stringify(out));
    expect(out.report?.find((r) => r.label === "joined")?.value).toEqual({ elementId: "cd-s1", port: "start" });
  });

  it("says what it needs when the part or connector isn't there", async () => {
    await expect(run((ctx) => {
      const id = placeUnit(ctx, 0);
      parts.connectorAt(ctx, id, "drain");
    })).rejects.toThrow(/U-1 has no connector "drain"; its connectors are "cd"/);
    await expect(run((ctx) => {
      parts.placement(ctx, "L2");
    })).rejects.toThrow(/L2 is a level, not a placed part/);
  });

  it("is in the reference, found by the words people use", () => {
    expect(kitDeclarations()).toMatch(/connectorAt\(ctx: ScriptContext, partId: string, connectorId: string\): PartConnectorRead/);
    expect(kitDeclarations()).toMatch(/placement\(ctx: ScriptContext, partId: string\): PartPlacementRead/);
    for (const q of ["connector world position", "where is a part's connector", "pipe a rotated unit", "part base height above level"]) {
      const names = searchReference(q, 5).map((h) => h.name);
      expect(names.slice(0, 3).some((n) => n === "parts.connectorAt" || n === "parts.placement" || n === "connector-square-route")).toBe(true);
    }
  });
});
