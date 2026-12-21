/** @jest-environment node */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS, asElementId, asRevision, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { assemblyStubs } from "@permitzip/bim-kernel/typicals";
import { building, defineScript, documents, runScript, sliceModel } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import { modelFileText, parseModelFile } from "../src/model-file";

async function review(model: ModelState, spaceId: string, revision = model.revision) {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
    ctx.report("Delete", building.previewSpaceDelete(ctx, spaceId));
    ctx.report("Rejoin", building.previewSpaceRejoin(ctx, { spaceId, expected: { modelId: model.modelId, revision } }));
    ctx.report("Pinned delete", building.previewSpaceDelete(ctx, spaceId, { modelId: model.modelId, revision }));
    ctx.report("Room IDs", documents.scheduleRows(ctx, "rooms").rows.map((row) => row.element).sort());
  } });
  const result = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: "room-id" });
  if (result.kind !== "edits" || result.steps !== 0 || !result.report) throw new Error("Expected read-only impact reports");
  const [deletion, rejoin, pinned, ids] = result.report.map((r) => r.value);
  if (model.revision !== revision) expect(pinned).toMatchObject({ status: "not_checked", reason: expect.stringMatching(/changed/) });
  else expect(pinned).toEqual(deletion);
  return [deletion, rejoin, ids];
}

it("reopens native room IDs, schedule rows and assembly loads after rejoin and same-name replacement", async () => {
  const dir = mkdtempSync(join(tmpdir(), "room-identity-"));
  let model: ModelState = { modelId: "room-identity", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  function commit(command: Command) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    const saved = { ...result.model, revision: asRevision(model.revision + 1) };
    const path = join(dir, String(saved.revision) + ".model.json");
    writeFileSync(path, modelFileText(saved));
    model = parseModelFile(readFileSync(path, "utf8"), path);
    return model;
  }
  try {
    commit({ type: "create_level", levelId: "L1", name: "Ground", elevationMm: 0 });
    const corners = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
    for (const [i, start] of corners.entries()) commit({ type: "create_element", kind: "wall", elementId: "wall-" + i,
      levelId: "L1", placement: { kind: "line", start, end: corners[(i + 1) % 4]! }, size: { heightMm: 3000, thicknessMm: 200 } });
    commit({ type: "place_space_in_walls", levelId: "L1", spaceId: "parent", seed: { x: 2500, y: 2000 }, name: "Office", number: "101" });
    commit({ type: "create_view", viewId: "rooms", name: "Rooms", viewType: "schedule", props: { scheduleV2: {
      name: "Rooms", source: { kind: "classes", classes: ["gen.space"], includeSubclasses: true },
      columns: [{ id: "number", kind: "field", path: "number", heading: "Room" }],
      filters: [], sort: [], groups: [], grandTotals: false, itemize: true, presentation: { kind: "list" }, display: { textSizeMm: 2.5, emptyText: "NONE" },
    } } });
    commit({ type: "create_group", groupId: "assembly", name: "Office loads" });
    commit({ type: "split_space", spaceId: "parent", childIds: ["east", "west"], separatorId: "divider",
      line: { start: { x: 3000, y: -200 }, end: { x: 3000, y: 4200 } } });
    commit({ type: "create_load", loads: [{ id: "demand", anchor: { kind: "space", id: "west" }, service: "gas", values: { mbh: 50 } }] });
    commit({ type: "assign_elements_to_group", ids: ["demand"], groupId: "assembly" });
    const split = commit({ type: "create_zone", zoneId: "zone", purpose: "thermal", name: "Offices", spaceIds: ["east"] });
    const stubs = assemblyStubs(split, asElementId("assembly"));
    expect(stubs).toMatchObject([{ serviceId: "gas", need: { mbh: 50 } }]);
    const [deletion, rejoin, ids] = await review(split, "parent");
    expect(ids).toEqual(["east", "parent", "west"]);
    expect(deletion).toMatchObject({
      status: "would_delete", wouldRemove: { ids: ["parent"] },
      impact: { schedules: { shown: [{ viewId: "rooms", spaceId: "parent", before: true, after: false }] } },
    });
    expect(rejoin).toMatchObject({ status: "would_rejoin", parent: { id: "parent" }, separationLineId: "divider",
      removedChildren: { shown: ["east", "west"] }, impact: {
        schedules: { checked: 1, unchecked: 0, shown: [
          { spaceId: "parent", before: true, after: true }, { spaceId: "east", before: true, after: false }, { spaceId: "west", before: true, after: false },
        ] },
        assemblyLoads: { shown: [{ groupId: "assembly", loadId: "demand", before: "west", after: "parent" }] },
      } });
    const [blocked] = await review(split, "west");
    expect(blocked).toMatchObject({ status: "refused", impact: { assemblyLoads: { shown: [{ before: "west", after: "west" }] } } });
    const merged = commit({ type: "merge_space_children", spaceId: "parent" });
    expect(merged.elements.parent).toEqual(split.elements.parent);
    expect(merged.elements.demand).toHaveProperty("anchor.id", "parent");
    expect(assemblyStubs(merged, asElementId("assembly"))).toEqual(stubs);
    expect((await review(merged, "parent"))[2]).toEqual(["parent"]);
    const original = split.elements.east;
    if (original?.kind !== "space") throw new Error("No saved child");
    const replacement = commit({ type: "create_space", spaces: [{ spaceId: "replacement", levelId: "L1", name: original.name, number: original.number }] });
    const [stale, staleRejoin, after] = await review(replacement, "east", split.revision);
    expect(stale).toMatchObject({ status: "refused", refusal: { code: "element_not_found" }, wouldRemove: { total: 0 } });
    expect(staleRejoin).toMatchObject({ status: "not_checked", message: expect.stringMatching(/changed/) });
    expect(after).toEqual(["parent", "replacement"]);
    expect(replacement.elements.zone).toHaveProperty("spaceIds", []);
    expect(replacement.elements.demand).toHaveProperty("anchor.id", "parent");

    // A standalone delete and recreate must not silently rehost a stored ceiling.
    const hosted = commit({ type: "create_ceiling", ceilings: [{ ceilingId: "finish", levelId: "L1", spaceId: "replacement",
      heightMm: 2600, outline: corners }] });
    const [beforeDelete] = await review(hosted, "replacement");
    expect(beforeDelete).toMatchObject({ status: "would_delete", references: { shown: [
      { id: "finish", relationship: "hosted_ceiling", effect: "would_leave_reference" },
    ] }, impact: { schedules: { shown: [{ spaceId: "replacement", before: true, after: false }] } } });
    const deleted = commit({ type: "delete_spaces", spaceIds: ["replacement"] });
    expect((await review(deleted, "replacement"))[2]).toEqual(["parent"]);
    const recreated = commit({ type: "create_space", spaces: [{ spaceId: "new-id", levelId: "L1", name: original.name, number: original.number }] });
    expect(recreated.elements.finish).toHaveProperty("spaceId", "replacement");
    expect(await review(recreated, "replacement", hosted.revision)).toMatchObject([
      { status: "refused", refusal: { code: "element_not_found" } }, { status: "not_checked" }, ["new-id", "parent"],
    ]);
    expect(assemblyStubs(recreated, asElementId("assembly"))).toEqual(stubs);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
