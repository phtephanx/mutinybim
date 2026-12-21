/**
 * @jest-environment node
 *
 * verifyLanded: what a save landed against what its preview said. Measured
 * from two models, sorted, and bounded (ids past the cap are counted, not
 * listed).
 */
import { DEFAULT_SETTINGS, PIPE_RUN_CHECK_POINT, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { PackSet, bindModelPacks, contribute, definePack, unbindModelPacks } from "@permitzip/bim-kernel/packs";
import { LANDED_FINDINGS_MAX_RECORDS, LANDED_MAX_IDS, landedDiff, verifyLanded } from "../src";

function apply(model: ModelState, commands: readonly Command[]): { model: ModelState; changedIds: string[] } {
  const changed: string[] = [];
  let m = model;
  for (const c of commands) {
    const made = executeCommand(m, c);
    if (!made.ok) throw new Error(made.error.message);
    changed.push(...made.changedIds, ...made.removedIds);
    m = made.model;
  }
  return { model: m, changedIds: changed };
}

const empty: ModelState = { modelId: "m", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };

function levels(count: number, from = 0): Command[] {
  return Array.from({ length: count }, (_, i) => ({ type: "create_level", levelId: `lvl-${String(from + i).padStart(2, "0")}`, name: `L${from + i}`, elevationMm: (from + i) * 3000 }) as Command);
}

describe("verifyLanded", () => {
  const base = apply(empty, levels(1)).model;

  it("lists created, changed and deleted records, sorted", () => {
    const after = apply(base, [...levels(2, 5), { type: "delete_elements", ids: ["lvl-00"] } as Command]).model;
    expect(landedDiff(base, after)).toEqual({ created: ["lvl-05", "lvl-06"], changed: [], deleted: ["lvl-00"] });
  });

  it("caps listed ids and counts the rest", () => {
    const preview = apply(base, levels(1, 1));
    const after = apply(base, levels(LANDED_MAX_IDS + 3, 1)).model;
    const v = verifyLanded({ before: base, after, preview: { base, after: preview.model, changedIds: preview.changedIds } });
    expect(v.verdict).toBe("mismatch");
    expect(v.landed_not_previewed?.count).toBe(LANDED_MAX_IDS + 2);
    expect(v.landed_not_previewed?.ids).toHaveLength(LANDED_MAX_IDS);
    expect(v.reasons?.[0]).toContain("and 2 more");
    expect(verifyLanded({ before: base, after, preview: { base, after: preview.model, changedIds: preview.changedIds } })).toEqual(v);
  });

  it("on a model past the record cap it skips the findings and says so, but still compares what landed", () => {
    const level = base.elements["lvl-00"];
    if (!level) throw new Error("no lvl-00");
    const many: Record<string, unknown> = { ...base.elements };
    for (let i = 0; i < LANDED_FINDINGS_MAX_RECORDS; i++) many[`copy-${i}`] = { ...level, id: `copy-${i}` };
    const big = { ...base, elements: many } as ModelState;
    const preview = apply(big, levels(1, 1));
    const v = verifyLanded({ before: big, after: preview.model, preview: { base: big, after: preview.model, changedIds: preview.changedIds } });
    expect(v.verdict).toBe("verified");
    expect(v.landed).toEqual({ created: 1, changed: 0, deleted: 0 });
    expect(v.findings.note).toContain("Findings were not checked");
    expect(v.summary).toContain("findings not checked");
  });

  it("tolerates a different lock author but requires the lock and its contents", () => {
    const id = "lvl-00";
    const record = { ...base.elements[id], name: "Renamed" };
    const lock = { state: "existing", reason: "Pinned", by: "preview" };
    const model = (locked?: unknown) => ({ ...base, elements: { [id]: { ...record, locked } } } as ModelState);
    const preview = { base, after: model(lock), changedIds: [id], alternate: () => model({ ...lock, by: "alternate" }) };
    const verify = (after: ModelState) => verifyLanded({ before: base, after, preview });
    expect(verify(model({ ...lock, by: "owner" })).verdict).toBe("verified");
    for (const saved of [undefined, null, { ...lock, by: undefined }, { ...lock, reason: "Other" }]) {
      expect(verify(model(saved))).toMatchObject({ verdict: "mismatch", different_values: { ids: [id] } });
    }
  });

  it("accepts an agent author but refuses an incomplete delegation or changed question", () => {
    const ask = (id: string, kind: "human" | "agent", text = "Is the level correct?") => {
      const made = withUpgradePolicy(() => true, () => executeCommand(base, {
        type: "add_question", questions: [{ questionId: "qa-1", text, askOf: "Architect", anchor: { elementIds: ["lvl-00"] } }],
      } as Command, { actorId: id, actor: { id, kind, name: id } }));
      if (!made.ok) throw new Error(made.error.message);
      return made.model;
    };
    const preview = { base, after: ask("preview", "human"), changedIds: ["qa-1"], alternate: () => ask("other", "human") };
    const verify = (after: ModelState) => verifyLanded({ before: base, after, preview });
    const saved = ask("agent:tester:run-1", "agent");
    expect(verify(saved).verdict).toBe("verified");
    expect(verify(ask("agent:tester:run-1", "agent", "Different question")).verdict).toBe("mismatch");
    const incomplete = JSON.parse(JSON.stringify(saved));
    delete incomplete.elements["qa-1"].askedByAuthor.onBehalfOf;
    expect(verify(incomplete).verdict).toBe("mismatch");
  });

  it("checks settings even when every expected record landed", () => {
    const preview = apply(base, levels(1, 1));
    const after = { ...preview.model, settings: { ...preview.model.settings, minStraightMm: 9999 } };
    expect(verifyLanded({ before: base, after, preview: { base, after: preview.model, changedIds: preview.changedIds } }))
      .toMatchObject({ verdict: "mismatch", reasons: ["Model settings differ from preview"] });
  });

  it("an apply that lands exactly the preview is verified", () => {
    const preview = apply(base, levels(2, 1));
    const v = verifyLanded({ before: base, after: preview.model, preview: { base, after: preview.model, changedIds: preview.changedIds } });
    expect(v).toMatchObject({ verdict: "verified", landed: { created: 2, changed: 0, deleted: 0 }, previewed: { created: 2, changed: 0, deleted: 0 }, preservation: { ok: true, changed_outside: 0 } });
  });

  it("runs the model checks under the model's own add-ons, before and after", () => {
    const flagged = definePack(
      { id: "landedflag", name: "Flag every pipe segment", version: "1.0.0", kernel: "^1.5.0" },
      [contribute(PIPE_RUN_CHECK_POINT, [{ id: "landedflag.every_segment", segment: (_els, seg) => [{ code: "invalid_value", message: `Flagged ${seg.id}`, elementIds: [seg.id] }] }])],
    );
    const before: ModelState = { ...base, modelId: "landed-addon" };
    const pipe = { type: "route_run", idPrefix: "p", levelId: "lvl-00", domain: "pipe", elevationMm: 3000,
      size: { shape: "pipe", nominalMm: 50.8, material: "copper" }, system: { id: "sys-cw", kind: "domestic_cold_water", name: "Cold Water" },
      points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] } as Command;
    const preview = withUpgradePolicy(() => true, () => apply(before, [pipe]));
    bindModelPacks("landed-addon", PackSet.create([flagged]));
    try {
      const v = verifyLanded({ before, after: preview.model, preview: { base: before, after: preview.model, changedIds: preview.changedIds } });
      expect(v.findings.introduced.map((f) => f.message)).toContain("Flagged p-s1");
      expect(v.verdict).toBe("verified with new findings");
    } finally {
      unbindModelPacks("landed-addon");
    }
  });

  it("says the findings are incomplete when the linked models could not be read", () => {
    const preview = apply(base, levels(1, 1));
    const v = verifyLanded({ before: base, after: preview.model, preview: { base, after: preview.model, changedIds: preview.changedIds }, linkedNote: "Clashes with linked models were not checked." });
    expect(v.findings.note).toBe("Clashes with linked models were not checked.");
    expect(v.summary).toContain("findings incomplete");
  });
});
