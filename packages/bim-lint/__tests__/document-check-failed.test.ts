/**
 * @jest-environment node
 *
 * A document check that crashes must say so (#1465). Each rule here reads
 * three sheets or schedules: a clean one, one whose check is made to throw,
 * and one with a real problem. The crash used to be written to the console
 * and nothing else, so the second looked as clean as the first.
 */
import type { BimElement, Command, Sheet, ViewElement, Viewport } from "@permitzip/bim-kernel";
import { ALL_RULES, LintEngine, lintEdit, notCheckedWords, type Finding, type RuleDef } from "../src";
import { config, id, Model } from "./fixtures";

const meta = { version: 0, authoredRev: {}, partition: { level: "project", zone: "documents", discipline: "mechanical" as const } };
const sheet = (sheetId: string, number: string, props: Sheet["props"] = {}) =>
  ({ ...meta, id: id(sheetId), kind: "sheet", number, title: "Plan", viewIds: [], props }) as Sheet;
const schedule = (viewId: string, name: string, category: string) =>
  ({ ...meta, id: id(viewId), kind: "view", name, viewType: "schedule", cropMin: { x: 0, y: 0 }, cropMax: { x: 1, y: 1 }, props: { schedule: { category, columns: [{ field: "mark" }] } } }) as ViewElement;
const placed = (viewId: string, x: number) =>
  ({ ...meta, id: id(`vp-${viewId}`), kind: "viewport", sheetId: id("s-1"), viewId: id(viewId), center: { x, y: 150 }, size: { x: 100, y: 100 }, scale: 48 }) as Viewport;

/** Two notes on the same spot of a sheet: a real label collision. */
function overlap(m: Model, sheetId: string): string[] {
  return ["a", "b"].flatMap((n, i) =>
    m.ok({ type: "add_drawing_item", itemId: `${sheetId}-${n}`, ownerId: sheetId, shape: "text", points: [{ x: 60 + i, y: 60 }], text: i ? "SEE STRUCTURAL" : "VERIFY IN FIELD" } as Command));
}

const fault = () => { throw new Error("injected fault"); };

/** The stock rule, except that what it evaluates (the schedule's definition, or the model's settings for a sheet) throws for an id in `broken`. */
function faulty(ruleId: string, broken: ReadonlySet<string>): RuleDef {
  const rule = ALL_RULES.find((r) => r.id === ruleId);
  if (!rule) throw new Error(`no rule ${ruleId}`);
  return {
    ...rule,
    run(ctx, el: BimElement) {
      if (!broken.has(el.id)) return rule.run(ctx, el);
      if (el.kind === "view") return rule.run(ctx, { ...el, props: { ...el.props, schedule: new Proxy({}, { get: fault }) } } as ViewElement);
      return rule.run({ ...ctx, model: Object.defineProperty({ ...ctx.model }, "settings", { enumerable: true, get: fault }) }, el);
    },
  };
}

const labels = () => {
  const m = new Model();
  m.put(sheet("a", "M-101"), sheet("b", "M-102"), sheet("c", "M-103"));
  overlap(m, "c");
  return m.head;
};
const titles = () => {
  const m = new Model();
  // C's client is longer than its title block has room for.
  m.put(sheet("a", "M-101"), sheet("b", "M-102"), sheet("c", "M-103", { fields: { client: "Northgate ".repeat(40).trim() } }));
  return m.head;
};
const schedules = () => {
  const m = new Model();
  m.placeRtu("rtu-1", { x: 5000, y: 5000 });
  m.put(sheet("s-1", "M-601"), schedule("a", "RTUs", "mechanical_equipment"), schedule("b", "Fans", "mechanical_equipment"), schedule("c", "Fixtures", "plumbing_fixture"), placed("a", 100), placed("b", 250), placed("c", 400));
  return m.head;
};

const CASES = [
  { rule: "labels-collide-on-sheet", model: labels, said: "Sheet M-102 not checked for label collisions. The check failed: injected fault", real: /^Sheet M-103: 2 labels in 1 collisions/ },
  { rule: "title-field-not-printing", model: titles, said: "Sheet M-102's title block not checked. The check failed: injected fault", real: /^Sheet M-103's title block: client set but/ },
  { rule: "empty-schedule-on-sheet", model: schedules, said: "Schedule Fans not checked for rows. The check failed: injected fault", real: /^Schedule Fixtures is on a sheet with no rows/ },
];

describe("a document check that crashes", () => {
  let logged: jest.SpyInstance;
  beforeEach(() => { logged = jest.spyOn(console, "error").mockImplementation(() => undefined); });
  afterEach(() => logged.mockRestore());

  it.each(CASES)("$rule: names what it couldn't check, still checks the next one, and clears once it runs", ({ rule, model, said, real }) => {
    const broken = new Set(["b"]);
    const engine = new LintEngine([faulty(rule, broken)]);
    engine.build(model());
    const check = () => engine.check({ config: config({ ruleset: "issue", include_linked: false }), projectName: "Hilltop Bistro" });
    const first = check();
    const of = (elementId: string) => first.filter((f) => f.elementIds.includes(elementId));

    expect(of("a")).toEqual([]);
    expect(of("b")).toEqual([expect.objectContaining({ id: `${rule}:b|subject:not-checked`, rule, severity: "warning", elementIds: ["b"], subject: "not-checked", message: said })]);
    expect(of("c")).toEqual([expect.objectContaining({ rule, message: expect.stringMatching(real) })]);
    expect(of("c")[0]?.subject).toBeUndefined();
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("[bim-lint]"), expect.objectContaining({ err: expect.any(Error) }));

    broken.clear();
    expect(check().map((f) => f.elementIds.includes("c"))).toEqual([true]);
  });

  it("still checks the rest when what was thrown has no message to read", () => {
    const m = new Model();
    m.put(sheet("a", "M-101"), sheet("b", "M-102"));
    const stock = faulty("labels-collide-on-sheet", new Set());
    const engine = new LintEngine([{ ...stock, run: (ctx, el) => stock.run({ ...ctx, model: Object.defineProperty({ ...ctx.model }, "settings", { enumerable: true, get: () => { throw Object.create(null); } }) }, el) }]);
    engine.build(m.head);
    expect(engine.check({ config: config({ ruleset: "issue" }) }).map((f) => f.message)).toEqual(["M-101", "M-102"].map((n) => `Sheet ${n} not checked for label collisions. The check failed`));
  });

  it("keeps a long sheet name from pushing out the words that say it wasn't checked", () => {
    const m = new Model();
    m.put(sheet("b", "M".repeat(300)));
    const engine = new LintEngine([faulty("labels-collide-on-sheet", new Set(["b"]))]);
    engine.build(m.head);
    const [found] = engine.check({ config: config({ ruleset: "issue" }) });
    expect(found?.message).toMatch(/not checked for label collisions\. The check failed: injected fault$/);
    expect(found?.message.length).toBeLessThanOrEqual(160);
  });

  it("doesn't tell the person saving an edit that a collision is resolved when its check crashed", () => {
    const m = new Model();
    m.put(sheet("c", "M-103"));
    overlap(m, "c");
    const broken = new Set<string>();
    const engine = new LintEngine([faulty("labels-collide-on-sheet", broken)]);
    let edits = 0;
    const accepted = new Set<string>();
    const save = () => {
      const before = m.head;
      m.put({ ...sheet("c", "M-103"), title: `Plan ${++edits}` });
      return lintEdit(engine, { before, after: m.head, changedIds: ["c"], options: { config: config({ ruleset: "issue" }), accepted }, budgetMs: Infinity });
    };
    engine.build(m.head);
    expect(save()).toMatchObject({ status: "ok", new: [], resolved: [] });

    // It fails only once the edit is in, so the collision is there before and unknown after.
    const run = engine.run.bind(engine);
    const saveAndCrash = () => {
      const spy = jest.spyOn(engine, "run").mockImplementationOnce(run).mockImplementationOnce((...args) => { broken.add("c"); return run(...args); });
      const block = save();
      spy.mockRestore();
      return block;
    };
    const crashed = saveAndCrash();
    const said = "Sheet M-103 not checked for label collisions. The check failed: injected fault";
    expect(crashed).toMatchObject({ new: [{ rule: "labels-collide-on-sheet", msg: said }], resolved: [], reason: `${said}.` });

    // Still failing on the next edit: nothing new to list, but the sheet isn't clean either.
    expect(save()).toMatchObject({ new: [], resolved: [], reason: `${said}.` });

    broken.clear();
    const back = save();
    expect(back.reason).toBeUndefined();
    expect(back.new).toEqual([]);

    // Someone accepted the failure: it stays quiet, but the collision still isn't resolved.
    accepted.add("labels-collide-on-sheet:c|subject:not-checked");
    const quiet = saveAndCrash();
    expect(quiet).toMatchObject({ new: [], resolved: [] });
    expect(quiet.reason).toBeUndefined();
  });

  it("counts the other failed checks in the one line a summary has room for", () => {
    const failed = (message: string) => ({ message, subject: "not-checked" }) as Finding;
    const real = { message: "two labels collide" } as Finding;
    expect(notCheckedWords([real])).toBeNull();
    expect(notCheckedWords([real, failed("Sheet 1 not checked")])).toBe("Sheet 1 not checked.");
    expect(notCheckedWords([failed("Sheet 1 not checked"), real, failed("b"), failed("c")])).toBe("Sheet 1 not checked. 2 more checks failed too.");
  });
});
