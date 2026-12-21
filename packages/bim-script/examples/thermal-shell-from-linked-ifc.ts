/**
 * A model whose architecture is only a linked IFC has no rooms for loads or
 * an energy model to read. `building.thermalShellFromLink` draws the linked
 * walls, outside doors and windows, rooms, floor and roof on one level as
 * native analytical stand-ins, and reports what it left out, merged, moved
 * and could not close.
 *
 * The linked geometry here is a synthetic school wing, 12 m by 8 m, handed
 * over as data: the rows `ctx.model.linkedWalls({ levelId })`,
 * `linkedOpenings` and `linkedSpaces` return. Where the run reads the link
 * itself, leave `linked` out. Everything made carries `analytical.stand_in`,
 * so a pipe in a stand-in wall is no hard clash: the linked wall is the one
 * that is built. A real wall still clashes.
 *
 * Run: npm run example -- thermal-shell-from-linked-ifc
 */
import { building, checks, defineScript, routes, thermal, units } from "@permitzip/bim-script";

const { mm } = units;
const at = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

// Walls as an exported model draws them: outside walls stop at each other's faces, a facing sits beside the south wall.
const wall = (globalId: string, x0: number, y0: number, x1: number, y1: number, thicknessMm: number, baseMm = 0, topMm = 3300) => ({ globalId, start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thicknessMm, baseMm, topMm });
const opening = (globalId: string, openingKind: "door" | "window", x: number, y: number, widthMm: number, baseMm: number, topMm: number) => ({ globalId, openingKind, center: { x, y }, widthMm, baseMm, topMm });
const room = (globalId: string, name: string, x0: number, y0: number, x1: number, y1: number) => ({ globalId, name, box: [x0, y0, 0, x1, y1, 3000] });

const LINKED = {
  linkedModelId: "synthetic-school-wing",
  walls: [
    wall("w-south", 0, 0, 12000, 0, 300),
    wall("w-south-facing", 0, -240, 12000, -240, 100),
    wall("w-north", 0, 8000, 12000, 8000, 300),
    wall("w-west", 0, 150, 0, 7850, 300),
    wall("w-east", 12000, 150, 12000, 7850, 300),
    wall("w-corridor", 150, 5000, 11850, 5000, 150),
    wall("w-partition", 6000, 150, 6000, 4925, 120),
    wall("w-furring", 165, 150, 165, 4925, 30),
    wall("w-parapet", 0, 0, 12000, 0, 300, 3300, 4000),
  ],
  openings: [
    opening("win-101", "window", 2750, 0, 1500, 900, 2100),
    opening("win-102", "window", 8750, 0, 1500, 900, 2100),
    opening("door-101", "door", 2950, 5000, 900, 0, 2100),
    opening("door-exit", "door", 12000, 6450, 900, 0, 2100),
  ],
  spaces: [
    room("sp-101", "101 Classroom", 150, 150, 5940, 4925),
    room("sp-102", "102 Classroom", 6060, 150, 11850, 4925),
    room("sp-100", "Corridor 100", 150, 5075, 11850, 7850),
  ],
};

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.label("Draw a thermal shell from linked walls");
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });

    const shell = building.thermalShellFromLink(ctx, { level, linked: LINKED, height: mm(3300), id: "wing" });
    ctx.report("Thermal shell", shell.summary);
    ctx.report("Left out", shell.dropped);
    ctx.report("Merged walls", shell.merged);
    ctx.report("Rooms", shell.spaces.map((s) => ({ id: s.id, number: s.number, name: s.name, areaM2: s.areaM2, linked: s.source })));
    if (shell.notClosed.length > 0 || shell.openEnds.length > 0) throw new Error(`The shell did not close: ${JSON.stringify({ notClosed: shell.notClosed, openEnds: shell.openEnds })}`);

    // The shell is what loads read: three zones, each bounded on every side.
    const energy = thermal.compileEpJson(ctx);
    ctx.report("Energy model", { valid: energy.summary.valid, counts: energy.summary.counts });
    if (!energy.summary.valid || energy.summary.counts.zones !== 3) throw new Error("The shell did not compile to three thermal zones.");

    // A pipe in the stand-in corridor wall is no clash. The same pipe in a real wall is.
    const corridor = shell.walls.find((w) => w.sources.includes("w-corridor"));
    const real = building.wall(ctx, { id: "wing-real-wall", level, from: at(20000, 0), to: at(26000, 0), thickness: mm(200), height: mm(3300) });
    const pipe = (name: string, x: number, y: number) =>
      routes.along(ctx, {
        level, domain: "pipe", size: routes.pipe(units.in(1), "copper"), height: mm(1000),
        system: { id: `wing-${name}`, kind: "domestic_cold_water", name: `Cold water ${name}` },
        points: [at(x, y - 900), at(x, y + 900)],
      });
    pipe("in-stand-in", 9000, 5000);
    pipe("in-real-wall", 23000, 0);
    const hard = checks.clashes(ctx, { scope: "all", onlyRules: ["clash-hard"] });
    ctx.report("Hard clashes", hard.map((f) => ({ elements: f.elementIds, message: f.message })));
    if (!corridor || hard.some((f) => f.elementIds.includes(corridor.id))) throw new Error("A stand-in wall was in a hard clash.");
    if (!hard.some((f) => f.elementIds.includes(real))) throw new Error("The real wall should still clash with the pipe in it.");
  },
});
