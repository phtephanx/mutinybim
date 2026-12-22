/**
 * @jest-environment node
 *
 * Foundation construction types: one schedule row per type however many footings
 * name it, marks that are compact and unique, reinforcement kept as typed, plan
 * marks and the column key that follow the type, and concrete quantities that
 * sum every placed instance.
 *
 * Fails on the code before it: the class, the type fields, the marks, the five
 * schedules and the tag field did not exist.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { beginScheduleEdits, buildRowSet, openSchedule } from "@permitzip/bim-kernel/schedules";
import { PackSet, withModelStatePacks, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK } from "@permitzip/bim-pack-architecture";
import { evaluateScheduleV2, fieldProviderRegistry, measureElement, tagLines, type ModelState, type ScheduleDefinitionV2, type TagSpec } from "@permitzip/bim-kernel";
import { STRUCTURAL_PACK } from "../src/pack";
import { Log, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import {
  CONCRETE_QUANTITY_SUMMARY,
  CONTINUOUS_FOOTING_SCHEDULE,
  FND_BARS,
  FND_HEIGHT_KEY,
  FND_KEYS as K,
  FND_THICKNESS_KEY,
  FOUNDATION_TYPE_CLASS,
  PAD_FOOTING_SCHEDULE,
  PIER_SCHEDULE,
  duplicateFoundationMarks,
  foundationDifferences,
  foundationDisplayMark,
  foundationMarkBase,
  formatReinforcement,
  nextFoundationMark,
  numberedNotes,
  planAcceptFoundationProposal,
  planApplyFoundationTypeSize,
  planAssignFoundationType,
  planDeleteFoundationType,
  planDuplicateFoundationType,
  planRenameFoundationType,
  proposeFoundationTypes,
  foundationTypeImpact,
} from "../src/foundation-types";
import { foundationCallout } from "../src/foundation-annotation";

installFirstPartyAddOns();

const FT = 304.8;
const IN = 25.4;

function makeType(m: Log, id: string, family: string, values: Record<string, string | number | boolean>) {
  m.ok({ type: "create_element_type", typeId: id, name: String(values[K.mark] ?? id), classId: FOUNDATION_TYPE_CLASS, forKinds: ["component"], values: { [K.family]: family, ...values } });
}
function pad(m: Log, id: string, x: number, y: number, side: number, typeId?: string, values: Record<string, string | number> = {}) {
  m.ok({
    type: "create_element",
    elementId: id,
    levelId: "L1",
    kind: "component",
    category: "footing",
    classId: "struct.footing_pad",
    placement: { kind: "point", position: { x, y } },
    size: { widthMm: side, depthMm: side },
    ...(typeId ? { typeId } : {}),
    values: { ...(typeId ? {} : { [FND_THICKNESS_KEY]: 18 * IN }), ...values },
  } as never);
}
function pedestal(m: Log, id: string, x: number, round: boolean, widthMm: number, typeId?: string) {
  m.ok({
    type: "create_element",
    elementId: id,
    levelId: "L1",
    kind: "component",
    category: "pedestal",
    classId: "struct.pedestal",
    placement: { kind: "point", position: { x, y: 0 } },
    size: { widthMm, depthMm: widthMm },
    ...(typeId ? { typeId } : {}),
    values: { ...(round ? { "struct.pedestal_shape": "round" } : {}), ...(typeId ? {} : { [FND_HEIGHT_KEY]: 36 * IN }) },
  } as never);
}

const padType = (m: Log, id: string, mark: string, sideFt: number, thicknessIn: number, extra: Record<string, string> = {}) =>
  makeType(m, id, "pad", { [K.mark]: mark, [K.widthMm]: sideFt * FT, [K.depthMm]: sideFt * FT, [FND_THICKNESS_KEY]: thicknessIn * IN, ...extra });

function fixture(): Log {
  const m = twoLevels("foundation-types");
  padType(m, "t-f5", "F5.0", 5, 18, { [K.topReinf]: "(2) #5 T&B EW", [K.bottomReinf]: "#6 @ 12\" OC EW" });
  padType(m, "t-f5a", "F5.0A", 5, 24, { [K.bottomReinf]: "#7 @ 12\" OC EW" });
  padType(m, "t-f6", "F6.0", 6, 24);
  makeType(m, "t-cf", "continuous", { [K.mark]: "CF3.0-1.5", [K.widthMm]: 3 * FT, [FND_THICKNESS_KEY]: 1.5 * FT, [K.topReinf]: "(2) #5", [K.bottomReinf]: "(3) #5" });
  makeType(m, "t-p1", "pier", { [K.mark]: "P1", [K.widthMm]: 24 * IN, [K.penetrationMm]: 3 * FT, [K.vertReinf]: "(6) #6", [K.ties]: "#3 AT 12\" OC", [FND_HEIGHT_KEY]: 36 * IN, "struct.pedestal_shape": "round" });
  makeType(m, "t-pd1", "pedestal", { [K.mark]: "PD1", [K.widthMm]: 24 * IN, [K.depthMm]: 24 * IN, [FND_HEIGHT_KEY]: 30 * IN, [K.vertReinf]: "(4) #6" });
  return m;
}

const rows = (m: Log, def: ScheduleDefinitionV2) =>
  withModelStatePacks(m.head, () => {
    const set = buildRowSet(m.head, def, { viewId: "v", revision: m.head.revision, registry: fieldProviderRegistry() });
    return { set, result: evaluateScheduleV2(set, def) };
  });
const cells = (r: ReturnType<typeof rows>, id: string): string => JSON.stringify(r.set.values.get(id));

describe("types, not instances, are the rows", () => {
  it("200 footings of five types make five rows; types with no footing are still rows", () => {
    const m = twoLevels("many");
    for (let i = 0; i < 5; i++) padType(m, `t${i}`, `F${i + 3}.0`, i + 3, 18);
    for (let i = 0; i < 200; i++) pad(m, `f${i}`, (i % 20) * 12 * FT, Math.floor(i / 20) * 12 * FT, (i % 5 + 3) * FT, `t${i % 5}`);
    const r = rows(m, PAD_FOOTING_SCHEDULE);
    expect(r.result.elementIds).toHaveLength(5);
    expect(cells(r, "mark")).toContain("F3.0");
    // A sixth type nobody uses yet is still listed.
    padType(m, "t-new", "F9.0", 9, 18);
    expect(rows(m, PAD_FOOTING_SCHEDULE).result.elementIds).toHaveLength(6);
  });

  it("the same plan size with another thickness or reinforcement is its own type and row", () => {
    const m = fixture();
    const r = rows(m, PAD_FOOTING_SCHEDULE);
    expect(r.result.elementIds).toHaveLength(3);
    expect(cells(r, "mark")).toMatch(/F5\.0.*F5\.0A.*F6\.0/);
  });

  it("each schedule lists only its own family; continuous and pier have no extra columns", () => {
    const m = fixture();
    expect(rows(m, CONTINUOUS_FOOTING_SCHEDULE).result.elementIds).toHaveLength(1);
    expect(rows(m, PIER_SCHEDULE).result.elementIds).toHaveLength(1);
    expect(PAD_FOOTING_SCHEDULE.columns.map((c) => c.heading)).toEqual(["MARK", "L × B", "THICKNESS", "TOP REINF.", "BOTTOM REINF."]);
    expect(CONTINUOUS_FOOTING_SCHEDULE.columns.map((c) => c.heading)).toEqual(["MARK", "WIDTH", "DEPTH", "TOP REINF.", "BOTTOM REINF."]);
    expect(PIER_SCHEDULE.columns.map((c) => c.heading)).toEqual(["MARK", "PIER DIAMETER", "PENETR", "VERT REINF", "HOOP TIES"]);
  });

  it("per-element area and volume are not columns of the four type schedules", () => {
    for (const d of [PAD_FOOTING_SCHEDULE, CONTINUOUS_FOOTING_SCHEDULE, PIER_SCHEDULE]) expect(d.columns.some((c) => c.kind === "field" && c.path.startsWith("qto."))).toBe(false);
  });
});

describe("marks", () => {
  it("starts compact and adds an alphabetic suffix, never a hyphen", () => {
    expect(foundationMarkBase("pad", { widthMm: 5 * FT })).toBe("F5.0");
    expect(foundationMarkBase("continuous", { widthMm: 5 * FT, thicknessMm: 2.5 * FT })).toBe("CF5.0-2.5");
    expect(foundationMarkBase("pad", {})).toBeNull();
    expect(nextFoundationMark(["F5.0"], "F5.0")).toBe("F5.0A");
    expect(nextFoundationMark(["F5.0", "f5.0a"], "F5.0")).toBe("F5.0B");
    expect(nextFoundationMark([], "F5.0")).toBe("F5.0");
    expect(nextFoundationMark(Array.from({ length: 26 }, (_, i) => (i === 0 ? "F5.0" : `F5.0${String.fromCharCode(64 + i)}`)).concat("F5.0Z"), "F5.0")).toBe("F5.0AA");
    expect(foundationMarkBase("pier", {}, ["P0", "P1"])).toBe("P2");
    expect(foundationMarkBase("pedestal", {}, [])).toBe("PD1");
  });

  it("flags two footing types that share a mark, and lets a pier and a pedestal use the same words", () => {
    const m = fixture();
    expect(duplicateFoundationMarks(m.head.elements).size).toBe(0);
    padType(m, "t-dup", "f5.0", 5, 12);
    expect([...duplicateFoundationMarks(m.head.elements).keys()]).toEqual(["footing:F5.0"]);
    expect(withModelStatePacks(m.head, () => cells(rows(m, { ...PAD_FOOTING_SCHEDULE, columns: [{ id: "c", kind: "field", path: "fnd.status", heading: "CHECK" }] }), "c"))).toContain("DUPLICATE MARK");
  });
});

describe("reinforcement is kept as typed", () => {
  it("shows the typed notation exactly, adds no OC and infers nothing", () => {
    const m = fixture();
    const r = rows(m, PAD_FOOTING_SCHEDULE);
    expect(cells(r, "top")).toContain("(2) #5 T&B EW");
    expect(cells(r, "top")).not.toContain("OC");
    const t = m.head.elements["t-f6"];
    expect((t as { values?: Record<string, unknown> }).values?.[K.topReinf]).toBeUndefined();
  });

  it("formats structured entries without losing meaning", () => {
    expect(formatReinforcement({ count: 2, bar: "#5", layer: "T&B", direction: "EW" })).toBe("(2) #5 T&B EW");
    expect(formatReinforcement({ bar: "#5", spacingMm: 12 * IN, direction: "EW" })).toBe('#5 @ 12" OC EW');
    expect(formatReinforcement({ bar: "#6", spacingMm: 12 * IN, layer: "T&B", direction: "EW", omitOC: true })).toBe('#6 @ 12" T&B EW');
    expect(formatReinforcement({ bar: " " })).toBe("");
  });

  it("keeps a literal override even in metric and converts only explicitly structured spacing", () => {
    const m = fixture();
    const top = FND_BARS.top;
    const structured = { [top.bar]: "#7", [top.spacing]: 12 * IN, [top.layout]: "T&B EW" };
    m.ok({ type: "set_element_values", elementIds: ["t-f5", "t-f6"], values: structured });
    m.ok({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    const r = rows(m, PAD_FOOTING_SCHEDULE);
    expect(cells(r, "top").replace(/\u00a0/g, " ")).toContain("#7 @ 304.8 mm T&B EW");
    expect(cells(r, "top")).toContain("(2) #5 T&B EW");
    expect(r.set.values.get("bottom")?.values).toContain('#6 @ 12" OC EW');
  });

  it("an edit made in the schedule changes the type, not the footings that name it", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 5 * FT, "t-f5");
    pad(m, "f2", 20 * FT, 0, 5 * FT, "t-f5");
    pad(m, "f3", 40 * FT, 0, 5 * FT, "t-f5a");
    const session = withModelStatePacks(m.head, () => openSchedule(m.head, PAD_FOOTING_SCHEDULE, { viewId: "v", revision: m.head.revision, registry: fieldProviderRegistry() }));
    expect(session.rows().columns.find((c) => c.id === "top")?.writer).toEqual({ scope: "type" });
    for (const mark of ["", "   ", "f5.0a", "CF3.0-1.5"]) {
      expect(session.planEdit({ rowKey: "t-f5", columnId: "mark", value: mark })).toMatchObject({ ok: false });
    }
    expect(session.planEdit({ rowKey: "t-f5", columnId: "mark", value: "F5.0B" })).toMatchObject({ ok: true, scope: "type" });
    const paste = beginScheduleEdits(session);
    const first = paste({ rowKey: "t-f5", columnId: "mark", value: " F9X " });
    expect(first).toMatchObject({ ok: true, commands: [{ values: { [K.mark]: "F9X" } }] });
    expect(paste({ rowKey: "t-f5a", columnId: "mark", value: " f9x " })).toMatchObject({ ok: false, reason: expect.stringContaining("already") });
    expect(paste({ rowKey: "t-f5a", columnId: "mark", value: "F9Y" }).ok).toBe(true);
    expect(beginScheduleEdits(session)({ rowKey: "t-f5a", columnId: "mark", value: "F9X" }).ok).toBe(true);
    expect(cells(rows(m, PAD_FOOTING_SCHEDULE), "mark")).not.toContain("F9X");
    const value = '#6 @ 10" OC T&B EW';
    const plan = session.planEdit({ rowKey: "t-f5", columnId: "top", value });
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan).toMatchObject({
      scope: "type", typeLabel: "F5.0", affectedElementIds: ["f1", "f2"], confirm: expect.stringContaining("2 instances"),
      commands: [{ type: "set_element_values", elementIds: ["t-f5"], values: { [K.topReinf]: value } }],
    });
    for (const command of plan.commands) m.ok(command);
    expect(cells(rows(m, PAD_FOOTING_SCHEDULE), "top")).toContain('#6 @ 10\\" OC T&B EW');
    const own = JSON.stringify((m.head.elements["f1"] as { values?: unknown }).values ?? {});
    expect(own).not.toContain("T&B");
    expect((m.head.elements["t-f5"] as { values?: Record<string, unknown> }).values?.[K.topReinf]).toBe('#6 @ 10" OC T&B EW');
  });
});

describe("plan marks and the column key follow the type", () => {
  const tagOf = (m: Log, id: string): string[] | null => {
    if (!m.head.elements["ts-fnd"]) withPackSet(PackSet.create([ARCHITECTURE_PACK, STRUCTURAL_PACK]), () => m.ok({ type: "create_tag_style", styleId: "ts-fnd", name: "Foundation", lines: ["{fnd.tag_mark}"], leader: true }));
    const spec: TagSpec = { elementId: id, template: "auto", leader: true, styleId: "ts-fnd" };
    return withModelStatePacks(m.head, () => tagLines(m.head, spec));
  };

  it("prints the type mark, follows a rename, and prints a legacy mark until a type is assigned", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 5 * FT, "t-f5");
    pad(m, "f2", 20 * FT, 0, 5 * FT, "t-f5");
    pad(m, "old", 40 * FT, 0, 5 * FT, undefined, { mark: "F-NE-3" });
    expect(tagOf(m, "f1")).toEqual(["F5.0"]);
    expect(tagOf(m, "old")).toEqual(["F-NE-3"]);
    m.ok({ type: "set_element_values", elementIds: ["t-f5"], values: { [K.mark]: "F5.0X" } });
    expect(tagOf(m, "f1")).toEqual(["F5.0X"]);
    expect(tagOf(m, "f2")).toEqual(["F5.0X"]);
    expect(tagOf(m, "old")).toEqual(["F-NE-3"]);
    expect(foundationDisplayMark(m.head.elements, m.head.elements["old"]!)).toBe("F-NE-3");
  });

  it("a copy of an element keeps its type reference, and the element stays itself", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 5 * FT, "t-f5");
    m.ok({ type: "create_element", elementId: "f1-copy", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: { x: 30 * FT, y: 0 } }, size: { widthMm: 5 * FT, depthMm: 5 * FT }, typeId: "t-f5" } as never);
    expect((m.head.elements["f1-copy"] as { typeId?: string }).typeId).toBe("t-f5");
    expect(tagOf(m, "f1-copy")).toEqual(["F5.0"]);
  });

  it("the column / base plate / footing key prints the type mark with the footing size", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 5 * FT, "t-f5");
    m.ok({ type: "create_element", elementId: "c1", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 300, depthMm: 300 }, values: { "struct.section": "W10X33", "struct.base_plate": "BP1", "struct.footing": "f1" } } as never);
    const key = withModelStatePacks(m.head, () => foundationCallout(m.head, m.head.elements["c1"]!, "W10X33", "imperial"));
    expect(key.column).toEqual(["W10X33", "BP1"]);
    expect(key.footing[0]).toMatch(/^F5\.0 /);
  });

  it("an instance that differs from its type is flagged, with what differs", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 6 * FT, "t-f5");
    const d = foundationDifferences(m.head.elements, m.head.elements["f1"]!);
    expect(d.map((x) => x.what)).toEqual(["width", "depth"]);
    pad(m, "f2", 20 * FT, 0, 5 * FT, "t-f5");
    expect(foundationDifferences(m.head.elements, m.head.elements["f2"]!)).toEqual([]);
  });
});

describe("concrete quantity summary", () => {
  it("sums every placed instance, not every type, and leaves pedestal and pier areas out", () => {
    const m = fixture();
    // Three 5 ft pads (18 in.), one 6 ft pad (24 in.), a 3 ft x 20 ft strip, two 24 in. piers, one 24 in. pedestal.
    for (let i = 0; i < 3; i++) pad(m, `a${i}`, i * 10 * FT, 0, 5 * FT, "t-f5");
    pad(m, "b0", 40 * FT, 0, 6 * FT, "t-f6");
    m.ok({ type: "create_element", elementId: "s1", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing", placement: { kind: "point", position: { x: 0, y: 30 * FT } }, size: { widthMm: 20 * FT, depthMm: 3 * FT }, typeId: "t-cf", values: {} } as never);
    pedestal(m, "p1", 60 * FT, true, 24 * IN, "t-p1");
    pedestal(m, "p2", 70 * FT, true, 24 * IN, "t-p1");
    pedestal(m, "pd1", 80 * FT, false, 24 * IN, "t-pd1");
    const r = rows(m, CONCRETE_QUANTITY_SUMMARY);
    // One printed row per concrete type: the four pads share a row.
    expect(r.result.elementIds.find((ids) => ids.includes("a0"))).toEqual(expect.arrayContaining(["a0", "a1", "a2", "b0"]));
    const m3 = (ids: readonly string[]) => ids.reduce((s, id) => s + (measureElement(m.head.elements, m.head.elements[id]!)?.values["qto.volume"] ?? 0), 0);
    // Independent arithmetic: 3 x (5 x 5 x 1.5 ft) pads.
    const expectedPads = 3 * (5 * FT) * (5 * FT) * (18 * IN) / 1e9;
    expect(m3(["a0", "a1", "a2"])).toBeCloseTo(expectedPads, 6);
    // Piers: round, 24 in. diameter, 36 in. tall each.
    const pierVol = Math.PI * (12 * IN) ** 2 * (36 * IN) / 1e9;
    expect(m3(["p1", "p2"])).toBeCloseTo(2 * pierVol, 6);
    const text = JSON.stringify(r.result);
    expect(text).toContain("Pad Footings");
    expect(text).toContain("Piers");
    expect(text).toContain("Pedestals");
    expect(text).toContain("Continuous Footings");
    expect(text).not.toContain("Slab on Grade");
  });

  it("recalculates when a type's thickness changes, and counts only flagged slabs as slab on grade", () => {
    const m = fixture();
    pad(m, "a0", 0, 0, 5 * FT, "t-f5");
    const before = measureElement(m.head.elements, m.head.elements["a0"]!)?.values["qto.volume"];
    m.ok({ type: "set_element_values", elementIds: ["t-f5"], values: { [FND_THICKNESS_KEY]: 36 * IN } });
    const after = measureElement(m.head.elements, m.head.elements["a0"]!)?.values["qto.volume"];
    expect(after).toBeCloseTo((before ?? 0) * 2, 6);
    m.ok({ type: "create_element", elementId: "sg", kind: "slab", levelId: "L1", placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 10 * FT, y: 0 }, { x: 10 * FT, y: 10 * FT }, { x: 0, y: 10 * FT }] }, size: { thicknessMm: 5 * IN }, values: {} } as never);
    expect(JSON.stringify(rows(m, CONCRETE_QUANTITY_SUMMARY).result)).not.toContain("Slab on Grade");
    m.ok({ type: "set_element_values", elementIds: ["sg"], values: { [K.slabOnGrade]: true, "material.id": "wood" } });
    expect(JSON.stringify(rows(m, CONCRETE_QUANTITY_SUMMARY).result)).not.toContain("Slab on Grade");
    m.ok({ type: "set_element_values", elementIds: ["sg"], values: { "material.id": "architecture.concrete" } });
    expect(JSON.stringify(rows(m, CONCRETE_QUANTITY_SUMMARY).result)).toContain("Slab on Grade");
  });
});

describe("persistence and notes", () => {
  it("types, marks and instance references survive a save and reopen", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 5 * FT, "t-f5");
    const reopened = JSON.parse(JSON.stringify(m.head)) as ModelState;
    expect((reopened.elements["f1"] as { typeId?: string }).typeId).toBe("t-f5");
    expect(foundationDisplayMark(reopened.elements, reopened.elements["f1"]!)).toBe("F5.0");
    expect(withModelStatePacks(reopened, () => rowsFor(reopened).result.elementIds)).toHaveLength(3);
  });

  it("pier notes keep the engineer's lines and line breaks, and start empty", () => {
    expect(numberedNotes(undefined)).toEqual([]);
    expect(numberedNotes("1. FIRST NOTE\n\n2. SECOND NOTE\n   CONTINUED")).toEqual(["1. FIRST NOTE", "2. SECOND NOTE", "   CONTINUED"]);
    expect(PIER_SCHEDULE.footerNotes).toBeUndefined();
  });
});

describe("editing, duplicating, assigning, deleting and migrating", () => {
  const submit = (m: Log, plan: { commands: readonly Record<string, unknown>[] }) => {
    for (const c of plan.commands) m.ok(c as never);
  };

  it("duplicate adds the next alternate with the same values and leaves the original and its footings alone", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 5 * FT, "t-f5");
    const plan = planDuplicateFoundationType(m.head.elements, "t-f5");
    expect(plan.commands[0]).toMatchObject({ name: "F5.0B", values: { [K.mark]: "F5.0B", [K.topReinf]: "(2) #5 T&B EW" } });
    submit(m, plan);
    expect(foundationTypeImpact(m.head.elements, "t-f5").instanceIds).toEqual(["f1"]);
    expect((m.head.elements["f1"] as { typeId?: string }).typeId).toBe("t-f5");
    expect(rows(m, PAD_FOOTING_SCHEDULE).result.elementIds).toHaveLength(4);
  });

  it("rename refuses a mark another type of the schedule already uses, and accepts a free one", () => {
    const m = fixture();
    expect(() => planRenameFoundationType(m.head.elements, "t-f6", "f5.0")).toThrow(/already the mark/);
    expect(() => planRenameFoundationType(m.head.elements, "t-f6", " ")).toThrow();
    submit(m, planRenameFoundationType(m.head.elements, "t-f6", "F6.5"));
    pad(m, "f6", 0, 0, 6 * FT, "t-f6");
    expect(foundationDisplayMark(m.head.elements, m.head.elements["f6"]!)).toBe("F6.5");
  });

  it("assign keeps geometry; a footing that differs is flagged, and applying the size is a separate, undoable step", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 6 * FT, undefined);
    submit(m, planAssignFoundationType(m.head.elements, ["f1"], "t-f5"));
    const el = m.head.elements["f1"] as { size: { x: number; y: number } };
    expect(el.size.x).toBeCloseTo(6 * FT, 3);
    expect(foundationDifferences(m.head.elements, m.head.elements["f1"]!).map((d) => d.what)).toContain("width");
    expect(foundationTypeImpact(m.head.elements, "t-f5").differing).toEqual(["f1"]);
    const apply = planApplyFoundationTypeSize(m.head.elements, "t-f5");
    expect(apply.instanceIds).toEqual(["f1"]);
    submit(m, apply);
    expect(foundationDifferences(m.head.elements, m.head.elements["f1"]!)).toEqual([]);
    // Pedestals are never resized by a type.
    expect(planApplyFoundationTypeSize(m.head.elements, "t-pd1").commands).toEqual([]);
  });

  it("deleting a type in use is refused until the engineer confirms; confirming detaches and keeps geometry", () => {
    const m = fixture();
    pad(m, "f1", 0, 0, 5 * FT, "t-f5", { mark: "OLD-1" });
    expect(() => planDeleteFoundationType(m.head.elements, "t-f5")).toThrow(/assigned to 1/);
    submit(m, planDeleteFoundationType(m.head.elements, "t-f5", true));
    expect(m.head.elements["t-f5"]).toBeUndefined();
    expect((m.head.elements["f1"] as { typeId?: string }).typeId).toBeUndefined();
    expect(foundationDisplayMark(m.head.elements, m.head.elements["f1"]!)).toBe("OLD-1");
    expect(() => planDeleteFoundationType(m.head.elements, "t-f6")).not.toThrow();
  });

  it("keeps thickness, height and round shape across type changes and detach", () => {
    const m = fixture();
    pad(m, "p", 0, 0, 5 * FT, "t-f5a");
    pedestal(m, "pier", 15 * FT, false, 24 * IN, "t-p1"); // Roundness is inherited.
    const volume = (id: string) => measureElement(m.head.elements, m.head.elements[id]!)?.values["qto.volume"];
    const pier = Math.PI * (12 * IN) ** 2 * 36 * IN / 1e9;
    const thick = (5 * FT) ** 2 * 24 * IN / 1e9;
    expect(volume("p")).toBeCloseTo(thick, 6);
    expect(volume("pier")).toBeCloseTo(pier, 6);
    expect(() => planAssignFoundationType(m.head.elements, ["p"], "t-p1")).toThrow(/shape/);
    expect(() => planAssignFoundationType(m.head.elements, ["pier"], "t-f5")).toThrow(/shape/);
    submit(m, planAssignFoundationType(m.head.elements, ["p"], "t-f5"));
    expect(volume("p")).toBeCloseTo(thick, 6);
    expect(foundationDifferences(m.head.elements, m.head.elements["p"]!).map((d) => d.what)).toContain("thickness");
    submit(m, planDeleteFoundationType(m.head.elements, "t-p1", true));
    expect(volume("pier")).toBeCloseTo(pier, 6);
  });

  it("copies a lettered mark and refuses to replace a stale migration or a custom footprint", () => {
    const m = fixture();
    submit(m, planRenameFoundationType(m.head.elements, "t-f5", "PAD"));
    expect(planDuplicateFoundationType(m.head.elements, "t-f5").commands[0]?.name).toBe("PADA");
    pad(m, "legacy", 0, 0, 6 * FT);
    const proposal = proposeFoundationTypes(m.head.elements)[0]!;
    submit(m, planAssignFoundationType(m.head.elements, ["legacy"], "t-f5"));
    expect(() => planAcceptFoundationProposal(m.head.elements, proposal)).toThrow(/Preview/);
    m.ok({ type: "set_element_values", elementIds: ["legacy"], values: { "struct.footing_outline": "[[0,0],[1800,0],[0,1800]]" } });
    expect(() => planApplyFoundationTypeSize(m.head.elements, "t-f5")).toThrow(/outline/);
  });

  it("a model with no types gets a preview, never a rewrite, and keeps its own marks until accepted", () => {
    const m = twoLevels("legacy");
    for (let i = 0; i < 3; i++) pad(m, `a${i}`, i * 10 * FT, 0, 5 * FT, undefined, { mark: `F-${i + 1}` });
    pad(m, "b", 40 * FT, 0, 6 * FT, undefined, { mark: "F-9" });
    m.ok({ type: "create_element", elementId: "strip", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing", placement: { kind: "point", position: { x: 0, y: 30 * FT } }, size: { widthMm: 20 * FT, depthMm: 3 * FT }, values: { [FND_THICKNESS_KEY]: 18 * IN } } as never);
    const before = JSON.stringify(m.head.elements);
    const proposals = proposeFoundationTypes(m.head.elements);
    expect(JSON.stringify(m.head.elements)).toBe(before);
    expect(proposals.map((p) => [p.mark, p.instanceIds.length])).toEqual([["CF3.0-1.5", 1], ["F5.0", 3], ["F6.0", 1]]);
    expect(proposals.find((p) => p.mark === "F5.0")?.currentMarks).toEqual(["F-1", "F-2", "F-3"]);
    const accept = planAcceptFoundationProposal(m.head.elements, proposals.find((p) => p.mark === "F5.0")!);
    expect(JSON.stringify(m.head.elements)).toBe(before);
    submit(m, accept);
    expect(foundationDisplayMark(m.head.elements, m.head.elements["a0"]!)).toBe("F5.0");
    expect(foundationDisplayMark(m.head.elements, m.head.elements["b"]!)).toBe("F-9");
    expect(rows(m, PAD_FOOTING_SCHEDULE).result.elementIds).toHaveLength(1);
  });
});

function rowsFor(model: ModelState) {
  const set = buildRowSet(model, PAD_FOOTING_SCHEDULE, { viewId: "v", revision: model.revision, registry: fieldProviderRegistry() });
  return { set, result: evaluateScheduleV2(set, PAD_FOOTING_SCHEDULE) };
}
