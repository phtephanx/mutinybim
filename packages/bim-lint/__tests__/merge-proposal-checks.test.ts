/**
 * @jest-environment node
 *
 * Automated checks on a merge proposal: clashes around what the branch
 * changed, validation issues naming it, and Print Proof on the sheets it
 * changed. They inform the review and never block it.
 */
import { MODEL_SETTINGS_MERGE_ID, OPENING_SILL_KEY, withUpgradePolicy } from "@permitzip/bim-kernel";
import { ProposalCheckReuse, changedSheets, mergeProposalChecks, mergeProposalChecksAsync } from "../src";
import { FT, id, Model, RETURN, SUPPLY } from "./fixtures";

const LONG_CLIENT = "Metropolitan Regional Transit Authority, Capital Programs and Facilities Design Division";

function seg(m: Model, ids: readonly string[]): string {
  return ids.find((id) => m.head.elements[id]?.kind === "run_segment") as string;
}

describe("mergeProposalChecks", () => {
  it("names the source-only snapshot when the target introduces a clash", async () => {
    const m = new Model();
    const baseRevision = m.head.revision;
    const changed = m.duct("return", RETURN, [[30, 0], [30, 30]], 9);
    const source = m.head;
    // A supply run added independently on the target only meets this branch after integration.
    m.duct("supply", SUPPLY, [[10, 10], [50, 10]], 9);
    const mainHead = baseRevision + 1;
    const checks = await mergeProposalChecksAsync(source, changed, { comparison: { baseRevision, mainHead } });
    expect(checks).toMatchObject({ revision: source.revision, complete: true, total: 0, blocking: false,
      scope: { model: "source", baseRevision, targetRevision: mainHead } });
    expect(checks.words).toContain("Source branch r" + source.revision + " only");
    expect(checks.words).toContain("Rebase");
    expect(mergeProposalChecks(m.head, changed).checks.clash.error).toBe(1);
  });

  it("never infers integration from equal revision numbers or a reparented branch", () => {
    const m = new Model();
    for (const mainHead of [5, 3]) {
      const checks = mergeProposalChecks(m.head, [], { comparison: { baseRevision: 5, mainHead } });
      expect(checks.words).toContain("Source branch");
      expect(checks.words).toContain("target r" + mainHead);
      expect(checks.words).not.toMatch(/ahead|behind|merged result checked/);
    }
  });

  it("reports the clash a changed duct makes and leaves out an old clash it didn't touch", () => {
    const m = new Model();
    // An old clash far away, on Main already.
    m.duct("old-sa", SUPPLY, [[300, 10], [340, 10]], 9);
    m.duct("old-ra", RETURN, [[320, 0], [320, 30]], 9);
    m.duct("sa1", SUPPLY, [[10, 10], [50, 10]], 9);
    // The branch's change: a return duct across the supply duct.
    const changed = m.duct("ra1", RETURN, [[30, 0], [30, 30]], 9);
    const ra = seg(m, changed);

    const checks = mergeProposalChecks(m.head, changed);
    expect(checks.blocking).toBe(false);
    expect(checks.checks.clash.ran).toBe(true);
    const clashes = checks.top.filter((f) => f.check === "clash" && f.rule === "clash-hard");
    expect(clashes).toHaveLength(1);
    expect(clashes[0]?.elementIds).toContain(ra);
    expect(checks.top.every((f) => !f.elementIds.some((id) => id.startsWith("old-")))).toBe(true);
    expect(checks.counts.error + checks.counts.warning + checks.counts.info).toBe(checks.total);
    expect(checks.words).toMatch(/clash/);
  });

  it("keeps a late hard clash when thousands of drawing items sort first", async () => {
    const m = new Model();
    m.duct("supply", SUPPLY, [[10, 10], [50, 10]], 9);
    const duct = seg(m, m.duct("z-return", RETURN, [[30, 0], [30, 30]], 9));
    const sheets = Array.from({ length: 44 }, (_, i) => {
      const sheetId = id("sheet-" + i);
      m.ok({ type: "create_sheet", sheetId, number: "A-" + (101 + i), name: "PLAN" });
      return sheetId;
    });
    m.ok({ type: "add_drawing_item", itemId: "line", ownerId: "sheet-0", shape: "line", points: [{ x: 5, y: 5 }, { x: 20, y: 5 }] });
    const line = m.head.elements.line;
    if (line?.kind !== "drawing_item") throw new Error("Missing line fixture");
    const items = Array.from({ length: 6555 }, (_, i) => ({ ...line, id: id("drawing-" + i), ownerId: id("sheet-" + (i % sheets.length)) }));
    m.put(...items);
    const changed = [duct, ...sheets, ...items.map(item => item.id), ...Array.from({ length: 400 }, (_, i) => "removed-" + i)];
    const checks = await mergeProposalChecksAsync(m.head, changed);
    expect(checks).toMatchObject({ checked: 6600, removed: 400, complete: true, checks: { clash: { error: 1 } } });
    expect(checks.sheets).toHaveLength(44);
    expect(checks.top).toContainEqual(expect.objectContaining({ rule: "clash-hard", elementIds: expect.arrayContaining([duct]) }));
    expect(checks.words).toContain("400 removed elements were not checked");
    expect(checks.checks.clash).toEqual(mergeProposalChecks(m.head, [duct]).checks.clash);
  });

  it("keeps sheet proof and project settings when the clash budget fits only the duct", () => {
    const m = new Model();
    m.duct("supply", SUPPLY, [[10, 10], [50, 10]], 9);
    const duct = seg(m, m.duct("z-return", RETURN, [[30, 0], [30, 30]], 9));
    const sheet = m.ok({ type: "create_sheet", sheetId: "a-sheet", number: "A-101", name: "PLAN", fields: { client: LONG_CLIENT } });
    m.ok({ type: "save_catalog_entry", entry: { type: "lint_settings", name: "Project", rules: { "clash-hard": { severity: "warning" } } } });
    const checks = mergeProposalChecks(m.head, [...sheet, duct], { maxClashIds: 1 });
    expect(checks).toMatchObject({ complete: true, checks: { clash: { warning: 1, error: 0 }, sheet: { error: 1 } } });
  });

  it("reports the clash limit even when there are findings", () => {
    const m = new Model();
    m.duct("supply", SUPPLY, [[10, 10], [50, 10]], 9);
    const duct = seg(m, m.duct("a-return", RETURN, [[30, 0], [30, 30]], 9));
    const checks = mergeProposalChecks(m.head, [duct, "lvl-roof"], { maxClashIds: 1 });
    expect(checks).toMatchObject({ checked: 2, complete: false, checks: { clash: { error: 1 } } });
    expect(checks.words).toMatch(/checks incomplete/i);
    expect(checks.words).toContain("1 of 2");
    expect(checks.words).not.toContain("Checked 2 changed elements");
    const skipped = mergeProposalChecks(m.head, ["lvl-1", "lvl-roof"], { maxClashIds: 1 });
    expect(skipped).toMatchObject({ total: 0, complete: false });
    expect(skipped.words).not.toMatch(/no findings|Checked 2 changed elements/i);
  });

  it("checks placed equipment when only its shared type changes", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 20 * FT, y: 20 * FT });
    m.placeRtu("rtu-2", { x: 25 * FT, y: 20 * FT });
    const changed = m.ok({
      type: "set_part_clearances", id: "rtu-1", scope: "type",
      zones: [{ id: "service", name: "Service access", purpose: "service_access", face: "front", depth: 4 * FT }],
    });
    expect(changed.map((id) => m.head.elements[id]?.kind)).toEqual(["part_type"]);
    const checks = mergeProposalChecks(m.head, changed);
    expect(checks.checked).toBe(1);
    expect(checks.top.some((f) => f.rule === "clearance-intrusion")).toBe(true);
    expect(mergeProposalChecks(m.head, changed, { maxClashIds: 1 }).complete).toBe(false);
  });

  it("proofs a sheet the branch created and reports a title block value that can't fit", () => {
    const m = new Model();
    const ok = m.ok({ type: "create_sheet", sheetId: "sheet-fit", number: "A-101", name: "PLAN" });
    const bad = m.ok({ type: "create_sheet", sheetId: "sheet-long", number: "A-102", name: "PLAN", fields: { client: LONG_CLIENT } });
    expect(changedSheets(m.head, [...ok, ...bad])).toEqual(["sheet-fit", "sheet-long"]);

    const checks = mergeProposalChecks(m.head, bad);
    expect(checks.sheets).toEqual(["A-102"]);
    const overflow = checks.top.find((f) => f.check === "sheet" && f.rule === "title_block_overflow");
    expect(overflow).toMatchObject({ severity: "error", sheet: "A-102" });
    expect(checks.checks.sheet.error).toBeGreaterThan(0);
  });

  it("checks the surviving host when the only change removes a wall opening", async () => {
    const m = new Model();
    withUpgradePolicy(() => true, () => {
      m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "lvl-1",
        size: { thicknessMm: 150, heightMm: 3200 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
      m.ok({ type: "create_hosted", elementId: "cut", kind: "opening", openingType: "opening",
        hostId: "wall", s: 10 * FT, side: 1, size: { widthMm: 700, heightMm: 500 }, values: { [OPENING_SILL_KEY]: 8 * FT - 250 } });
    });
    const run = seg(m, m.duct("through", SUPPLY, [[10, -6], [10, 6]], 8));
    const before = m.head;
    expect(mergeProposalChecks(before, ["wall"]).checks.clash.error).toBe(0);
    const ids = m.ok({ type: "delete_elements", ids: ["cut"], policy: "disconnect" });
    expect(ids).toEqual(["cut"]);
    expect(m.head.elements.cut).toBeUndefined();
    const reuse = new ProposalCheckReuse();
    expect(mergeProposalChecks(m.head, ids, { reuse }).total).toBe(0);
    const options = { removedOpeningHostIds: ["wall", "wall", "gone"], reuse };
    const checks = await mergeProposalChecksAsync(m.head, ids, options);
    expect(checks).toMatchObject({ checked: 0, removed: 1, checks: { clash: { error: 1 } }, blocking: false });
    expect(checks.top).toContainEqual(expect.objectContaining({ rule: "clash-hard", elementIds: expect.arrayContaining(["wall", run]) }));
    expect(checks.words).toContain("1 error");
    expect(checks.words).toContain("1 removed element");
    expect(mergeProposalChecks(m.head, [...ids, "wall", run], options).checks.clash.error).toBe(1);
    expect(mergeProposalChecks(before, ids).checks.clash.error).toBe(0);
  });

  it("proofs the owning sheet once when only a viewport moves off the page", async () => {
    const m = new Model();
    for (const sheetId of ["first", "other"]) {
      m.ok({ type: "create_sheet", sheetId, number: sheetId === "first" ? "M-101" : "M-102", name: "Plan" });
    }
    m.ok({ type: "create_view", viewId: "plan", name: "Floor", viewType: "floor_plan", props: { level: "Level 1", scale: 48 },
      crop: { min: { x: 0, y: 0 }, max: { x: 4800, y: 4800 } } });
    m.ok({ type: "place_viewport", sheetId: "first", viewportId: "vp", viewId: "plan", center: { x: 210, y: 210 } });
    expect(mergeProposalChecks(m.head, ["first"]).checks.sheet.warning).toBe(0);
    const ids = m.ok({ type: "move_viewport", viewportId: "vp", center: { x: 1, y: 1 } });
    expect(ids).toEqual(["vp"]);
    const checks = await mergeProposalChecksAsync(m.head, ids);
    expect(checks.sheets).toEqual(["M-101"]);
    expect(checks.top).toContainEqual(expect.objectContaining({ rule: "viewport_overhang", sheet: "M-101" }));
    expect(changedSheets(m.head, ["vp", "first", "plan"])).toEqual(["first"]);
    expect(mergeProposalChecks(m.head, ids, { maxSheets: 0 }).complete).toBe(false);
    m.ok({ type: "move_viewport", viewportId: "vp", center: { x: 210, y: 210 } });
    expect(mergeProposalChecks(m.head, ids).checks.sheet.warning).toBe(0);
    for (const touched of [
      m.ok({ type: "resize_viewport", viewportId: "vp", size: { x: 80, y: 90 } }),
      m.ok({ type: "set_viewport_scale", viewportId: "vp", scale: 96 }),
    ]) expect(changedSheets(m.head, touched)).toEqual(["first"]);
    const removed = m.ok({ type: "remove_viewport", viewportId: "vp" });
    expect(mergeProposalChecks(m.head, removed).sheets).toEqual(["M-101"]);
  });

  it("distinguishes unchecked removals from an empty change", () => {
    const m = new Model();
    const checks = mergeProposalChecks(m.head, ["gone-1", "gone-2", "gone-1", MODEL_SETTINGS_MERGE_ID]);
    expect(checks).toMatchObject({ checked: 0, removed: 2, total: 0, sheets: [], complete: true, blocking: false });
    expect(checks.words).toBe("2 removed elements were not checked. Inspect the comparison before approving.");
    expect(mergeProposalChecks(m.head, [MODEL_SETTINGS_MERGE_ID])).toEqual(mergeProposalChecks(m.head, []));
    expect(mergeProposalChecks(m.head, []).words).toBe("Checked 0 changed elements: no findings.");
  });

  it("keeps the findings for live changes and directs the reviewer to inspect a removal", () => {
    const m = new Model();
    const changed = m.ok({ type: "create_sheet", sheetId: "sheet-long", number: "A-102", name: "PLAN", fields: { client: LONG_CLIENT } });
    const live = mergeProposalChecks(m.head, changed);
    const mixed = mergeProposalChecks(m.head, [...changed, "gone"]);
    expect(live.total).toBeGreaterThan(0);
    expect(mixed).toEqual({
      ...live, removed: 1,
      words: `${live.words} 1 removed element was not checked. Inspect the comparison before approving.`,
    });
  });

  it("caps the top list", () => {
    const busy = new Model();
    const changed: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      changed.push(...busy.duct(`sa${i}`, SUPPLY, [[10, 10 + i * 40], [50, 10 + i * 40]], 9));
      changed.push(...busy.duct(`ra${i}`, RETURN, [[30, i * 40], [30, 30 + i * 40]], 9));
    }
    const capped = mergeProposalChecks(busy.head, changed, { top: 2 });
    expect(capped.total).toBeGreaterThan(2);
    expect(capped.top).toHaveLength(2);
  });

  it("proofs every changed sheet once and keeps late failures even with a short top list", async () => {
    const m = new Model();
    const ids = Array.from({ length: 25 }, (_, i) => {
      const sheetId = "review-" + String(i).padStart(2, "0");
      m.ok({
        type: "create_sheet", sheetId, number: (i % 2 ? "A-" : "M-") + (101 + i), name: "PLAN",
        ...(i === 24 ? { fields: { client: LONG_CLIENT } } : {}),
      });
      return sheetId;
    });
    const checks = mergeProposalChecks(m.head, [...ids].reverse().concat(ids), { top: 1 });
    expect(checks.sheets).toEqual(ids.map((_, i) => (i % 2 ? "A-" : "M-") + (101 + i)));
    expect(checks).toMatchObject({ complete: true, total: 1, counts: { error: 1 } });
    expect(checks.top).toEqual([expect.objectContaining({ sheet: "M-125", rule: "title_block_overflow" })]);
    await expect(mergeProposalChecksAsync(m.head, ids, { top: 1 })).resolves.toEqual(checks);
    const controller = new AbortController();
    const pending = mergeProposalChecksAsync(m.head, ids, {}, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const partial = mergeProposalChecks(m.head, ids, { maxSheets: 9 });
    expect(partial).toMatchObject({ complete: false, total: 0 });
    expect(partial.words).toContain("Proofed 9 of 25");
    expect(mergeProposalChecks(m.head, ids, { maxSheets: 0 })).toMatchObject({ complete: false, sheets: [] });
  });

  it("does not clear a proposal when a sheet was skipped", () => {
    const m = new Model();
    const first = m.ok({ type: "create_sheet", sheetId: "a", number: "A-101", name: "PLAN" });
    const second = m.ok({ type: "create_sheet", sheetId: "b", number: "A-102", name: "PLAN", fields: { client: LONG_CLIENT } });
    const checks = mergeProposalChecks(m.head, [...first, ...second], { maxSheets: 1 });
    expect(checks).toMatchObject({ total: 0, complete: false, blocking: false });
    expect(checks.words).toContain("Proofed 1 of 2");
    expect(checks.words).not.toMatch(/no findings/i);
    expect(mergeProposalChecks(m.head, [...first, ...second])).toMatchObject({ complete: true, counts: { error: 1 } });
  });

  it("reports a check that couldn't run and still runs the others", () => {
    const m = new Model();
    const changed = m.ok({ type: "create_sheet", sheetId: "sheet-a", number: "A-101", name: "PLAN" });
    m.ok({ type: "create_sheet", sheetId: "sheet-b", number: "A-102", name: "PLAN" });
    // A malformed record on another sheet stops Print Proof from finding the changed sheets.
    const broken = { ...m.head, elements: { ...m.head.elements, "sheet-b": { ...m.head.elements["sheet-b"], viewIds: null } } } as unknown as typeof m.head;
    const checks = mergeProposalChecks(broken, changed);
    expect(checks.checks.clash.ran).toBe(true);
    expect(checks.checks.sheet.ran).toBe(false);
    expect(checks).toMatchObject({ complete: false });
    expect(checks.words).not.toMatch(/no findings/i);
    expect(checks.checks.sheet.note).toMatch(/^Couldn't run/);
    expect(checks.words).toMatch(/sheet checks? couldn.t run/);
  });
});
