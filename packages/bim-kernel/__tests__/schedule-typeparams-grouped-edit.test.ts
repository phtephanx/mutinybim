/**
 * @jest-environment node
 *
 * Regression coverage for inline schedule cell editing of `part_type`
 * `typeParams` (declared, `param.*`, peer auto-registration, and custom keys)
 * and grouped (`itemize: false`) schedule rows — including `<varies>` tracking,
 * paper rendering, incremental `RowPatch` parity, and single-step undo.
 */
import { toSI } from "@permitzip/bim-units";
import {
  asRevision,
  builtinRegistryBuilder,
  DEFAULT_SETTINGS,
  evaluateScheduleV2,
  freezeElements,
  planCommit,
  withUpgradePolicy,
  type Changeset,
  type Command,
  type CommandRequest,
  type ModelState,
  type PartTypeDefinition,
  type Registry,
  type ScheduleDefinitionV2,
} from "../src";
import {
  SCHEDULE_VARIES_TEXT,
  applyRowPatch,
  buildRowSet,
  openSchedule,
  scheduleChangeFromChangeset,
  type RowSet,
} from "../src/schedules/engine";

const NOW = () => "2026-12-07T00:00:00.000Z";
const ACTOR = { id: "user-1", name: "Engineer", kind: "human" as const };

class Harness {
  head: ModelState;
  readonly log: Changeset[] = [];
  private seq = 0;

  constructor(modelId = "sched-typeparams-grouped") {
    this.head = {
      modelId,
      revision: asRevision(0),
      elements: freezeElements({}),
      connections: [],
      settings: DEFAULT_SETTINGS,
    };
  }

  submit(command: Command) {
    this.seq += 1;
    const req: CommandRequest = {
      idempotencyKey: `req-${this.seq}`,
      baseRevision: this.head.revision,
      actor: ACTOR,
      command,
      clientSessionId: "sess-1",
    };
    const decision = withUpgradePolicy(() => true, () => planCommit(this.head, [], req, NOW, this.log));
    if (decision.ok) {
      this.head = decision.model;
      this.log.push(decision.changeset);
    }
    return decision;
  }

  ok(command: Command): Changeset {
    const decision = this.submit(command);
    if (!decision.ok) throw new Error(`${command.type} failed: ${decision.error.message}`);
    return decision.changeset;
  }
}

function boxDef(overrides: Partial<PartTypeDefinition> & Pick<PartTypeDefinition, "typeName" | "category">): PartTypeDefinition {
  return {
    familyName: "Terminal",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 100], size: [600, 600, 200] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    ...overrides,
  };
}

function testRegistry(): Registry {
  return builtinRegistryBuilder().build();
}

function seedHarness(): Harness {
  const h = new Harness();
  h.ok({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });

  const sd24 = boxDef({
    familyName: "Supply Diffuser",
    typeName: "24x24 Plaque",
    typeMark: "SD-A",
    category: "air_terminal",
    typeParams: [
      { name: "neck_diameter", label: "Neck diameter", kind: "length", default: 203.2 },
      { name: "face_size", label: "Face size", kind: "text", default: "24x24" },
      { name: "finish", label: "Finish", kind: "text", default: "White" },
    ],
    typeValues: { neck_diameter: 203.2, face_size: "24x24", finish: "White" },
    instanceParams: [
      { name: "airflow", label: "Airflow", kind: "number", unit: "cfm", default: 250 },
      { name: "zone_note", label: "Zone note", kind: "text", default: "Open Office" },
    ],
  });

  const sd12 = boxDef({
    familyName: "Supply Diffuser",
    typeName: "12x12 Plaque",
    typeMark: "SD-B",
    category: "air_terminal",
    // Intentionally omits `finish` so peer auto-registration is exercised.
    typeParams: [{ name: "neck_diameter", label: "Neck diameter", kind: "length", default: 152.4 }],
    typeValues: { neck_diameter: 152.4 },
    instanceParams: [
      { name: "airflow", label: "Airflow", kind: "number", unit: "cfm", default: 150 },
      { name: "zone_note", label: "Zone note", kind: "text", default: "Corridor" },
    ],
  });

  const troffer = boxDef({
    familyName: "Troffer",
    typeName: "2x4 LED",
    typeMark: "F1",
    category: "lighting_fixture",
    typeParams: [
      { name: "watts", label: "Watts", kind: "number", unit: "W", default: 36 },
      { name: "voltage", label: "Volts", kind: "number", unit: "V", default: 277 },
    ],
    typeValues: { watts: 36, voltage: 277 },
    instanceParams: [],
  });

  h.ok({
    type: "place_part",
    partId: "sd-1",
    typeId: "pt-sd-24",
    partType: sd24,
    levelId: "lvl-1",
    position: { x: 1000, y: 1000 },
    offsetMm: 2700,
    mark: "SD-1",
    values: { airflow: 220, zone_note: "North" },
  });
  h.ok({
    type: "place_part",
    partId: "sd-2",
    typeId: "pt-sd-24",
    levelId: "lvl-1",
    position: { x: 4000, y: 1000 },
    offsetMm: 2700,
    mark: "SD-2",
    values: { airflow: 340, zone_note: "South" },
  });
  h.ok({
    type: "place_part",
    partId: "sd-3",
    typeId: "pt-sd-12",
    partType: sd12,
    levelId: "lvl-1",
    position: { x: 7000, y: 1000 },
    offsetMm: 2700,
    mark: "SD-3",
    values: { airflow: 150, zone_note: "Corridor" },
  });
  h.ok({
    type: "place_part",
    partId: "lt-1",
    typeId: "pt-troffer",
    partType: troffer,
    levelId: "lvl-1",
    position: { x: 2000, y: 3000 },
    offsetMm: 2700,
    mark: "F1-1",
  });
  h.ok({
    type: "place_part",
    partId: "lt-2",
    typeId: "pt-troffer",
    levelId: "lvl-1",
    position: { x: 5000, y: 3000 },
    offsetMm: 2700,
    mark: "F1-2",
  });
  return h;
}

function sameRowSetSummary(a: RowSet, b: RowSet) {
  expect(a.rowKeys).toEqual(b.rowKeys);
  expect(a.rowElementIds).toEqual(b.rowElementIds);
  const varyingOf = (rs: RowSet) => Object.fromEntries([...(rs.varying ?? new Map())].map(([c, s]) => [c, [...s].sort()]));
  expect(varyingOf(a)).toEqual(varyingOf(b));
  for (const col of a.columns) {
    const va = a.values.get(col.id);
    const vb = b.values.get(col.id);
    expect(va?.type).toBe(vb?.type);
    if (va && vb) expect(Array.from(va.values as ArrayLike<unknown>)).toEqual(Array.from(vb.values as ArrayLike<unknown>));
  }
}

describe("part_type typeParams inline editing and set_parameters(scope: 'type')", () => {
  it("resolves declared, param.*, and custom undeclared typeParams with scope: 'type' writers and updates all instances", () => {
    const registry = testRegistry();
    const h = seedHarness();
    const def: ScheduleDefinitionV2 = {
      name: "Air Device Schedule",
      source: { kind: "classes", classes: ["mep.air_terminal"], includeSubclasses: true },
      columns: [
        { id: "mark", kind: "field", path: "mark", heading: "Mark" },
        { id: "neck_diameter", kind: "parameter", path: "neck_diameter", heading: "Neck" },
        { id: "finish", kind: "field", path: "param.finish", heading: "Finish" },
        { id: "cut_sheet", kind: "parameter", path: "cut_sheet", heading: "Cut Sheet" },
      ],
      filters: [],
      sort: [{ path: "mark", direction: "asc" }],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "" },
    };

    const session = openSchedule(h.head, def, { registry, viewId: "sched-air", revision: h.head.revision });
    const initial = session.rows();
    expect(initial.columns.find((c) => c.id === "neck_diameter")?.writer).toEqual({ scope: "type" });
    expect(initial.columns.find((c) => c.id === "finish")?.writer).toEqual({ scope: "type" });
    expect(initial.columns.find((c) => c.id === "cut_sheet")?.writer).toEqual({ scope: "type" });

    // 1. Edit declared numeric length typeParam (SI meters -> stored mm on part_type)
    const neckPlan = session.planEdit({ rowKey: "sd-1", columnId: "neck_diameter", value: toSI(10, "in") });
    expect(neckPlan.ok).toBe(true);
    if (!neckPlan.ok) return;
    expect(neckPlan.scope).toBe("type");
    expect(neckPlan.confirm).toBe("Changes all 2 parts of type 24x24 Plaque");
    expect(neckPlan.affectedElementIds.slice().sort()).toEqual(["sd-1", "sd-2"]);

    const cs1 = h.ok(neckPlan.commands[0]!);
    const pt24 = h.head.elements["pt-sd-24"];
    expect(pt24?.kind === "part_type" && pt24.definition.typeValues.neck_diameter).toBeCloseTo(254, 4);

    const patch1 = session.apply(scheduleChangeFromChangeset(cs1, h.head));
    const after1 = applyRowPatch(initial, patch1);
    const neckCol1 = after1.values.get("neck_diameter");
    expect(neckCol1?.type).toBe("quantity");
    if (neckCol1?.type === "quantity") {
      expect(neckCol1.values[0]).toBeCloseTo(0.254, 5);
      expect(neckCol1.values[1]).toBeCloseTo(0.254, 5);
    }

    // 2. Edit peer-declared typeParam (`finish`) on pt-sd-12 which didn't declare it yet
    const finishPlan = session.planEdit({ rowKey: "sd-3", columnId: "finish", value: "Matte Black" });
    expect(finishPlan.ok).toBe(true);
    if (!finishPlan.ok) return;
    expect(finishPlan.scope).toBe("type");
    const cs2 = h.ok(finishPlan.commands[0]!);
    const pt12 = h.head.elements["pt-sd-12"];
    expect(pt12?.kind).toBe("part_type");
    if (pt12?.kind === "part_type") {
      expect(pt12.definition.typeParams.some((p) => p.name === "finish")).toBe(true);
      expect(pt12.definition.typeValues.finish).toBe("Matte Black");
    }

    // 3. Edit brand-new custom typeParam (`cut_sheet`) on pt-sd-24 -> auto-registers ParamDef
    const patch2 = session.apply(scheduleChangeFromChangeset(cs2, h.head));
    const after2 = applyRowPatch(after1, patch2);
    const customPlan = session.planEdit({ rowKey: "sd-1", columnId: "cut_sheet", value: "SPEC-SD-24A" });
    expect(customPlan.ok).toBe(true);
    if (!customPlan.ok) return;
    expect(customPlan.scope).toBe("type");
    const cs3 = h.ok(customPlan.commands[0]!);
    const pt24After = h.head.elements["pt-sd-24"];
    expect(pt24After?.kind).toBe("part_type");
    if (pt24After?.kind === "part_type") {
      expect(pt24After.definition.typeParams.some((p) => p.name === "cut_sheet")).toBe(true);
      expect(pt24After.definition.typeValues.cut_sheet).toBe("SPEC-SD-24A");
    }

    const patch3 = session.apply(scheduleChangeFromChangeset(cs3, h.head));
    const after3 = applyRowPatch(after2, patch3);
    const cutCol = after3.values.get("cut_sheet");
    expect(cutCol?.type).toBe("text");
    if (cutCol?.type === "text") {
      expect(cutCol.values[0]).toBe("SPEC-SD-24A");
      expect(cutCol.values[1]).toBe("SPEC-SD-24A");
      expect(cutCol.values[2]).toBeNull();
    }

    // 4. Instance-only parameter still refuses on type scope
    const bad = h.submit({ type: "set_parameters", id: "sd-1", scope: "type", values: { airflow: 400 } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.message).toMatch(/set on each part, not on the type/);
  });

  it("prefers part category typeParams over live relationship fields on combined lighting fixture schedules", () => {
    const registry = testRegistry();
    const h = seedHarness();
    const def: ScheduleDefinitionV2 = {
      name: "Lighting Fixture Schedule",
      source: { kind: "classes", classes: ["mep.lighting_fixture"], includeSubclasses: true },
      columns: [
        { id: "type_name", kind: "field", path: "type_name", heading: "Type" },
        { id: "count", kind: "field", path: "count", heading: "Qty", total: true },
        { id: "watts", kind: "parameter", path: "watts", heading: "Watts", total: true },
        { id: "voltage", kind: "parameter", path: "voltage", heading: "Volts" },
      ],
      filters: [],
      sort: [{ path: "type_name", direction: "asc" }],
      groups: [],
      grandTotals: true,
      itemize: false,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "" },
    };

    const session = openSchedule(h.head, def, { registry, viewId: "sched-light", revision: h.head.revision });
    const rows = session.rows();
    expect(rows.rowCount).toBe(1);
    expect(rows.rowElementIds?.[0]?.slice().sort()).toEqual(["lt-1", "lt-2"]);
    expect(rows.columns.find((c) => c.id === "watts")?.writer).toEqual({ scope: "type" });
    expect(rows.columns.find((c) => c.id === "voltage")?.writer).toEqual({ scope: "type" });

    const edit = session.planEdit({ rowKey: rows.rowKeys[0]!, columnId: "voltage", value: 120 });
    expect(edit.ok).toBe(true);
    if (!edit.ok) return;
    expect(edit.scope).toBe("type");
    expect(edit.confirm).toBe("Changes all 2 parts of type 2x4 LED");
    h.ok(edit.commands[0]!);
    const updatedType = h.head.elements["pt-troffer"];
    expect(updatedType?.kind === "part_type" && updatedType.definition.typeValues.voltage).toBe(120);
  });
});

describe("grouped (itemize: false) schedule rows: <varies>, inline editing, and undo", () => {
  const groupedDef: ScheduleDefinitionV2 = {
    name: "Grouped Air Device Schedule",
    source: { kind: "classes", classes: ["mep.air_terminal"], includeSubclasses: true },
    columns: [
      { id: "type_name", kind: "field", path: "type_name", heading: "Type" },
      { id: "count", kind: "field", path: "count", heading: "Qty", total: true },
      { id: "neck_diameter", kind: "parameter", path: "neck_diameter", heading: "Neck" },
      { id: "airflow", kind: "parameter", path: "airflow", heading: "Airflow", total: true },
      { id: "zone_note", kind: "parameter", path: "zone_note", heading: "Zone" },
      { id: "double_airflow", kind: "formula", expression: "{airflow} * 2", heading: "2x Airflow" },
    ],
    filters: [],
    sort: [{ path: "type_name", direction: "asc" }],
    groups: [{ path: "type_name", header: false, footer: false, totals: false }],
    grandTotals: true,
    itemize: false,
    presentation: { kind: "list" },
    display: { textSizeMm: 2.5, emptyText: "" },
  };

  it("can omit only the automatic Count on screen and paper without losing members or totals", () => {
    const registry = testRegistry();
    const h = seedHarness();
    const rowsFor = (def: ScheduleDefinitionV2) => openSchedule(h.head, def, { registry, viewId: "sched-grouped", revision: h.head.revision }).rows();
    const implicit = { ...groupedDef, columns: groupedDef.columns.filter((c) => c.id !== "count") };
    const baseline = rowsFor(implicit);
    expect(baseline.values.has("count")).toBe(true);
    const hidden = { ...implicit, showAutoCount: false };
    const rows = rowsFor(hidden);
    expect(rows.values.has("count")).toBe(false);
    expect(rows.columns.map((c) => c.id)).toEqual(implicit.columns.map((c) => c.id));
    expect(rows.rowElementIds).toEqual(baseline.rowElementIds);
    expect(rows.rowCount).toBe(2);
    expect(rows.totals?.get("airflow")?.value).toBeCloseTo(toSI(710, "cfm"), 5);
    expect(evaluateScheduleV2(rows, hidden).rows[0]).toHaveLength(hidden.columns.length);
    expect(rowsFor({ ...groupedDef, showAutoCount: false }).values.has("count")).toBe(true);
    const combined = { ...hidden, groups: [], columns: [hidden.columns[0]!] };
    expect(rowsFor(combined).rowCount).toBe(2);
    expect(rowsFor(combined).columns).toHaveLength(1);
    expect(rowsFor({ ...combined, itemize: true }).rowCount).toBe(3);
  });

  it("marks differing instance columns as <varies>, prints <varies> on paper, and preserves true grand totals", () => {
    const registry = testRegistry();
    const h = seedHarness();
    const session = openSchedule(h.head, groupedDef, { registry, viewId: "sched-grouped", revision: h.head.revision });
    const rows = session.rows();

    expect(rows.rowCount).toBe(2);
    const row24Idx = rows.rowKeys.findIndex((k) => k.includes("24x24 Plaque"));
    const row12Idx = rows.rowKeys.findIndex((k) => k.includes("12x12 Plaque"));
    expect(row24Idx).toBeGreaterThanOrEqual(0);
    expect(row12Idx).toBeGreaterThanOrEqual(0);
    const row24Key = rows.rowKeys[row24Idx]!;
    const row12Key = rows.rowKeys[row12Idx]!;

    expect(rows.rowElementIds?.[row24Idx]?.slice().sort()).toEqual(["sd-1", "sd-2"]);
    expect(rows.rowElementIds?.[row12Idx]).toEqual(["sd-3"]);

    // 24x24 Plaque has differing airflow (220 vs 340) and zone_note (North vs South).
    // Airflow totals, so the grouped row shows the members' sum (560 cfm), never `<varies>`;
    // zone_note has no total, so it still varies.
    expect(rows.varying?.get("airflow")?.has(row24Key) ?? false).toBe(false);
    const airflow = rows.values.get("airflow");
    expect(airflow?.type).toBe("quantity");
    if (airflow?.type === "quantity") {
      expect(airflow.values[row24Idx]).toBeCloseTo(toSI(560, "cfm"), 5);
      expect(airflow.values[row12Idx]).toBeCloseTo(toSI(150, "cfm"), 5);
    }
    expect(rows.varying?.get("zone_note")?.has(row24Key)).toBe(true);
    expect(rows.varying?.get("neck_diameter")?.has(row24Key) ?? false).toBe(false);
    // 12x12 Plaque has 1 item -> nothing varies
    expect(rows.varying?.get("airflow")?.has(row12Key) ?? false).toBe(false);

    // Grand total sums true per-element airflows (220 + 340 + 150 = 710 cfm) even when grouped row varies
    expect(rows.totals?.get("airflow")?.value).toBeCloseTo(toSI(710, "cfm"), 5);

    // Paper output prints `<varies>` for varying cells
    const paper = evaluateScheduleV2(rows, groupedDef);
    expect(paper.rows[row24Idx]).toContain(SCHEDULE_VARIES_TEXT);

    // Formula and count columns remain cleanly locked on grouped rows
    expect(rows.columns.find((c) => c.id === "double_airflow")?.writer).toBeNull();
    expect(rows.columns.find((c) => c.id === "count")?.writer).toBeNull();
    expect(session.planEdit({ rowKey: row24Key, columnId: "double_airflow", value: 100 }).ok).toBe(false);
    expect(session.planEdit({ rowKey: row24Key, columnId: "count", value: 5 }).ok).toBe(false);
    // A total column on a row of several elements shows their sum, so typing one value into it is refused;
    // the single-element row still edits its one element.
    const summed = session.planEdit({ rowKey: row24Key, columnId: "airflow", value: 300 });
    expect(summed.ok).toBe(false);
    if (!summed.ok) expect(summed.reason).toBe('"Airflow" shows the total of the 2 elements on this row, so it can\'t be typed in. Itemize the schedule to edit each one.');
    expect(session.planEdit({ rowKey: row12Key, columnId: "airflow", value: 300 }).ok).toBe(true);
  });

  it("edits a <varies> instance column across all items on a grouped row as one undo step and restores <varies> on undo", () => {
    const registry = testRegistry();
    const h = seedHarness();
    const session = openSchedule(h.head, groupedDef, { registry, viewId: "sched-grouped", revision: h.head.revision });
    const initial = session.rows();
    const row24Idx = initial.rowKeys.findIndex((k) => k.includes("24x24 Plaque"));
    const row24Key = initial.rowKeys[row24Idx]!;

    const plan = session.planEdit({ rowKey: row24Key, columnId: "zone_note", value: "West Wing" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.scope).toBe("instance");
    expect(plan.confirm).toBe("Changes all 2 items on this row");
    expect(plan.affectedElementIds.slice().sort()).toEqual(["sd-1", "sd-2"]);
    expect(plan.commands).toHaveLength(2);

    // Commit as one atomic undoable batch_edits command
    const batchCmd = { type: "batch_edits" as const, label: "Grouped row edit", commands: [...plan.commands] } as unknown as Command;
    const editCs = h.ok(batchCmd);
    const sd1 = h.head.elements["sd-1"];
    const sd2 = h.head.elements["sd-2"];
    expect(sd1?.kind === "part" && sd1.values.zone_note).toBe("West Wing");
    expect(sd2?.kind === "part" && sd2.values.zone_note).toBe("West Wing");

    // Incremental patch clears `zone_note` from `varying`, keeps the summed `airflow`, and matches a full rebuild
    const patch = session.apply(scheduleChangeFromChangeset(editCs, h.head));
    const patched = applyRowPatch(initial, patch);
    const rebuilt = buildRowSet(h.head, groupedDef, { registry, viewId: "sched-grouped", revision: h.head.revision });
    sameRowSetSummary(patched, rebuilt);
    expect(patched.varying?.get("zone_note")?.has(row24Key) ?? false).toBe(false);
    expect(patched.varying?.get("airflow")?.has(row24Key) ?? false).toBe(false);
    const zoneCol = patched.values.get("zone_note");
    expect(zoneCol?.type).toBe("text");
    if (zoneCol?.type === "text") expect(zoneCol.values[row24Idx]).toBe("West Wing");

    // Undo restores both parts and brings `<varies>` back incrementally
    const undoCs = h.ok({ type: "undo", revision: editCs.revision });
    const undoPatch = session.apply(scheduleChangeFromChangeset(undoCs, h.head));
    const afterUndo = applyRowPatch(patched, undoPatch);
    const rebuiltAfterUndo = buildRowSet(h.head, groupedDef, { registry, viewId: "sched-grouped", revision: h.head.revision });
    sameRowSetSummary(afterUndo, rebuiltAfterUndo);
    expect(afterUndo.varying?.get("zone_note")?.has(row24Key)).toBe(true);
  });
});
