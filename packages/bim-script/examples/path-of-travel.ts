// SPDX-License-Identifier: Apache-2.0
/**
 * Path of travel from every seat of a full dining room to the nearest exit.
 *
 * A 12 m by 8 m dining room with eight four-seat tables, a host stand and two
 * 36 in. exit doors. Each start is where a guest stands up from a seat. Each
 * route is for a 36 in. clear body (a wheelchair's route), narrowing to a 32 in.
 * clear width through a doorway (`doorWidth`). It goes round the tables, chairs,
 * host stand and walls that stand between the floor and 2 m (`building.pathOfTravel`).
 *
 * The room is checked twice. Empty, every seat has a route: there are 970 mm
 * between tucked chairs. Full, each occupied seat is kept clear as a zone running
 * 19 in. out from the table's edge, a common way to measure past seated guests.
 * The aisles between tables close to 854 mm and the strips along the side walls to
 * 912 mm, both under 36 in. The side seats facing an aisle between tables then have
 * no route, and nor do the back row's north seats: the only ways out of the strip
 * behind them are those aisles and strips. A 75 ft limit is tested on each route found.
 *
 * Each route is checked exactly: every straight piece keeps 18 in. clear of
 * everything, or 16 in. inside a doorway. A "not_found" seat is one the search
 * could not route at its grid step, which is not a proof that no route exists.
 * This is a layout check, not a code determination: it needs licensed review.
 *
 * The plan with the full room's routes goes on sheet A-901.
 *
 * Start with a blank model. Existing objects on Level 1 can block the test routes.
 * Run it: `npm run example -- path-of-travel`, or paste it to an assistant
 * connected to the MutinyBIM tool server.
 */
import { building, defineScript, documents, drafting, units, type PathOfTravelKeepOut } from "@permitzip/bim-script";

const mm = units.mm;
// Clear of anything else in the model.
const X = 600_000;
const Y = 300_000;
const at = (x: number, y: number) => ({ x: mm(X + x), y: mm(Y + y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

const TABLE = 900;
/** Where the zone of a seated guest ends, out from the table's edge: 19 in. */
const SEATED = 483;
/** Tables evenly spaced: 970 mm between tucked chairs, and from the outer chairs to the walls. */
const COLUMNS = [1920, 4640, 7360, 10080];
const ROWS = [2000, 5600];

export default defineScript({
  kind: "layout",
  // Everything standing on the level can narrow a route, so the check reads the whole model.
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.label("Path of travel from every seat of a full dining room");
    ctx.note({ publicNote: "Lay out a 32-seat dining room and route every seat to the nearest exit, empty and full." });

    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    // Walls in order from the south-west corner: the south wall first, then the east.
    const walls = building.walls(ctx, { level, points: rect(0, 0, 12000, 8000), closed: true, thickness: mm(150), height: mm(3000) });
    building.door(ctx, { wall: walls.element(1), along: mm(6400), width: units.in(36), height: units.in(84), mark: "X-1" });
    building.door(ctx, { wall: walls.element(2), along: mm(3800), width: units.in(36), height: units.in(84), mark: "X-2" });
    building.furniture(ctx, { level, at: at(700, 7500), width: mm(800), depth: mm(600), height: mm(1050), category: "casework", label: "Host stand" });

    // Eight four-tops; each chair half tucked under its table.
    const seats: { label: string; stand: { x: number; y: number }; zone: [number, number, number, number] }[] = [];
    let t = 0;
    for (const cy of ROWS) for (const cx of COLUMNS) {
      t++;
      building.furniture(ctx, { level, at: at(cx, cy), width: mm(TABLE), height: mm(740), label: `Table T${t}` });
      for (const [side, dx, dy] of [["N", 0, 1], ["S", 0, -1], ["E", 1, 0], ["W", -1, 0]] as const) {
        const c = TABLE / 2 + 200;
        building.furniture(ctx, { level, at: at(cx + dx * c, cy + dy * c), width: mm(450), height: mm(450), label: `Chair T${t}-${side}` });
        // The seated zone: 600 mm wide, from the table's edge out 19 in.; a guest stands up just past it.
        const e = TABLE / 2, o = e + SEATED, w = 300;
        const span = (c: number, d: number) => [Math.min(c + d * e, c + d * o), Math.max(c + d * e, c + d * o)] as const;
        const zone: [number, number, number, number] = dx !== 0
          ? [span(cx, dx)[0], cy - w, span(cx, dx)[1], cy + w]
          : [cx - w, span(cy, dy)[0], cx + w, span(cy, dy)[1]];
        seats.push({ label: `T${t}-${side}`, stand: { x: cx + dx * (o + 50), y: cy + dy * (o + 50) }, zone });
      }
    }

    const check = (keepOut: readonly PathOfTravelKeepOut[]) => building.pathOfTravel(ctx, {
      level,
      from: seats.map((s) => ({ at: at(s.stand.x, s.stand.y), label: s.label })),
      to: ["X-1", "X-2"],
      width: units.in(36),
      doorWidth: units.in(32),
      keepOut,
      limit: units.ft(75),
    });
    const empty = check([]);
    const full = check(seats.map((s) => ({ label: `Seated ${s.label}`, outline: rect(...s.zone) })));
    // Empty, every seat gets out. Full, the side seats facing an aisle between tables are shut in, and so are the
    // back row's north seats: the aisles and the strips along the side walls are all narrower than 36 in. then.
    const shutIn = (label: string) => {
      const [, t, side] = /^T(\d)-([NSEW])$/.exec(label)!;
      const col = (Number(t) - 1) % 4, row = Math.floor((Number(t) - 1) / 4);
      return (side === "E" && col < 3) || (side === "W" && col > 0) || (side === "N" && row === 1);
    };
    if (empty.summary.reached !== seats.length || !full.routes.every((r) => (r.status === "reached") !== shutIn(r.from))) {
      throw new Error(`The dining room routes differ from the example. Try a blank model and check the Level 1 obstacles. Empty ${JSON.stringify(empty.summary)}, full ${JSON.stringify(full.summary)}`);
    }

    // The full room's routes on a plan: each route a line, each seat without one ringed.
    const plan = documents.planView(ctx, { level, name: "Dining room - path of travel, full", scale: 50,
      crop: { from: at(-600, -1200), to: at(12600, 8600) } });
    for (const r of full.routes) {
      if (r.status === "reached" && r.points) drafting.chain(ctx, { view: plan, points: r.points, lineStyle: "medium" });
      else {
        const s = seats.find((x) => x.label === r.from)!;
        drafting.circle(ctx, { view: plan, center: at(s.stand.x, s.stand.y), radius: mm(250), lineStyle: "wide" });
      }
    }
    const sheet = documents.sheet(ctx, { number: "A-901", name: "Path of travel, full dining room" });
    documents.place(ctx, sheet, plan, { x: mm(220), y: mm(150) });

    const text = (m: { value: number } | null | undefined) => (m ? `${m.value.toFixed(2)} m` : "-");
    ctx.report("Empty and full", { empty: empty.summary, full: full.summary, unread: full.unread, grid: full.grid });
    ctx.report("Seats with no route when full", full.routes.filter((r) => r.status !== "reached").map((r) => ({ seat: r.from, status: r.status, why: r.message })));
    ctx.report("Routes when full", full.routes.filter((r) => r.status === "reached").map((r) => ({
      seat: r.from, exit: r.to, length: text(r.length), within75ft: r.withinLimit,
      narrowest: text(r.narrowest?.width), between: r.narrowest?.between.join(" | "), through: r.through?.join(", "),
    })));
  },
});
