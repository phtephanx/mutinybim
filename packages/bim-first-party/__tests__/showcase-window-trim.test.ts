/**
 * @jest-environment node
 *
 * Showcase A-1101: window surrounds and install kits on a facade's outside
 * face. The coordination check read each surround, mounted on the outside
 * face past the slab's edge, as outside the building, and each kit seated in
 * a window's rough opening as a hard clash with the wall. A part on a face of
 * a wall that is there is held up by it, and a window cuts its opening
 * through the wall as a plain wall opening does. A kit too wide for its
 * window still clashes. The sheet's note says what the check reports; this
 * holds the note to the model.
 *
 * An eave bracket row placed free (no host) against the facade's outside
 * face was read as outside the building: a free part whose body bears on a
 * wall's outside face is held up by that wall.
 */
import { buildViewScene, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";
import { WINDOW_TRIM_ELEVATION, WINDOW_TRIM_IDS, WINDOW_TRIM_PLAN, WINDOW_TRIM_SHEET } from "../src/seed/showcase-window-trim";

const trimIds = new Set<string>(Object.values(WINDOW_TRIM_IDS));
const RULES = ["outside-building", "floating-equipment", "buried-equipment", "clash-hard", "clash-soft"];

describe("Showcase A-1101: window trim on wall faces", () => {
  let m: ModelState;
  let found: Finding[];
  beforeAll(() => {
    installFirstPartyAddOns();
    m = createShowcaseDemoModel();
    const engine = new LintEngine();
    engine.build(m);
    found = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, onlyRules: RULES });
  });
  const on = (id: string) => found.filter((f) => f.elementIds.includes(id));

  it("the surrounds and the kit inside W-1's opening have no placement or clash finding", () => {
    for (const id of [WINDOW_TRIM_IDS.surround1, WINDOW_TRIM_IDS.surround2, WINDOW_TRIM_IDS.kit1]) expect(on(id)).toEqual([]);
  });

  it("the eave bracket row, placed free with its brackets on the outside face, is held up by the wall: no placement or clash finding", () => {
    const row = m.elements[WINDOW_TRIM_IDS.bracketRow];
    expect(row).toMatchObject({ kind: "part" });
    expect((row as { host?: unknown }).host).toBeUndefined();
    expect(on(WINDOW_TRIM_IDS.bracketRow)).toEqual([]);
  });

  it("the kit 100 mm too wide for W-2 runs into its jambs: one hard clash with the wall that names the window", () => {
    expect(on(WINDOW_TRIM_IDS.kitTooWide).map((f) => [f.rule, f.severity, [...f.elementIds].sort()])).toEqual([
      ["clash-hard", "error", [WINDOW_TRIM_IDS.wall, WINDOW_TRIM_IDS.kitTooWide].sort()],
    ]);
    expect(on(WINDOW_TRIM_IDS.kitTooWide)[0]?.message).toMatch(/^IK-2 passes .* into wall .*: window W-2 is too small for it/);
  });

  it("the sheet's note says what the check reports", () => {
    const note = JSON.stringify(m.elements["note-a1101-window-trim"]);
    expect(note).toContain("SR-1 and SR-2 stand past the slab's edge but are held up by the wall they are mounted on: not outside the building.");
    expect(note).toContain("IK-1 is mounted on the wall and sits inside W-1's rough opening");
    expect(note).toContain("EB-1, an eave bracket row, is placed free (not hosted) with its brackets bolted to the outside face. It bears on the wall: not outside the building, and touching the face is no clash.");
    expect(note).toContain("IK-2 is 100 mm wider than W-2's opening and runs into its jambs: a hard clash, and the message says the window is too small for it.");
  });

  it("puts the elevation and plan on sheet A-1101 with both kits tagged, and adds no model problems", () => {
    expect(m.elements[WINDOW_TRIM_SHEET]).toMatchObject({ kind: "sheet", number: "A-1101" });
    const viewports = Object.values(m.elements).filter((e) => e.kind === "viewport" && (e as { sheetId?: string }).sheetId === WINDOW_TRIM_SHEET);
    expect(viewports.map((v) => (v as { viewId?: string }).viewId).sort()).toEqual([WINDOW_TRIM_ELEVATION, WINDOW_TRIM_PLAN].sort());
    const { scene } = buildViewScene(m, WINDOW_TRIM_PLAN);
    const texts = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    for (const mark of ["IK-1", "IK-2"]) expect(texts.some((t) => t.includes(mark))).toBe(true);
    expect(buildViewScene(m, WINDOW_TRIM_ELEVATION).scene.primitives.length).toBeGreaterThan(20);
    expect(validateModel(m).filter((i) => i.elementIds?.some((id) => trimIds.has(id)))).toEqual([]);
  });

  it("keeps clear of the rest of the Showcase", () => {
    const near = (p: { x: number; y: number }) => p.x > 550_000 && p.x < 572_000 && p.y > 550_000 && p.y < 568_000;
    const others = Object.values(m.elements).filter((el) => {
      if (trimIds.has(el.id)) return false;
      const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number } };
      return [r.position, r.start, ...(r.outline ?? [])].some((p) => p && typeof p.x === "number" && near(p));
    });
    expect(others.map((el) => el.id)).toEqual([]);
  });
});
