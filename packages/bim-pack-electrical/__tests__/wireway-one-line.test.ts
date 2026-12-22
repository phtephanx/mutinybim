/** @jest-environment node */
import { asElementId, builtinPartType, evaluateDiagram, localBounds, noteText, partTypeIssues, resolveConnectors, resolveField, resolveGeometry, resolveSymbol, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { distributionOf, electricalDiagramGraph, oneLineSpecFromModel } from "@permitzip/bim-pack-electrical";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";

function service(familyName: string, explicit?: string, voltage = 480) {
  const b = new Building();
  const base = builtinPartType("builtin:tap-box-1200-480@1")!.definition;
  const cabinet = (familyName: string): PartTypeDefinition => ({
    ...base, familyName, typeName: `${voltage} V`,
    typeParams: base.typeParams.filter((p) => p.name !== "bus_rating"),
    typeValues: { width: 600, height: 600, depth: 250, voltage, phases: "3", enclosure: "NEMA 1" },
    instanceParams: [...base.instanceParams, { kind: "text", name: "one_line_kind", label: "Symbol" }],
  });
  const place = (id: string, type: PartTypeDefinition, x: number, kind?: string) => {
    b.ok({ type: "place_part", partId: id, typeId: "type-" + id, partType: type, levelId: "lvl-1", position: { x, y: 0 },
      values: { panel_name: id, ...(kind ? { one_line_kind: kind } : {}) } });
  };
  place("CT", cabinet("CT cabinet"), 0);
  if (familyName === "Wire trough") {
    const entry = builtinPartType(`builtin:wire-trough-${voltage}@1`);
    if (!entry) throw new Error("Missing wire trough");
    expect(partTypeIssues(entry.definition)).toEqual([]);
    b.ok({ type: "place_part", partId: "WW", typeId: entry.id, partType: entry.definition, levelId: "lvl-1", position: { x: 1000, y: 0 }, values: { panel_name: "WW" } });
  } else place("WW", familyName === "Tap box" ? base : cabinet(familyName), 1000, explicit);
  for (const [i, id] of ["D1", "D2"].entries()) place(id, cabinet("Enclosed circuit breaker disconnect"), 2000 + i * 1000);
  for (const [sourceId, elementId] of [["CT", "WW"], ["WW", "D1"], ["WW", "D2"]] as const) {
    b.ok({ type: "create_service_link", linkId: "to-" + elementId, sourceId, members: [{ elementId }] });
  }
  b.valid();
  return b;
}

it.each([["Wireway", ""], ["Wireway", "equipment"], ["Tap box", ""]])("recognizes %s (%s) as a passive enclosure", (family, explicit) => {
  const model = service(family, explicit).head;
  const tap = electricalDiagramGraph(model.elements).roots[0]?.children[0];
  expect(tap).toMatchObject({ kind: "tap_box", labelKind: "equipment", children: [
    { id: "D1", feed: { device: "none" } }, { id: "D2", feed: { device: "none" } },
  ] });
  expect(oneLineSpecFromModel(model).kindsFromNames).toContainEqual({ name: "WW", kind: "tap_box" });
});

it.each(["vertical", "horizontal"] as const)("draws two separate wireway leads and no bus or breakers (%s)", (orientation) => {
  const model = service("Wireway").head;
  const items = evaluateDiagram(model.elements, {
    id: asElementId("sld"), props: { diagram: { kind: "one_line", hints: { utility: false, orientation } } },
  }, "imperial")!.items;
  expect(items.flatMap((item) => item.component ? [item.component.symbolId] : [])).toEqual([
    "elec_ct_cabinet", "elec_equipment", "elec_disconnect", "elec_disconnect",
  ]);
  expect(items.some((item) => ["wide", "heavy"].includes(item.lineStyle?.weight ?? ""))).toBe(false);
  const taps = items.filter((item) => item.shape === "polyline" && item.lineStyle?.weight === "thin");
  expect(taps).toHaveLength(2);
  expect(taps[0]!.points[0]).not.toEqual(taps[1]!.points[0]);
  for (const tap of taps) expect(items.some((item) => item.shape === "line" && item.points[0]?.x === tap.points.at(-1)?.x && item.points[0]?.y === tap.points.at(-1)?.y)).toBe(true);
});

it("keeps an explicit switchboard symbol and its bus", () => {
  const model = service("Wireway", "switchboard").head;
  expect(oneLineSpecFromModel(model).kindsFromNames).toContainEqual({ name: "WW", kind: "switchboard" });
  const board = electricalDiagramGraph(model.elements).roots[0]?.children[0];
  expect(board).toMatchObject({ kind: "switchboard", labelKind: "bus" });
  const drawing = evaluateDiagram(model.elements, { id: asElementId("control"), props: { diagram: { kind: "one_line" } } }, "imperial");
  expect(drawing?.items.some((item) => item.lineStyle?.weight === "heavy")).toBe(true);
});

it("updates the live one-line from plan names without turning the wireway into a panel", () => {
  const b = service("Wireway", "equipment");
  b.ok({ type: "create_view", viewId: "live", name: "Service", viewType: "detail", props: { diagram: { kind: "one_line", hints: { utility: false } } } });
  const view = b.el("live");
  if (view.kind !== "view") throw new Error("Missing live one-line");
  const read = () => evaluateDiagram(b.head.elements, view, "imperial")!;
  const before = read();
  const names = { CT: "CT-A", WW: "WIREWAY-A", D1: "CB-A", D2: "CB-B" };
  for (const [id, panel_name] of Object.entries(names)) {
    expect(before.boxes).toContainEqual(expect.objectContaining({ elementId: id, name: id }));
    b.ok({ type: "set_parameters", id, scope: "instance", values: { panel_name } });
  }
  const after = read();
  expect(after.equipment).toEqual(before.equipment);
  for (const [id, name] of Object.entries(names)) {
    expect(resolveField(b.head.elements, id, "name").text).toBe(name);
    expect(after.boxes).toContainEqual(expect.objectContaining({ elementId: id, name }));
    expect(after.texts.find((t) => t.elementId === id)?.text).toContain(name);
  }
  expect(after.items.some((item) => item.lineStyle?.weight === "heavy")).toBe(false);
  expect(electricalDiagramGraph(b.head.elements).roots[0]?.children[0]?.kind).toBe("tap_box");
});

it.each([208, 480])("resizes and renames a native %i V wire trough across plan, body and live labels", (voltage) => {
  const b = service("Wire trough", undefined, voltage);
  const read = () => evaluateDiagram(b.head.elements, {
    id: asElementId("sld"), props: { diagram: { kind: "one_line", hints: { utility: false } } },
  }, "imperial")!;
  const before = read();
  expect(before.items.flatMap((item) => item.note ? [noteText(item.note.paragraphs)] : []).join("\n")).toContain('48" X 8" X 8"');
  const links = ["WW", "D1", "D2"].map((id) => b.el("to-" + id));
  b.ok({ type: "set_parameters", id: "WW", scope: "instance", values: { panel_name: "TROUGH-B" } });
  b.ok({ type: "set_parameters", id: "WW", scope: "type", values: { width: 1524, height: 254, depth: 127 } });
  b.valid();
  const part = b.el("WW");
  if (part.kind !== "part") throw new Error("Missing wire trough");
  const type = b.el(part.typeId);
  if (type.kind !== "part_type") throw new Error("Missing wire trough type");
  expect(localBounds(resolveGeometry(type.definition, part.values))).toMatchObject({ min: [-762, 0, 0], max: [762, 127, 254] });
  expect(resolveSymbol(type.definition, part.values)[0]).toMatchObject({ kind: "rect", size: { x: 1524, y: 127 } });
  expect(resolveConnectors(type.definition, part.values)).toMatchObject([{ id: "line", poles: 3, voltage, position: [0, 63.5, 254] }]);
  expect(distributionOf(b.head.elements, part)).toMatchObject({ name: "TROUGH-B", kind: "tap_box", busA: null, mainA: null, spaces: null, ocpdRole: "passthrough" });
  expect(["WW", "D1", "D2"].map((id) => b.el("to-" + id))).toEqual(links);
  const after = read();
  expect(after.equipment).toEqual(before.equipment);
  expect(after.items.flatMap((item) => item.note ? [noteText(item.note.paragraphs)] : []).join("\n")).toContain('TROUGH-B\n60" X 10" X 5"');
  expect(after.items.some((item) => item.lineStyle?.weight === "heavy")).toBe(false);
  expect(resolveField(b.head.elements, "CT", "wireway_size").text).toBe("");
});

it("honors a custom equipment label on an existing generic wireway in metric units", () => {
  const b = service("Service wireway", "equipment");
  const drawing = evaluateDiagram(b.head.elements, {
    id: asElementId("sld"), props: { diagram: { kind: "one_line", hints: { labels: { equipment: ["{name}", "SIZE {wireway_size}"] } } } },
  }, "metric")!;
  expect(drawing.items.flatMap((item) => item.note ? [noteText(item.note.paragraphs)] : []).join("\n")).toContain("SIZE 600 MM X 600 MM X 250 MM");
});

it("draws only the two enclosed breakers downstream of a wire trough", () => {
  const b = service("Wire trough");
  for (const id of ["D1", "D2"]) {
    b.ok({ type: "set_parameters", id, scope: "type", values: { mains: "100A MCB" } });
    b.ok({ type: "edit_service_link", linkId: "to-" + id, electrical: { ratingA: 100 } });
    expect(oneLineSpecFromModel(b.head).kindsFromNames).toContainEqual({ name: id, kind: "breaker_disconnect" });
  }
  const drawing = evaluateDiagram(b.head.elements, {
    id: asElementId("sld"), props: { diagram: { kind: "one_line", hints: { utility: false } } },
  }, "imperial")!;
  expect(drawing.items.flatMap((item) => item.component ? [item.component.symbolId] : [])).toEqual([
    "elec_ct_cabinet", "elec_equipment", "elec_breaker", "elec_breaker",
  ]);
  expect(drawing.items.filter((item) => item.note && noteText(item.note.paragraphs).includes("100A MCB"))).toHaveLength(2);
});

it("retains a native trough's passive role after its family and type names change", () => {
  const b = service("Wire trough");
  const part = b.el("WW");
  if (part.kind !== "part") throw new Error("Missing wire trough");
  const type = b.el(part.typeId);
  if (type.kind !== "part_type") throw new Error("Missing wire trough type");
  const renamed = { ...type, definition: { ...type.definition, familyName: "Service gallery", typeName: "Above meter" } };
  const elements = { ...b.head.elements, [type.id]: renamed };
  expect(distributionOf(elements, part)).toMatchObject({ kind: "tap_box", ocpdRole: "passthrough", spaces: null });
  expect(resolveField(elements, "WW", "wireway_size").text).toBe(resolveField(b.head.elements, "WW", "wireway_size").text);
  expect(electricalDiagramGraph(elements).roots[0]?.children[0]?.kind).toBe("tap_box");
  expect(oneLineSpecFromModel({ ...b.head, elements }).kindsFromNames).toContainEqual({ name: "WW", kind: "tap_box" });
});
