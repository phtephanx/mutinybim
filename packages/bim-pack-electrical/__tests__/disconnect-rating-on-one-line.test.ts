/**
 * @jest-environment node
 *
 * A disconnect's every-rating callout used to be the mark, the voltage and
 * the enclosure. The switch ampacity and the fuse stayed on the equipment
 * and never reached the one-line. The rating line is the switch, and the
 * fuse when it differs.
 */
import { evaluateDiagram, type ParamDef, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { CONNECTED_LOAD_ONLY, ElectricalLoadEngine, distributionOf, electricalDiagramGraph, oneLineSpecFromModel } from "@permitzip/bim-pack-electrical";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";

const num = (name: string, label: string, unit: "a" | "v"): ParamDef => ({ name, label, kind: "number", unit, min: 0 });
const text = (name: string, label: string): ParamDef => ({ name, label, kind: "text" });

function disconnectType(fused: boolean, amps: number, fuseA: number | null): PartTypeDefinition {
  return {
    familyName: fused ? "Disconnect switch, fused" : "Disconnect switch, non-fused",
    typeName: fused ? `${amps}A, ${fuseA}A fuses` : `${amps}A`,
    category: "electrical_equipment",
    typeParams: [
      num("bus_rating", "Switch rating", "a"),
      num("voltage", "Voltage", "v"),
      { name: "phases", label: "Phases", kind: "choice", choices: ["1", "3"] },
      text("enclosure", "Enclosure"),
      ...(fused ? [num("fuse_rating", "Fuses", "a")] : []),
    ],
    typeValues: { bus_rating: amps, voltage: 480, phases: "3", enclosure: "NEMA 3R", ...(fused && fuseA !== null ? { fuse_rating: fuseA } : {}) },
    instanceParams: [text("panel_name", "Name")],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 300], size: [200, 150, 400] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [200, 150] }],
    tagFields: ["panel_name"],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

function linesOf(graph: ReturnType<typeof electricalDiagramGraph>, id: string): string[] {
  const walk = (nodes: typeof graph.roots): string[] | null => {
    for (const n of nodes) {
      if (n.elementId === id) return n.lines.map((l) => l.text);
      const found = walk(n.children);
      if (found) return found;
    }
    return null;
  };
  return walk(graph.roots) ?? [];
}

function symbolsOf(b: Building): string[] {
  b.ok({ type: "create_view", viewId: "one-line", name: "One-line", viewType: "detail", props: { diagram: { kind: "one_line", hints: {} } } });
  const view = b.el("one-line");
  if (view.kind !== "view") throw new Error("Missing one-line view");
  const drawing = evaluateDiagram(b.head.elements, view, "imperial");
  return drawing?.items.flatMap((item) => item.component ? [item.component.symbolId] : []) ?? [];
}

function place(b: Building, id: string, type: PartTypeDefinition, name: string): void {
  b.ok({ type: "place_part", partId: id, typeId: `t-${id}`, partType: type, levelId: "lvl-1", position: { x: 0, y: 0 }, mark: name, values: { panel_name: name } });
}

describe("a disconnect prints its rating on the one-line", () => {
  it.each([
    [300, "300A MCB", "300A MCB"],
    [400, "300A MAIN BREAKER", "400A, 300A MCB"],
  ] as const)("reports an enclosed breaker on a %i A disconnect", (bus, mains, line) => {
    const b = new Building();
    const base = disconnectType(false, bus, null);
    place(b, "ds", {
      ...base,
      familyName: "Service disconnect - enclosed circuit breaker",
      typeParams: [...base.typeParams, text("mains", "Mains")],
      typeValues: { ...base.typeValues, mains },
    }, "DS-1");
    b.place("p", "panel480", { panel_name: "P" });
    b.ok({ type: "create_service_link", linkId: "f", sourceId: "ds", members: [{ elementId: "p" }] });
    const engine = new ElectricalLoadEngine(CONNECTED_LOAD_ONLY);
    expect(engine.report(b.head, "p")?.supplyFrom?.text).toBe("DS-1 via 300 A breaker");
    const ds = b.el("ds");
    expect(ds.kind === "part" && distributionOf(b.head.elements, ds)).toMatchObject({ ocpdRole: "integral_ocpd", fused: false, mainA: 300 });
    expect(engine.report(b.head, "ds")?.capacity.limits.find((l) => l.kind === "main")?.description).toBe("its 300 A main breaker");
    expect(linesOf(electricalDiagramGraph(b.head.elements), "ds")).toContain(line);
    // The breaker replaces the switch, and the outgoing feeder needs no second breaker.
    expect(symbolsOf(b)).toEqual(["elec_breaker"]);
    expect(oneLineSpecFromModel(b.head).spec?.roots.find((n) => n.name === "DS-1")?.kind).toBe("breaker_disconnect");
  });

  it("uses the installed fuse amperage even when the type also carries a breaker rating", () => {
    const b = new Building();
    const base = disconnectType(true, 100, 30);
    place(b, "ds", {
      ...base,
      typeParams: [...base.typeParams, num("main_breaker", "Breaker", "a")],
      typeValues: { ...base.typeValues, main_breaker: 80 },
    }, "DS-1");
    const ds = b.el("ds");
    expect(ds.kind === "part" && distributionOf(b.head.elements, ds)).toMatchObject({ fused: true, mainA: 30 });
    expect(linesOf(electricalDiagramGraph(b.head.elements), "ds")).toContain("100A, 30A FUSES");
    const engine = new ElectricalLoadEngine(CONNECTED_LOAD_ONLY);
    expect(engine.report(b.head, "ds")?.capacity.limits.find((l) => l.kind === "main")?.amps).toBe(30);
  });

  it("uses the breaker's trip rating for the overload and the nameplate warning", () => {
    const b = new Building();
    const base = disconnectType(false, 60, null);
    place(b, "ds", {
      ...base,
      typeParams: [...base.typeParams, num("main_breaker", "Breaker", "a")],
      typeValues: { ...base.typeValues, main_breaker: 30 },
    }, "DS-1");
    b.place("unit", "mech3", { voltage: 480, load_va: 36_000, mca: 45, mocp: 60 }, "UNIT");
    b.ok({ type: "create_service_link", linkId: "c", sourceId: "ds", members: [{ elementId: "unit" }] });
    const findings = new ElectricalLoadEngine(CONNECTED_LOAD_ONLY).report(b.head, "ds")?.findings ?? [];
    expect(findings.find((f) => f.kind === "circuit_overloaded")?.message).toContain("30 A breaker");
    expect(findings.find((f) => f.kind === "equipment_protection")?.message).toContain("breaker would trip");
  });

  it("prints one fused line when the switch and the fuse are the same", () => {
    const b = new Building();
    place(b, "msd", disconnectType(true, 1200, 1200), "MSD-1");
    expect(linesOf(electricalDiagramGraph(b.head.elements, { detail: "full" }), "msd")).toEqual([
      "MSD-1",
      "1200A FUSED",
      "480Y/277V 3PH 4W",
      "NEMA 3R",
    ]);
  });

  it("prints the switch and a smaller fuse as two ratings", () => {
    const b = new Building();
    place(b, "ds", disconnectType(true, 100, 80), "DS-1");
    expect(symbolsOf(b)).toEqual(["elec_disconnect_fused_end"]);
    expect(linesOf(electricalDiagramGraph(b.head.elements), "ds")).toContain("100A, 80A FUSES");
  });

  it("prints the switch ampacity of a non-fused disconnect", () => {
    const b = new Building();
    place(b, "ds", disconnectType(false, 30, null), "DS-2");
    const lines = linesOf(electricalDiagramGraph(b.head.elements), "ds");
    expect(symbolsOf(b)).toEqual(["elec_disconnect"]);
    expect(lines).toContain("30A");
    expect(lines.some((l) => l.includes("FUSE"))).toBe(false);
  });

  it("keeps the rating when the diagram is schematic", () => {
    const b = new Building();
    place(b, "msd", disconnectType(true, 1200, 1200), "MSD-1");
    expect(linesOf(electricalDiagramGraph(b.head.elements, { detail: "schematic" }), "msd")).toEqual(["MSD-1", "1200A FUSED"]);
  });

  it("leaves a custom equipment label as the engineer wrote it", () => {
    const b = new Building();
    place(b, "msd", disconnectType(true, 1200, 1200), "MSD-1");
    expect(linesOf(electricalDiagramGraph(b.head.elements, { labels: { equipment: ["{name}"] } }), "msd")).toEqual(["MSD-1"]);
  });
});
