/**
 * Join the model's door register to a second reading of the same sheet by door mark, and list what agrees,
 * what differs cell by cell, and what only one register has. The second
 * register is an independent synthetic transcription with planted errors.
 * Set showcase to true for a read-only comparison on A-103. The default
 * example builds three doors on a new model.
 */
import { building, checks, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["opening", "view", "wall", "element_type"] },
  parameters: { showcase: { type: "boolean", label: "Use the Showcase Door Schedule", default: false } },
  run(ctx, { showcase }) {
    let schedule = "Door Schedule";
    if (!showcase) {
      ctx.note({ publicNote: "Build three sample doors and their schedule to compare with a second reading." });
      const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      const walls = building.walls(ctx, { level, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }],
        thickness: units.in(6), height: units.ft(9) });
      for (const [i, mark] of ["X101", "X102", "X103"].entries())
        building.door(ctx, { wall: walls.element(1), along: units.ft(5 + i * 9), width: units.in(36), mark, handing: "LHR" });
      schedule = documents.schedule(ctx, { name: "Door Schedule", classes: ["arch.door"], columns: ["mark",
        { id: "handing", kind: "field", path: "architecture.door_handing", heading: "HANDING" }], sort: ["mark"] });
    }
    const model = documents.scheduleRows(ctx, schedule).rows.map((row) => ({ mark: row.cells.mark ?? null, handing: row.cells.handing ?? null }));
    const scope = showcase ? ["D101", "D102", "D103"] : ["X101", "X102", "X103"];
    const sheet = showcase
      ? [{ mark: "D102", handing: "LHR" }, { mark: "D101", handing: "RHR" }, { mark: "D999", handing: "RH" }]
      : [{ mark: "X101", handing: "LHR" }, { mark: "X102", handing: "RHR" }, { mark: "X999", handing: "RH" }];
    const r = checks.compareRegisters(ctx, {
      a: { name: "model", rows: model.filter((row) => scope.includes(String(row.mark))) },
      b: { name: "second reading", rows: sheet }, key: "mark", fields: ["handing"],
    });
    ctx.label("Door register crosswalk");
    ctx.report("Door register crosswalk", { sheet: showcase ? "A-103" : "Sample", scope, ...r });
  },
});
