import {
  DEFAULT_SETTINGS,
  ForkHistoryError,
  MODEL_SETTINGS_DISCIPLINE,
  MODEL_SETTINGS_MERGE_ID,
  PARTS_WALL_FACE_HOST_FEATURE,
  approvalEvaluator,
  asElementId,
  asRevision,
  buildHistoryGraph,
  changedSettingsKeys,
  collapseHistoryRows,
  executeCommand,
  forkState,
  groupLandingParts,
  landMergePart,
  planCommit,
  planLanding,
  rebaseCommands,
  resolveThreeWayMerge,
  settingsAt,
  settingsDeltaDigest,
  summarizeChangeset,
  threeWayMerge,
  threeWayMergeSettings,
  withUpgradePolicy,
  type BimElement,
  type BranchRef,
  type Changeset,
  type Command,
  type ElementId,
  type MergePart,
  type ModelSettings,
  type ModelState,
  type PartTypeDefinition,
} from "../src/index";

function emptyModel(id: string): ModelState {
  return {
    id,
    revision: asRevision(1),
    settings: DEFAULT_SETTINGS,
    elements: {},
    connections: [],
  } as unknown as ModelState;
}

function makePart(id: string, values: Record<string, unknown>, mark = id): BimElement {
  return {
    id: asElementId(id),
    kind: "part",
    typeId: "t-equip",
    discipline: "discipline_a",
    mark,
    values,
    version: 1,
  } as unknown as BimElement;
}

describe("field-level threeWayMerge, resolveThreeWayMerge & rebaseCommands", () => {
  test("auto-merges disjoint field edits on the same element without false conflict", () => {
    const id = asElementId("equip-1");
    const base = makePart("equip-1", { serves: "Zone A", chw_loop: "Loop 1", cfm: 300 });
    const main = makePart("equip-1", { serves: "Zone A (2N Primary)", chw_loop: "Loop 1", cfm: 300 });
    const branch = makePart("equip-1", { serves: "Zone A", chw_loop: "Loop 1 (Verified)", cfm: 300 });
    const at = (el: BimElement) => (k: ElementId) => (k === id ? el : null);

    const out = threeWayMerge(at(base), at(main), at(branch), [id], [id]);
    expect(out.conflicts).toHaveLength(0);
    expect(out.autoMerged).toEqual([id]);
    expect(out.writes).toHaveLength(1);
    const mergedVals = (out.writes[0]?.record as unknown as { values: Record<string, unknown> }).values;
    expect(mergedVals.serves).toBe("Zone A (2N Primary)");
    expect(mergedVals.chw_loop).toBe("Loop 1 (Verified)");
    expect(mergedVals.cfm).toBe(300);
  });

  test("an omitted custom value cannot remove a record or clear a field", () => {
    const id = asElementId("equip-1");
    const at = (cfm: number) => (key: ElementId) => key === id ? makePart("equip-1", { cfm }) : null;
    const args = [at(300), at(400), at(425), [id], [id]] as const;
    const custom = { elementId: id, choose: "custom" } as const;
    for (const choice of [custom, { ...custom, field: "values.cfm" }]) {
      const result = resolveThreeWayMerge(...args, [choice]);
      expect(result.writes).toHaveLength(0);
      expect(result.conflicts).toHaveLength(1);
    }
    expect(resolveThreeWayMerge(...args, [{ ...custom, value: null }]).writes).toEqual([{ elementId: id, record: null }]);
    expect(resolveThreeWayMerge(...args, [{ ...custom, field: "values.cfm", value: 0 }]).writes[0]?.record).toMatchObject({ values: { cfm: 0 } });
  });

  test("reports structured per-field conflicts and lets an agent resolve them deterministically", () => {
    const id = asElementId("equip-1");
    const base = makePart("equip-1", { serves: "Zone A", cfm: 300 });
    const main = makePart("equip-1", { serves: "Zone A (Main)", cfm: 400 });
    const branch = makePart("equip-1", { serves: "Zone A (Branch)", cfm: 425 });
    const at = (el: BimElement) => (k: ElementId) => (k === id ? el : null);

    const initial = threeWayMerge(at(base), at(main), at(branch), [id], [id]);
    expect(initial.conflicts).toHaveLength(1);
    expect(initial.conflicts[0]?.kind).toBe("both_modified");
    expect(initial.conflicts[0]?.fields).toEqual(
      expect.arrayContaining([
        { path: "values.serves", base: "Zone A", ours: "Zone A (Main)", theirs: "Zone A (Branch)" },
        { path: "values.cfm", base: 300, ours: 400, theirs: 425 },
      ]),
    );

    const resolved = resolveThreeWayMerge(at(base), at(main), at(branch), [id], [id], [
      { elementId: id, field: "values.serves", choose: "theirs" },
      { elementId: id, field: "values.cfm", choose: "custom", value: 450 },
    ]);
    expect(resolved.conflicts).toHaveLength(0);
    expect(resolved.writes).toHaveLength(1);
    const vals = (resolved.writes[0]?.record as unknown as { values: Record<string, unknown> }).values;
    expect(vals.serves).toBe("Zone A (Branch)");
    expect(vals.cfm).toBe(450);
  });

  test("rebaseCommands preserves originalDiff on governance conflict and rebases cleanly with overrideDeterminationIds", () => {
    let base: ModelState = emptyModel("rebase-test");
    const run = (m: ModelState, cmd: Command): ModelState => {
      const r = withUpgradePolicy(() => true, () => executeCommand(m, cmd));
      if (!r.ok) throw new Error(r.error.message);
      return r.model;
    };
    base = run(base, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    base = run(base, { type: "create_sheet", sheetId: "sheet-1", number: "G-001", title: "General Notes", size: "ARCH_D" } as unknown as Command);
    base = run(base, { type: "set_strict_provenance", enabled: true });
    base = run(base, {
      type: "create_text_note",
      itemId: "note-1",
      ownerId: "sheet-1",
      at: { x: 10, y: 10 },
      width: 100,
      paragraphs: [{ runs: [{ text: "Line 1 original." }] }],
    });

    const head = run(base, {
      type: "record_determination",
      determinationId: "det-head-lock",
      subject: { kind: "element", id: "note-1" },
      key: "review_lock",
      title: "Locked Review Note",
      value: "Approved",
      reasoning: "Reviewed",
      publicNote: "Locked by reviewer",
      decidedBy: "Reviewer",
      confidence: "high",
    });

    const proposalCmds: Command[] = [
      {
        type: "edit_text_note",
        itemId: "note-1",
        expectedContent: "0000000000000000",
        replace: [{ old: "original", new: "updated" }],
      } as Command,
    ];

    const blocked = withUpgradePolicy(() => true, () => rebaseCommands(base, head, proposalCmds));
    expect(blocked.status).toBe("conflict");
    expect(blocked.conflicts).toHaveLength(1);
    expect(blocked.allBlockingDeterminationIds).toContain("det-head-lock");
    expect(blocked.canAutoRebaseWithOverrides).toBe(true);

    const rebased = withUpgradePolicy(() => true, () =>
      rebaseCommands(base, head, proposalCmds, { overrideDeterminationIds: ["det-head-lock"] }),
    );
    expect(rebased.status).toBe("rebased");
    expect(rebased.conflicts).toHaveLength(0);
    expect(rebased.rebasedDiff?.changedIds).toContain("note-1");
  });

  test("buildHistoryGraph computes deterministic swimlanes, fork edges, ahead/behind counts and saved version tags", () => {
    const branches: BranchRef[] = [
      {
        branchId: "br-mep",
        modelId: "showcase~br-mep",
        baseModelId: "showcase",
        baseRevision: 1919,
        name: "MEP option: 2N CRAH study",
        createdBy: "firm:mep-eor",
        createdAt: "2026-12-06T12:00:00.000Z",
        state: "open",
      },
      {
        branchId: "br-gc",
        modelId: "showcase~br-gc",
        baseModelId: "showcase",
        baseRevision: 1919,
        name: "GC busway coordination",
        createdBy: "firm:gc",
        createdAt: "2026-12-06T12:05:00.000Z",
        state: "open",
      },
    ];
    const graph = buildHistoryGraph({
      mainModelId: "showcase",
      mainHead: 1920,
      mainCommits: [
        {
          revision: 1920,
          lineageId: "main",
          actorName: "Reviewer",
          actorKind: "human",
          committedAt: "2026-12-06T12:15:00.000Z",
          summary: "Approved CRAH-1B standby unit",
          commandType: "batch_edits",
          elementCount: 3,
          changedIds: ["dc-crah-1", "dc-crah-1b"],
          rebased: false,
        },
      ],
      branches,
      branchCommits: {
        "br-mep": [
          {
            revision: 1920,
            lineageId: "br-mep",
            actorName: "firm:mep-eor",
            actorKind: "human",
            committedAt: "2026-12-06T12:01:00.000Z",
            summary: "Updated dc-crah-1 (serves)",
            commandType: "set_parameters",
            elementCount: 1,
            changedIds: ["dc-crah-1"],
            rebased: false,
          },
          {
            revision: 1921,
            lineageId: "br-mep",
            actorName: "firm:mep-eor",
            actorKind: "human",
            committedAt: "2026-12-06T12:02:00.000Z",
            summary: "Placed CRAH-1S",
            commandType: "place_part",
            elementCount: 1,
            changedIds: ["dc-crah-2n-opt"],
            rebased: false,
          },
        ],
        "br-gc": [],
      },
      versions: [
        {
          versionId: "v-dd",
          modelId: "showcase",
          revision: 1919,
          name: "DD Coordination Freeze",
          savedBy: "Project Lead",
          savedAt: "2026-12-06T11:59:00.000Z",
        },
      ],
    });
    expect(graph.lanes.map((l) => l.lineageId)).toEqual(["main", "br-mep", "br-gc"]);
    const mepLane = graph.lanes.find((l) => l.lineageId === "br-mep");
    expect(mepLane?.aheadCount).toBe(2);
    expect(mepLane?.behindCount).toBe(1);
    const forkEdges = graph.edges.filter((e) => e.kind === "fork");
    expect(forkEdges).toHaveLength(2);
    const baseNode = graph.nodes.find((n) => n.id === "main@1919");
    expect(baseNode?.tags.map((t) => t.name)).toEqual(["DD Coordination Freeze"]);
    expect(baseNode?.isForkPoint).toBe(true);
  });

  test("auto-merges when only one side edits a graph-coupling field and the other edits orthogonal metadata", () => {
    const id = asElementId("part-panel-1");
    const base = {
      ...makePart("part-panel-1", { rating: 200 }, "P-1"),
      feeds: ["link-1"],
    } as unknown as BimElement;
    const main = {
      ...base,
      feeds: ["link-1", "link-2"],
      version: 2,
    } as unknown as BimElement;
    const branch = {
      ...base,
      constructionStageId: "stage-3",
      version: 2,
    } as unknown as BimElement;
    const at = (el: BimElement | null) => (k: ElementId) => (k === id ? el : null);

    const out = threeWayMerge(at(base), at(main), at(branch), [id], [id]);
    expect(out.conflicts).toHaveLength(0);
    expect(out.autoMerged).toEqual([id]);
    expect(out.writes).toHaveLength(1);
    const rec = out.writes[0]?.record as unknown as { feeds: string[]; constructionStageId?: string };
    expect(rec.feeds).toEqual(["link-1", "link-2"]);
    expect(rec.constructionStageId).toBe("stage-3");
  });

  test("still blocks auto-merge when BOTH sides modify graph-coupling fields differently", () => {
    const id = asElementId("part-panel-2");
    const base = {
      ...makePart("part-panel-2", { rating: 200 }, "P-2"),
      feeds: ["link-1"],
      servedBy: "source-a",
    } as unknown as BimElement;
    const main = { ...base, feeds: ["link-1", "link-2"], version: 2 } as unknown as BimElement;
    const branch = { ...base, servedBy: "source-b", version: 2 } as unknown as BimElement;
    const at = (el: BimElement | null) => (k: ElementId) => (k === id ? el : null);

    const out = threeWayMerge(at(base), at(main), at(branch), [id], [id]);
    expect(out.conflicts).toHaveLength(1);
    expect(out.conflicts[0]?.kind).toBe("both_modified");
    expect(out.conflicts[0]?.fields?.map((f) => f.path)).toEqual(expect.arrayContaining(["feeds", "servedBy"]));
  });

  test("treats edits reverted back to base state as semantic no-ops instead of deadlocking on deleted_on_main or both_modified", () => {
    const deletedId = asElementId("part-deleted-on-main");
    const modifiedId = asElementId("part-modified-on-main");
    const mainRevertedId = asElementId("part-reverted-on-main");
    const baseDeleted = makePart("part-deleted-on-main", { note: "orig" }, "D-1");
    const baseModified = { ...makePart("part-modified-on-main", { note: "orig" }, "M-1"), feeds: ["link-1"] } as unknown as BimElement;
    const baseMainRev = makePart("part-reverted-on-main", { note: "orig" }, "R-1");

    const baseMap: Record<string, BimElement | null> = {
      [deletedId]: baseDeleted,
      [modifiedId]: baseModified,
      [mainRevertedId]: baseMainRev,
    };
    const mainMap: Record<string, BimElement | null> = {
      [deletedId]: null,
      [modifiedId]: { ...baseModified, feeds: ["link-1", "link-2"], version: 5 } as unknown as BimElement,
      [mainRevertedId]: { ...baseMainRev, version: 5 },
    };
    const branchMap: Record<string, BimElement | null> = {
      // Both deletedId and modifiedId were edited then reverted back to base (different version counter only)
      [deletedId]: { ...baseDeleted, version: 4 },
      [modifiedId]: { ...baseModified, version: 4 },
      // mainRevertedId was actually changed on the branch while Main reverted to base
      [mainRevertedId]: makePart("part-reverted-on-main", { note: "branch-edit" }, "R-1"),
    };

    const out = threeWayMerge(
      (k) => baseMap[k] ?? null,
      (k) => mainMap[k] ?? null,
      (k) => branchMap[k] ?? null,
      [deletedId, modifiedId, mainRevertedId],
      [deletedId, modifiedId, mainRevertedId],
    );
    expect(out.conflicts).toHaveLength(0);
    expect(out.alreadyOnMain).toEqual(expect.arrayContaining([deletedId, modifiedId]));
    expect(out.writes.map((w) => w.elementId)).toEqual([mainRevertedId]);
  });

  test("resolveThreeWayMerge resolves deleted_on_main with choose: ours (accept delete) or theirs (keep branch)", () => {
    const id = asElementId("part-gone");
    const base = makePart("part-gone", { note: "orig" }, "G-1");
    const branch = { ...base, constructionStageId: "stage-2", version: 2 } as unknown as BimElement;
    const at = (el: BimElement | null) => (k: ElementId) => (k === id ? el : null);

    const acceptDelete = resolveThreeWayMerge(at(base), at(null), at(branch), [id], [id], [{ elementId: id, choose: "ours" }]);
    expect(acceptDelete.conflicts).toHaveLength(0);
    expect(acceptDelete.writes).toHaveLength(0);
    expect(acceptDelete.alreadyOnMain).toEqual([id]);

    const keepBranch = resolveThreeWayMerge(at(base), at(null), at(branch), [id], [id], [{ elementId: id, choose: "theirs" }]);
    expect(keepBranch.conflicts).toHaveLength(0);
    expect(keepBranch.writes).toHaveLength(1);
    expect((keepBranch.writes[0]?.record as unknown as { constructionStageId?: string })?.constructionStageId).toBe("stage-2");
  });

  test("summarizeChangeset & buildHistoryGraph emit true merge edges for both partial and full branch merges, and collapseHistoryRows groups repetitive micro-commits", () => {
    const mergeCs: Changeset = {
      revision: asRevision(205),
      baseRevision: asRevision(204),
      idempotencyKey: "merge-1",
      actor: { id: "u-lead", name: "Lead Reviewer", kind: "human" },
      command: {
        type: "merge_branch_part",
        branchModelId: "demo~br-sheets",
        discipline: "mechanical",
        label: "Merge Sheet Cleanup: Mechanical",
      },
      elements: [],
      removedIds: [asElementId("note-1")],
      addedConnections: [],
      removedConnections: [],
      readSet: {},
      authored: [],
      intents: [],
      rebased: false,
      committedAt: "2026-12-09T16:47:00.000Z",
    };
    const sum = summarizeChangeset(mergeCs, "main");
    expect(sum.mergedFromBranchId).toBe("br-sheets");
    expect(sum.mergedDiscipline).toBe("mechanical");
    expect(sum.summary).toContain("Merge Sheet Cleanup: Mechanical");

    const branches: BranchRef[] = [
      {
        branchId: "br-sheets",
        modelId: "demo~br-sheets",
        baseModelId: "demo",
        baseRevision: 200,
        name: "Sheet Cleanup",
        createdBy: "Engineer A",
        createdAt: "2026-12-09T16:40:00.000Z",
        state: "merged",
      },
    ];
    const mainCommits = [
      ...[201, 202, 203, 204].map((rev) => ({
        revision: rev,
        lineageId: "main",
        actorName: "Engineer A",
        actorKind: "human" as const,
        committedAt: `2026-12-09T16:4${rev - 200}:00.000Z`,
        summary: "Delete drawing item (1 record)",
        commandType: "delete_drawing_item",
        elementCount: 1,
        changedIds: [`item-${rev}`],
        rebased: false,
      })),
      sum,
    ];
    const graph = buildHistoryGraph({
      mainModelId: "demo",
      mainHead: 205,
      mainCommits,
      branches,
      branchCommits: {
        "br-sheets": [
          {
            revision: 201,
            lineageId: "br-sheets",
            actorName: "Engineer A",
            actorKind: "human",
            committedAt: "2026-12-09T16:45:00.000Z",
            summary: "Cleaned title notes",
            commandType: "edit_text_note",
            elementCount: 2,
            changedIds: ["n-1", "n-2"],
            rebased: false,
          },
        ],
      },
      versions: [],
    });

    const mergeEdges = graph.edges.filter((e) => e.kind === "merge");
    expect(mergeEdges).toHaveLength(1);
    expect(mergeEdges[0]).toMatchObject({
      fromNodeId: "br-sheets@201",
      toNodeId: "main@205",
      toLane: 0,
      lineageId: "br-sheets",
    });
    expect(graph.nodes.find((n) => n.id === "main@205")?.isMergeCommit).toBe(true);

    // 3 consecutive identical delete_drawing_item commits above the interleaved branch commit collapse into 1 expandable group, while merge/fork/tip nodes stay visible.
    const collapsed = collapseHistoryRows(graph.nodes, graph.edges);
    const groupRow = collapsed.rows.find((r) => r.kind === "group");
    expect(groupRow).toBeDefined();
    expect(groupRow?.kind === "group" && groupRow.count).toBe(3);
    expect(groupRow?.kind === "group" && groupRow.summary).toBe("Delete drawing item ×3");

    const expanded = collapseHistoryRows(graph.nodes, graph.edges, {
      expandedGroupIds: new Set(groupRow ? [groupRow.id] : []),
    });
    expect(expanded.rows.some((r) => r.kind === "group")).toBe(false);
    expect(expanded.rows.length).toBe(graph.nodes.length);
  });

  test("approvalEvaluator supports opt-in project lead override while keeping original discipline approvers in the audit trail", () => {
    const part = {
      discipline: "architecture",
      responsibilityIds: ["resp-1", "resp-2"],
      elementIds: [asElementId("wall-1")],
    };
    const baseInputs = {
      responsibilities: [
        { id: "resp-1", party: { kind: "person" as const, ref: "u-a", label: "Reviewer A" }, discipline: "architecture", acceptedAt: "2026-12-01T00:00:00Z" },
        { id: "resp-2", party: { kind: "person" as const, ref: "u-b", label: "Reviewer B" }, discipline: "architecture", acceptedAt: "2026-12-01T00:00:00Z" },
      ],
      approvals: [
        {
          responsibilityId: null,
          approverRef: "u-lead",
          approverLabel: "Lead EOR",
          decision: "approved" as const,
          seenBranchHead: 10,
          deltaDigest: "d-1",
          decidedAt: "2026-12-09T17:00:00Z",
        },
      ],
      leads: [{ ref: "u-lead", label: "Lead EOR" }],
      ruleFor: () => "each" as const,
      changedSince: () => new Set<ElementId>(),
      digestOf: () => "d-1",
    };

    // Strict default (leadOverride omitted/false): still waits for both named discipline approvers.
    const strict = approvalEvaluator([part], baseInputs);
    expect(strict.gate(part)).toHaveLength(1);

    // With leadOverride: true, the project lead approval unblocks the gate AND preserves original discipline rows in approversOf.
    const withOverride = approvalEvaluator([part], { ...baseInputs, leadOverride: true });
    expect(withOverride.gate(part)).toHaveLength(0);
    const approvers = withOverride.approversOf(part);
    expect(approvers.some((a) => a.label === "Reviewer A" && a.state === "waiting")).toBe(true);
    expect(approvers.some((a) => a.label === "Reviewer B" && a.state === "waiting")).toBe(true);
    expect(approvers.some((a) => a.label === "Lead EOR (project lead override)" && a.state === "approved")).toBe(true);
  });
});

describe("OS bedrock: #849 upgradePolicy on rebaseCommands, #848 Tarjan SCC landingGroups, #828 ModelSettings lifecycle", () => {
  const actor = { id: "u-1", name: "User 1", kind: "human" as const };
  const freshModel = (modelId: string): ModelState => ({
    modelId,
    revision: asRevision(0),
    settings: DEFAULT_SETTINGS,
    elements: {},
    connections: [],
  });

  function commitCmd(model: ModelState, cmd: Command, key: string): { readonly model: ModelState; readonly changeset: Changeset } {
    const res = withUpgradePolicy(
      () => true,
      () =>
        planCommit(model, [], {
          idempotencyKey: key,
          baseRevision: model.revision,
          actor,
          command: cmd,
        }),
    );
    if (!res.ok) throw new Error(`commit ${key} failed: ${res.error.message}`);
    return { model: res.model, changeset: res.changeset };
  }

  test("#828 forkState and settingsAt reconstruct historical ModelSettings across multiple edits and reject missing beforeSettings", () => {
    const log: Changeset[] = [];
    let m = freshModel("settings-history");
    const step = (cmd: Command, key: string) => {
      const next = commitCmd(m, cmd, key);
      m = next.model;
      log.push(next.changeset);
    };

    // Rev 1: create level
    step({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 }, "k-1");
    expect(m.settings.unitSystem ?? "imperial").toBe("imperial");
    // Rev 2: switch to metric
    step({ type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" }, "k-2");
    expect(m.settings.unitSystem).toBe("metric");
    // Rev 3: enable strict provenance
    step({ type: "set_strict_provenance", enabled: true }, "k-3");
    expect(m.settings.strictProvenance).toBe(true);
    // Rev 4: unrelated element edit
    step({ type: "create_group", groupId: "grp-1", name: "Zone 1" }, "k-4");

    expect(settingsAt(m, 4, log)).toEqual(m.settings);
    expect(settingsAt(m, 3, log)).toEqual(m.settings);
    expect(settingsAt(m, 2, log).unitSystem).toBe("metric");
    expect(settingsAt(m, 2, log).strictProvenance ?? false).toBe(false);
    expect(settingsAt(m, 1, log).unitSystem ?? "imperial").toBe("imperial");
    expect(settingsAt(m, 0, log).unitSystem ?? "imperial").toBe("imperial");

    const forkedAt1 = forkState(m, 1, log);
    expect(forkedAt1.revision).toBe(1);
    expect(forkedAt1.settings.unitSystem ?? "imperial").toBe("imperial");
    expect(forkedAt1.settings.strictProvenance ?? false).toBe(false);
    expect(forkedAt1.elements["grp-1"]).toBeUndefined();

    const forkedAt2 = forkState(m, 2, log);
    expect(forkedAt2.settings.unitSystem).toBe("metric");
    expect(forkedAt2.settings.strictProvenance ?? false).toBe(false);

    // Stripping beforeSettings from Rev 2 must throw ForkHistoryError in both forkState and settingsAt.
    const brokenLog = log.map((cs) => (cs.revision === 2 ? { ...cs, beforeSettings: undefined } : cs));
    expect(() => settingsAt(m, 1, brokenLog)).toThrow(ForkHistoryError);
    expect(() => forkState(m, 1, brokenLog)).toThrow(ForkHistoryError);
    // Gap in history also throws ForkHistoryError.
    expect(() => settingsAt(m, 1, log.filter((cs) => cs.revision !== 3))).toThrow(ForkHistoryError);
  });

  test("a merge cannot restore unattended work from a stale branch snapshot", () => {
    const base: ModelSettings = { ...DEFAULT_SETTINGS };
    const stale: ModelSettings = { ...base, branchApprovals: "none" };
    const revoked: ModelSettings = { ...base, branchApprovals: "each_step" };
    // Policy changes remain visible for history and conflict detection.
    expect(changedSettingsKeys(base, stale)).toEqual(["branchApprovals"]);
    expect(threeWayMergeSettings(base, revoked, stale).nextSettings).toBeNull();
    const merged = threeWayMergeSettings(base, revoked, { ...stale, unitSystem: "metric" });
    expect(merged.nextSettings).toMatchObject({ branchApprovals: "each_step", unitSystem: "metric" });
    expect(merged.changedKeys).toEqual(["unitSystem"]);
    expect(threeWayMergeSettings(stale, stale, revoked).nextSettings).toBeNull();
  });

  test("#828 threeWayMergeSettings handles disjoint auto-merge, revert-to-base, conflicts, resolutions, and stable digest", () => {
    const base: ModelSettings = { ...DEFAULT_SETTINGS };

    // 1. Branch-only change
    const branchMetric: ModelSettings = { ...base, unitSystem: "metric" };
    const rBranchOnly = threeWayMergeSettings(base, base, branchMetric);
    expect(rBranchOnly.conflict).toBeNull();
    expect(rBranchOnly.nextSettings?.unitSystem).toBe("metric");
    expect(rBranchOnly.changedKeys).toEqual(["unitSystem"]);
    expect(rBranchOnly.autoMergedKeys).toEqual([]);

    // 2. Main-only change -> no branch write
    const rMainOnly = threeWayMergeSettings(base, branchMetric, base);
    expect(rMainOnly.conflict).toBeNull();
    expect(rMainOnly.nextSettings).toBeNull();
    expect(rMainOnly.changedKeys).toEqual([]);

    // 3. Semantic revert to base (explicit "imperial" vs undefined default) -> no false conflict
    const explicitImperial: ModelSettings = { ...base, unitSystem: "imperial" };
    const rRevert = threeWayMergeSettings(base, explicitImperial, branchMetric);
    expect(rRevert.conflict).toBeNull();
    expect(rRevert.nextSettings?.unitSystem).toBe("metric");

    // 4. Both changed identically -> alreadyOnMainKeys
    const rSame = threeWayMergeSettings(base, branchMetric, branchMetric);
    expect(rSame.conflict).toBeNull();
    expect(rSame.nextSettings).toBeNull();
    expect(rSame.alreadyOnMainKeys).toEqual(["unitSystem"]);

    // 5. Disjoint edits (Main: unitSystem -> metric, Branch: strictProvenance -> true) -> auto-merged
    const branchStrict: ModelSettings = { ...base, strictProvenance: true };
    const rDisjoint = threeWayMergeSettings(base, branchMetric, branchStrict);
    expect(rDisjoint.conflict).toBeNull();
    expect(rDisjoint.nextSettings?.unitSystem).toBe("metric");
    expect(rDisjoint.nextSettings?.strictProvenance).toBe(true);
    expect(rDisjoint.changedKeys).toEqual(["strictProvenance"]);
    expect(rDisjoint.autoMergedKeys).toEqual(["strictProvenance"]);

    // 6. Competing edit on same key -> structured conflict + resolutions (ours / theirs / custom)
    const mainTol: ModelSettings = { ...base, minStraightMm: 200 };
    const branchTol: ModelSettings = { ...base, minStraightMm: 100 };
    const rConflict = threeWayMergeSettings(base, mainTol, branchTol);
    expect(rConflict.nextSettings).toBeNull();
    expect(rConflict.conflict).not.toBeNull();
    expect(rConflict.conflict?.elementId).toBe(MODEL_SETTINGS_MERGE_ID);
    expect(rConflict.conflict?.kind).toBe("both_modified");
    expect(rConflict.conflict?.fields).toEqual([
      { path: "minStraightMm", base: DEFAULT_SETTINGS.minStraightMm, ours: 200, theirs: 100 },
    ]);

    const resTheirs = threeWayMergeSettings(base, mainTol, branchTol, [
      { elementId: MODEL_SETTINGS_MERGE_ID, field: "minStraightMm", choose: "theirs" },
    ]);
    expect(resTheirs.conflict).toBeNull();
    expect(resTheirs.nextSettings?.minStraightMm).toBe(100);

    const resOurs = threeWayMergeSettings(base, mainTol, branchTol, [
      { elementId: MODEL_SETTINGS_MERGE_ID, field: "minStraightMm", choose: "ours" },
    ]);
    expect(resOurs.conflict).toBeNull();
    expect(resOurs.nextSettings).toBeNull();

    expect(threeWayMergeSettings(base, mainTol, branchTol, [
      { elementId: MODEL_SETTINGS_MERGE_ID, field: "minStraightMm", choose: "custom" },
    ])).toEqual(rConflict);

    const resCustom = threeWayMergeSettings(base, mainTol, branchTol, [
      { elementId: MODEL_SETTINGS_MERGE_ID, field: "minStraightMm", choose: "custom", value: 125 },
    ]);
    expect(resCustom.conflict).toBeNull();
    expect(resCustom.nextSettings?.minStraightMm).toBe(125);

    // 7. settingsDeltaDigest stability & sensitivity
    const d1 = settingsDeltaDigest(5, branchMetric);
    const d2 = settingsDeltaDigest(5, { ...branchMetric });
    const d3 = settingsDeltaDigest(5, { ...branchMetric, strictProvenance: true });
    expect(d1).toBe(d2);
    expect(d1).toMatch(/^[0-9a-f]{64}$/);
    expect(d1).not.toBe(d3);
    expect(changedSettingsKeys(base, branchMetric)).toEqual(["unitSystem"]);
  });

  test("#848 groupLandingParts computes Tarjan SCCs in dependency-first order with model_settings first", () => {
    const mk = (discipline: string, ids: string[]): MergePart => ({
      discipline,
      responsibilityIds: [`r-${discipline}`],
      elementIds: ids.map(asElementId),
    });

    const pE = mk("discipline_e", ["e1"]);
    const pA = mk("discipline_a", ["a1"]);
    const pB = mk("discipline_b", ["b1"]);
    const pC = mk("discipline_c", ["c1"]);
    const pD = mk("discipline_d", ["d1"]);
    const pSettings: MergePart = {
      discipline: MODEL_SETTINGS_DISCIPLINE,
      responsibilityIds: [],
      elementIds: [MODEL_SETTINGS_MERGE_ID],
    };

    // Graph: D -> A <-> B <-> C -> E (plus independent model_settings at the end of input).
    const deps = new Map<ElementId, ElementId[]>([
      [asElementId("d1"), [asElementId("a1")]],
      [asElementId("a1"), [asElementId("b1")]],
      [asElementId("b1"), [asElementId("c1")]],
      [asElementId("c1"), [asElementId("a1"), asElementId("e1")]],
    ]);

    const groups = groupLandingParts([pD, pA, pB, pC, pE, pSettings], deps);
    expect(groups.map((g) => g.disciplines)).toEqual([
      [MODEL_SETTINGS_DISCIPLINE],
      ["discipline_e"],
      ["discipline_a", "discipline_b", "discipline_c"],
      ["discipline_d"],
    ]);

    // Partially approved 3-cycle: A and B approved, C waits -> planLanding holds ALL THREE + D.
    const partial = planLanding(
      [pD, pA, pB, pC, pE],
      (p) => (p.discipline === "discipline_c" ? [{ kind: "approval", waitingFor: ["Reviewer C"] }] : []),
      deps,
      [],
      { label: (d) => d, name: (id) => id },
    );
    expect(partial.verdicts.filter((v) => v.lands).map((v) => v.part.discipline)).toEqual(["discipline_e"]);
    expect(partial.landingGroups.map((g) => g.disciplines)).toEqual([["discipline_e"]]);

    // Once C approves, {A, B, C} lands together as one atomic group between E and D.
    const full = planLanding(
      [pD, pA, pB, pC, pE],
      () => [],
      deps,
      [],
      { label: (d) => d, name: (id) => id },
    );
    expect(full.landingGroups.map((g) => g.disciplines)).toEqual([
      ["discipline_e"],
      ["discipline_a", "discipline_b", "discipline_c"],
      ["discipline_d"],
    ]);

    // summarizeChangeset preserves mergedDisciplines for multi-discipline SCC commits.
    const multiCs: Changeset = {
      revision: asRevision(10),
      baseRevision: asRevision(9),
      idempotencyKey: "merge-scc-1",
      actor,
      command: {
        type: "merge_branch_part",
        branchModelId: "m-1~br-1",
        discipline: "discipline_a",
        disciplines: ["discipline_a", "discipline_b"],
        label: "Merge br-1: A + B",
      },
      elements: [],
      readSet: {},
      authored: [],
      intents: [],
      rebased: false,
      committedAt: "2026-12-10T00:00:00Z",
    };
    const summary = summarizeChangeset(multiCs, "main");
    expect(summary.mergedDiscipline).toBe("discipline_a");
    expect(summary.mergedDisciplines).toEqual(["discipline_a", "discipline_b"]);
  });

  test("#828 landMergePart and planCommit apply settings-only/combined landings and refuse stale concurrent Main settings", () => {
    let main = freshModel("settings-land");
    main = commitCmd(main, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 }, "k-lvl").model;

    // Settings-only reporting landing
    const metricSettings: ModelSettings = { ...main.settings, unitSystem: "metric" };
    const reportExec = landMergePart(main, [], { add: [], remove: [] }, metricSettings);
    expect(reportExec.ok).toBe(true);
    if (reportExec.ok) expect(reportExec.model.settings.unitSystem).toBe("metric");

    // Settings-only tolerance landing
    const tolSettings: ModelSettings = { ...main.settings, minStraightMm: 100 };
    const tolExec = landMergePart(main, [], { add: [], remove: [] }, tolSettings);
    expect(tolExec.ok).toBe(true);
    if (tolExec.ok) expect(tolExec.model.settings.minStraightMm).toBe(100);

    // Concurrent Main change to unitSystem (by another actor) refuses merge_branch_part landing unitSystem
    const otherCommit = commitCmd(
      main,
      { type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" },
      "k-other-units",
    );
    const otherCs: Changeset = { ...otherCommit.changeset, actor: { id: "u-other", name: "Other", kind: "human" } };
    const staleLanding = withUpgradePolicy(
      () => true,
      () =>
        planCommit(
          otherCommit.model,
          [otherCs],
          {
            idempotencyKey: "k-merge-units",
            baseRevision: main.revision,
            actor,
            command: {
              type: "merge_branch_part",
              branchModelId: "settings-land~br-1",
              discipline: MODEL_SETTINGS_DISCIPLINE,
              label: "Merge br-1: Model settings",
            },
          },
          undefined,
          [],
          { mergeLanding: { writes: [], add: [], remove: [], settings: { ...main.settings, unitSystem: "imperial" } } },
        ),
    );
    expect(staleLanding.ok).toBe(false);
    if (!staleLanding.ok) expect(staleLanding.error.code).toBe("conflict");

    // Disjoint concurrent settings key (strictProvenance vs unitSystem) commits cleanly.
    const disjointLanding = withUpgradePolicy(
      () => true,
      () =>
        planCommit(
          otherCommit.model,
          [otherCs],
          {
            idempotencyKey: "k-merge-strict",
            baseRevision: main.revision,
            actor,
            command: {
              type: "merge_branch_part",
              branchModelId: "settings-land~br-1",
              discipline: MODEL_SETTINGS_DISCIPLINE,
              label: "Merge br-1: Model settings",
            },
          },
          undefined,
          [],
          { mergeLanding: { writes: [], add: [], remove: [], settings: { ...otherCommit.model.settings, strictProvenance: true } } },
        ),
    );
    expect(disjointLanding.ok).toBe(true);
    if (disjointLanding.ok) {
      expect(disjointLanding.model.settings.unitSystem).toBe("metric");
      expect(disjointLanding.model.settings.strictProvenance).toBe(true);
      expect(disjointLanding.changeset.beforeSettings?.strictProvenance ?? false).toBe(false);
      expect(disjointLanding.changeset.settings?.strictProvenance).toBe(true);
    }
  });

  test("#849 rebaseCommands honors explicit upgradePolicy option outside an ambient withUpgradePolicy wrapper", () => {
    let base = freshModel("rebase-upgrade-policy");
    base = commitCmd(base, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 }, "r-1").model;
    base = commitCmd(
      base,
      {
        type: "add_architecture",
        levelId: "lvl-1",
        walls: [{ wallId: "w-1", start: { x: 0, y: 0 }, end: { x: 0, y: 4000 }, thicknessMm: 150 }],
        openings: [],
        rooms: [],
        casework: [],
      },
      "r-2",
    ).model;
    const def: PartTypeDefinition = {
      familyName: "Wall Unit",
      typeName: "Default",
      category: "generic",
      source: { kind: "builtin", libraryVersion: "1" },
      typeParams: [],
      typeValues: {},
      instanceParams: [],
      connectors: [],
      geometry: [{ kind: "box", center: [0, 0, 500], size: [400, 150, 600] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [400, 150], pen: "medium" }],
      tagFields: ["mark"],
    };
    base = commitCmd(base, { type: "save_part_types", types: [{ typeId: "t-wall-unit", definition: def }] }, "r-3").model;
    const head = commitCmd(base, { type: "create_group", groupId: "grp-main", name: "Main advance" }, "r-4").model;

    const cmd: Command = {
      type: "place_part",
      partId: "p-wall-1",
      typeId: "t-wall-unit",
      levelId: "lvl-1",
      position: { x: 150, y: 500 },
      host: { kind: "wall_face", elementId: "w-1", stationMm: 500, side: 1 },
      mark: "WU-1",
    };

    // Without upgradePolicy (default UNGATED_ONLY), wall_face host is refused; with upgradePolicy it rebases cleanly.
    const refused = rebaseCommands(base, head, [cmd]);
    expect(refused.status).toBe("conflict");

    const rebased = rebaseCommands(base, head, [cmd], {
      upgradePolicy: (feature) => feature === PARTS_WALL_FACE_HOST_FEATURE,
    });
    expect(rebased.status).toBe("rebased");
    expect(rebased.rebasedDiff?.changedIds).toContain("p-wall-1");
  });
});
