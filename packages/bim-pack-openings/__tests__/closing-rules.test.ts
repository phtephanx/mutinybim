/** @jest-environment node */
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, lintEdit } from "@permitzip/bim-lint";
import { RULE_IDS } from "../src";
import { saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, recordIdOf, saveSet, type SetFields, setValues, wall } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;
// Batch 13 (P5 F1): the closer, the latching and the leaves are three rules (they were rated_door_closing_latching).
const CLOSING = new Set<string>([R.closer, R.latching, R.leafClosing, R.holdOpen]);
const HW1 = recordIdOf("openings.hardware_set", "HW-1");

function oneDoor(opts: { wallH?: number; rating?: string; set?: SetFields | null; table?: boolean }): ModelState {
  const raws: unknown[] = [
    level,
    wall("W-1", 0, opts.wallH ? { values: { "arch.fire_resistance": opts.wallH } } : {}),
    door("D-1", "W-1", { ...(opts.rating ? { "arch.fire_rating": opts.rating } : {}), "architecture.door_operation": "SINGLE_SWING_LEFT", "architecture.door_handing": "LH" }),
    ...(opts.table === false ? [] : [saveTable()]),
  ];
  if (opts.set !== null) raws.push(saveSet("HW-1", opts.set ?? {}), setValues(["D-1"], { "openings.hardware_set": "HW-1" }));
  else raws.push(saveSet("HW-OTHER"));
  return apply(set, emptyModel("openings-closing"), raws);
}

const closing = (m: ModelState) => runPackLint(m, set).filter((f) => CLOSING.has(f.rule));

describe("rated_door_closer and rated_door_latching", () => {
  it("a rated door with a closer and positive latching passes", () => {
    expect(closing(oneDoor({ rating: "45 min" }))).toEqual([]);
  });

  const CLOSER_SAYS = "D-1: no closer (hardware set HW-1); a rated door needs a closer.";
  const LATCH_SAYS = "D-1: no latching (hardware set HW-1); a rated door needs positive latching.";
  it.each([
    [{ closingDevice: "none" }, [[R.closer, CLOSER_SAYS]]],
    [{ latching: "none" }, [[R.latching, LATCH_SAYS]]],
    // Batch 13: two claims, two findings (one finding used to say "no closer and no latching").
    [{ closingDevice: "none", latching: "none" }, [[R.closer, CLOSER_SAYS], [R.latching, LATCH_SAYS]]],
  ])("a rated door with %j", (fields, expected) => {
    const out = closing(oneDoor({ rating: "45 min", set: fields }));
    expect(out.map((f) => [f.rule, f.message]).sort()).toEqual(expected);
    for (const f of out) expect([f.severity, f.elementIds]).toEqual(["error", ["D-1", HW1].sort()]);
  });

  it("an unrated door in a rated wall is held to the same hardware, and says why", () => {
    const out = closing(oneDoor({ wallH: 1, set: { closingDevice: "none" } }));
    expect(out.map((f) => f.message)).toEqual(["D-1: no closer (hardware set HW-1); a door in a 1-hour wall needs a closer."]);
  });

  it("a door that is neither rated nor in a rated wall needs neither", () => {
    expect(closing(oneDoor({ set: { closingDevice: "none", latching: "none", holdOpen: "mechanical" } }))).toEqual([]);
  });

  it("a door whose rating doesn't read is not treated as rated", () => {
    expect(closing(oneDoor({ rating: "45-minute", set: { closingDevice: "none" } }))).toEqual([]);
  });

  it.each(["spring_hinge", "operator"])("%s counts as a closer", (c) => {
    expect(closing(oneDoor({ rating: "45 min", set: { closingDevice: c } }))).toEqual([]);
  });

  it.each(["panic_hardware", "fire_exit_hardware"])("%s counts as latching in slice 1", (l) => {
    expect(closing(oneDoor({ rating: "45 min", set: { latching: l } }))).toEqual([]);
  });

  it("a door with no hardware set is left to hardware_set_missing", () => {
    expect(closing(oneDoor({ rating: "45 min", set: null }))).toEqual([]);
  });
});

describe("rated_door_hold_open", () => {
  it("a rated door held open mechanically fails", () => {
    const out = closing(oneDoor({ rating: "90 min", wallH: 2, set: { holdOpen: "mechanical" } }));
    expect(out.map((f) => f.rule)).toEqual([R.holdOpen]);
    expect(out[0]?.severity).toBe("error");
    expect(out[0]?.message).toBe("D-1: mechanical hold-open (hardware set HW-1); a rated door must not be held open without a fire or smoke release.");
  });

  it.each(["none", "electromagnetic_released"])("%s passes", (h) => {
    expect(closing(oneDoor({ rating: "90 min", set: { holdOpen: h } }))).toEqual([]);
  });

  it("applies to an unrated door in a rated wall", () => {
    expect(closing(oneDoor({ wallH: 2, set: { holdOpen: "mechanical" } })).map((f) => f.message)).toEqual([
      "D-1: mechanical hold-open (hardware set HW-1); a door in a 2-hour wall must not be held open without a fire or smoke release.",
    ]);
  });

  it("one set can fail both rules, one finding each", () => {
    expect(closing(oneDoor({ rating: "45 min", set: { closingDevice: "none", holdOpen: "mechanical" } })).map((f) => f.rule).sort()).toEqual([R.closer, R.holdOpen].sort());
  });
});

describe("reads: editing the hardware set re-checks its doors per edit", () => {
  it("removing the closer raises the finding, putting it back resolves it", () => {
    const before = oneDoor({ rating: "45 min" });
    const engine = new LintEngine();
    withPackSet(set, () =>
      withUpgradePolicy(() => true, () => {
        engine.build(before);
        const step = (m: ModelState, raw: unknown) => {
          const res = executeCommand(m, commandSchema.parse(raw));
          if (!res.ok) throw new Error(res.error.message);
          const after = { ...res.model, revision: (m.revision + 1) as Revision };
          const block = lintEdit(engine, {
            before: m, after,
            changedIds: [...res.changedIds, ...res.removedIds].map(String),
            options: { config: DEFAULT_LINT_CONFIG },
            // This test checks invalidation on both edits. The lint budget suite checks timing.
            budgetMs: Number.POSITIVE_INFINITY,
          });
          return { after, block };
        };
        const a = step(before, saveSet("HW-1", { closingDevice: "none" }, "HW-1"));
        expect(a.block.status).toBe("ok");
        expect(a.block.new.map((f) => f.rule)).toContain(R.closer);
        const b = step(a.after, saveSet("HW-1", {}, "HW-1"));
        expect(b.block.status).toBe("ok");
        expect(b.block.resolved.some((id) => id.startsWith(R.closer))).toBe(true);
      }),
    );
  });
});
