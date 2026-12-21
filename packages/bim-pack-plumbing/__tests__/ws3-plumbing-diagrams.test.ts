/**
 * @jest-environment node
 *
 * WS-3 (#207): Dedicated ASPE Fuel Gas Riser, Water Riser DHWR / Expansion &
 * Buffer Tanks / Backflow Taxonomy, Multi-Drain & Multi-Stack DWV Riser with
 * Semantic Fixture Classification, and Labeled / Rotated Isometrics with Floor Datums.
 */
import {
  asElementId,
  diagramBoxesFor,
  evaluateDiagram,
  type DiagramEvaluation,
  type DiagramHints,
  type DiagramNode,
  type DiagramPipe,
  type DrawingItem,
  type OneLineItem,
  type PartTypeDefinition,
  type RiserLevel,
  type ViewElement,
} from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import {
  classifyPlumbingDevice,
  classifyPlumbingFixture,
  hasMergedDwvRoots,
  isFuelGasKind,
  layoutDwvRiser,
  layoutGasRiser,
  layoutPipingIsometric,
  layoutPipingRiser,
  layoutWaterRiser,
  plumbingDiagramGraph,
  setPlumbingNodeMeta,
} from "../src";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import { buildSampleMarketGas } from "../../bim-kernel/__tests__/fixtures/sample-market-gas";
import { stackRisers } from "../../bim-kernel/__tests__/fixtures/stack-risers";

const FT = 304.8;
const IN = 25.4;

const LEVELS_3: readonly RiserLevel[] = [
  { id: asElementId("lvl-3"), name: "Level 3", elevationMm: 24 * FT },
  { id: asElementId("lvl-2"), name: "Level 2", elevationMm: 12 * FT },
  { id: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 },
];

const LEVELS_1: readonly RiserLevel[] = [{ id: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 }];

function itemTexts(items: readonly OneLineItem[]): string[] {
  return items.flatMap((i) => (i.shape === "text" ? i.lines.map((l) => l.text) : []));
}

function evalTexts(ev: DiagramEvaluation | null): string[] {
  return (ev?.items ?? []).flatMap((i: DrawingItem) =>
    i.shape === "text" ? (i.note?.paragraphs ?? []).map((p) => p.runs.map((r) => r.text).join("")) : [],
  );
}

function makeNode(
  id: string,
  service: string,
  role: NonNullable<DiagramNode["role"]>,
  name: string,
  lines: DiagramNode["lines"],
  opts: Partial<DiagramNode> = {},
): DiagramNode {
  return {
    id,
    elementId: asElementId(opts.elementId ?? id),
    kind: "equipment",
    labelKind: "equipment",
    name,
    lines,
    levelId: opts.levelId ?? "lvl-1",
    service,
    role,
    at: opts.at ?? { x: 0, y: 0, z: 0 },
    ...(opts.feed ? { feed: opts.feed } : {}),
    children: opts.children ?? [],
  };
}

function makePartType(
  familyName: string,
  category: PartTypeDefinition["category"],
  connectors: PartTypeDefinition["connectors"],
  typeValues: Record<string, number | string> = {},
): PartTypeDefinition {
  const typeParams: PartTypeDefinition["typeParams"] = Object.keys(typeValues).map((k) => ({
    name: k,
    label: k,
    kind: typeof typeValues[k] === "number" ? ("number" as const) : ("text" as const),
    ...(typeof typeValues[k] === "number" ? { unit: "none" as const } : {}),
  }));
  return {
    familyName,
    typeName: "Test",
    category,
    typeParams,
    typeValues,
    instanceParams: [],
    connectors,
    geometry: [{ kind: "box", center: [0, 0, 100], size: [200, 200, 200] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [200, 200] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

// ---------------------------------------------------------------------------
// 1. Dedicated ASPE Fuel Gas Riser Layout
// ---------------------------------------------------------------------------

describe("WS-3.1 Dedicated ASPE Fuel Gas Riser", () => {
  it("dispatches natural_gas and propane roots to layoutGasRiser with ASPE meter, regulators (inlet->outlet, MBH, VL/VTO), SOV, drip legs, CFH & pressure zones", () => {
    expect(isFuelGasKind("natural_gas")).toBe(true);
    expect(isFuelGasKind("propane")).toBe(true);
    expect(isFuelGasKind("domestic_cold_water")).toBe(false);

    // Sample Market Gas model has 2 psi propane -> AR-DOAS, AR-GWH, LR-1 (2 psi -> 11 in. w.c.) -> K07/K08/K09
    const m = buildSampleMarketGas();
    const view: ViewElement = {
      id: asElementId("v-gas-ws3"),
      version: 0,
      authoredRev: {},
      kind: "view",
      name: "Gas Riser",
      viewType: "detail",
      cropMin: { x: 0, y: 0 },
      cropMax: { x: 1000, y: 1000 },
      props: { diagram: { kind: "plumbing_riser", hints: { systemKinds: ["natural_gas"] } } },
    };
    const ev = evaluateDiagram(m.elements, view, "imperial");
    expect(ev).not.toBeNull();
    const words = evalTexts(ev);

    // ASPE Gas Meter circle ('M'), fuel, inlet pressure, total MBH & total CFH
    expect(words).toContain("M");
    expect(words).toContain("PROPANE, 2 PSI, 1,024.41 MBH TOTAL");
    expect(words.some((w) => /CFH TOTAL$/.test(w))).toBe(true);

    // Line & Appliance Regulators with inlet -> outlet pressure transition, MBH, and VENT indicator (replaced opaque VL)
    expect(words.some((w) => w.includes("2 PSI → 11 IN. W.C."))).toBe(true);
    expect(words.some((w) => w.includes("VENT"))).toBe(true);

    // Pressure-zone banners for both 2 PSI and 11 IN. W.C. zones
    expect(words).toContain("2 PSI ZONE");
    expect(words).toContain("11 IN. W.C. ZONE");

    // Per-piece SIZE, LF, and CFH callouts
    expect(words.some((w) => /^\d+ LF$/.test(w))).toBe(true);
    expect(words.some((w) => /CFH$/.test(w) && !w.includes("TOTAL"))).toBe(true);

    // Interactive selection preserved for pipes and regulators/appliances
    expect(diagramBoxesFor(ev!, ["main-s1"]).length).toBeGreaterThan(0);
    expect(ev!.boxes.some((b) => b.elementId === "LR-1")).toBe(true);
    expect(ev!.boxes.some((b) => b.elementId === "k08")).toBe(true);
  });

  it("renders VTO vent-to-outdoors dashed vent line, SOV bowties, DRIP legs, multi-floor stack & preserves ranges/entries", () => {
    const sov1 = setPlumbingNodeMeta(
      makeNode("sov-1", "natural_gas", "device", "Gas cock", [{ text: "GAS COCK" }], {
        feed: { linkId: asElementId("seg-drop-1"), device: "none", label: '¾"', lengthFt: 6, load: "150 MBH", elementIds: [asElementId("seg-drop-1")] },
      }),
      { deviceKind: "shutoff_valve" },
    );
    const drip1 = setPlumbingNodeMeta(
      makeNode("drip-1", "natural_gas", "device", "Drip leg", [{ text: "DRIP LEG" }], {
        feed: { linkId: asElementId("seg-drop-1b"), device: "none", label: '¾"', lengthFt: 2, load: "150 MBH", elementIds: [asElementId("seg-drop-1b")] },
      }),
      { deviceKind: "drip_leg" },
    );
    const boiler = makeNode("b-1", "natural_gas", "terminal", "B-1", [{ text: "B-1", bold: true }, { text: "150 MBH" }], {
      feed: { linkId: asElementId("seg-drop-1c"), device: "none", label: '¾"', lengthFt: 4, load: "150 MBH", elementIds: [asElementId("seg-drop-1c")] },
    });
    const regVto = setPlumbingNodeMeta(
      makeNode("reg-vto", "natural_gas", "device", "LR-VTO", [{ text: "LR-VTO", bold: true }, { text: "7 IN. W.C., 100 MBH" }], {
        feed: { linkId: asElementId("seg-main-2"), device: "none", label: '1"', lengthFt: 30, load: "100 MBH", elementIds: [asElementId("seg-main-2")] },
      }),
      {
        deviceKind: "gas_regulator",
        gasRegulator: { role: "line", inletInWc: 55.4, inletLabel: "2 psi", outletInWc: 7, outletLabel: "7 in. w.c.", loadMbh: 100, vent: "vent_to_outdoors", capacityMbh: 500 },
      },
    );
    const rtuL2 = makeNode("rtu-1", "natural_gas", "terminal", "RTU-1", [{ text: "RTU-1", bold: true }, { text: "100 MBH" }], {
      levelId: "lvl-2",
      at: { x: 1000, y: 0, z: 12 * FT },
      feed: { linkId: asElementId("seg-l2"), device: "none", label: '¾"', lengthFt: 25, load: "100 MBH", elementIds: [asElementId("seg-l2")] },
    });
    const dropBranch = makeNode("br-1", "natural_gas", "branch", "Tee", [], {
      feed: { linkId: asElementId("seg-main-1"), device: "none", label: '1¼"', lengthFt: 20, load: "250 MBH", elementIds: [asElementId("seg-main-1")] },
      children: [sov1, drip1, boiler],
    });
    const root = setPlumbingNodeMeta(
      makeNode("gm-1", "natural_gas", "source", "GM-1", [{ text: "GM-1", bold: true }, { text: "NATURAL GAS" }, { text: "NATURAL GAS, 2 PSI, 250 MBH TOTAL" }], {
        children: [dropBranch, regVto, rtuL2],
      }),
      {
        deviceKind: "gas_meter",
        gasSource: { fuel: "natural", heatingValueBtuPerCf: 1000, inletInWc: 55.4, inletLabel: "2 psi", totalMbh: 250, totalCfh: 250 },
      },
    );

    const layout = layoutPipingRiser([root], LEVELS_3);
    const words = itemTexts(layout.items);
    expect(words).toContain("M");
    expect(words).toContain("SOV");
    expect(words).toContain("DRIP");
    expect(words).toContain("VTO");
    expect(words).toContain("2 PSI → 7 IN. W.C.");
    expect(words).toContain("250 CFH TOTAL");
    expect(words).toContain("100 MBH · VTO");
    expect(words).toContain("B-1");
    expect(words).toContain("RTU-1");
    expect(words).toContain("7 IN. W.C. ZONE");
    // VTO dashed vent line exists on reg-vto
    expect(layout.items.some((it) => it.shape === "line" && it.nodeId === "reg-vto" && it.dashed === true)).toBe(true);
    // Multi-floor: RTU-1 on Level 2 is drawn above B-1 on Level 1
    const yB1 = layout.nodes.find((n) => n.id === "b-1")!.center.y;
    const yRtu = layout.nodes.find((n) => n.id === "rtu-1")!.center.y;
    expect(yRtu).toBeGreaterThan(yB1);
    // Interactive ranges, entries, and pipes populated
    expect(layout.ranges?.["sov-1"]).toBeDefined();
    expect(layout.ranges?.["drip-1"]).toBeDefined();
    expect(layout.ranges?.["reg-vto"]).toBeDefined();
    expect(layout.entries?.["b-1"]).toBeDefined();
    expect(Object.keys(layout.pipes).length).toBeGreaterThanOrEqual(4);
    // Direct layoutGasRiser matches dispatch
    expect(layoutGasRiser([root], LEVELS_3).items.length).toBe(layout.items.length);
  });
});

// ---------------------------------------------------------------------------
// 2. Water Riser Upgrades: DHWR, Expansion/Buffer Tanks, Backflow Taxonomy
// ---------------------------------------------------------------------------

describe("WS-3.2 Water Riser: DHWR, Expansion/Buffer Tanks & Backflow Taxonomy", () => {
  it("pairs a pump-rooted return with its actual heater regardless of root order or repeated marks", () => {
    const supply = (id: string, ...heaterIds: string[]) =>
      makeNode(id, "domestic_cold_water", "source", "CW", [], {
        children: heaterIds.map((heater) => makeNode(heater, "domestic_cold_water", "terminal", "WH-1", [], {
          children: [makeNode(`${heater}-hot`, "domestic_hot_water", "terminal", "LAV", [])],
        })),
      });
    const loop = makeNode("pump", "domestic_hot_water_return", "source", "RP-1", [], {
      children: [makeNode("return-end", "domestic_hot_water_return", "terminal", "WH-1", [], { elementId: asElementId("actual") })],
    });
    const other = supply("unrelated", "other");
    const fed = supply("supply", "earlier", "actual");
    for (const roots of [[other, fed, loop], [loop, fed, other]]) {
      const layout = layoutWaterRiser(roots, LEVELS_1);
      const dot = layout.items.find((i) => i.nodeId === "hwr-wh-dot");
      if (dot?.shape !== "polyline") throw new Error("Missing return connection");
      const target = layout.nodes.find((n) => n.id === "actual")!;
      expect(Math.abs(dot.points[0]!.x - target.center.x)).toBeLessThan(10);
      expect(layout.items.filter((i) => i.nodeId === "hwr-tap")).toHaveLength(1);
    }
    // A missing heater, an ambiguous supply, or multiple loops: never invent a connection.
    for (const roots of [[other, loop], [fed, supply("duplicate", "actual"), loop], [fed, loop, { ...loop, id: "pump-2" }]]) {
      const layout = layoutWaterRiser(roots, LEVELS_1);
      expect(layout.items.some((i) => i.nodeId === "hwr-wh-dot" || i.nodeId === "hwr-tap")).toBe(false);
      expect(layout.nodes.some((n) => n.id === "pump")).toBe(true);
    }
  });

  it("renders distinct DHWR line with recirc pump, check valve, balancing valve, return chevrons, and HWR legend", () => {
    const lavHw = makeNode("lav-1-hw", "domestic_hot_water", "terminal", "L-1", [{ text: "L-1", bold: true }, { text: "1.5 WFU" }], {
      elementId: asElementId("lav-1"),
      levelId: "lvl-2",
      at: { x: 2000, y: 0, z: 12 * FT },
      feed: { linkId: asElementId("hw-l2"), device: "none", label: '¾"', load: "1.5 WFU", elementIds: [asElementId("hw-l2")] },
    });
    const lavCw = makeNode("lav-1-cw", "domestic_cold_water", "terminal", "L-1", [{ text: "L-1", bold: true }, { text: "1.5 WFU" }], {
      elementId: asElementId("lav-1"),
      levelId: "lvl-2",
      at: { x: 2000, y: 0, z: 12 * FT },
      feed: { linkId: asElementId("cw-l2"), device: "none", label: '¾"', load: "1.5 WFU", elementIds: [asElementId("cw-l2")] },
    });
    const bv = setPlumbingNodeMeta(
      makeNode("bv-1", "domestic_hot_water_return", "device", "BV-1", [{ text: "BV-1", bold: true }], {
        feed: { linkId: asElementId("hwr-s1"), device: "none", label: '¾"', load: "2 GPM", elementIds: [asElementId("hwr-s1")] },
      }),
      { deviceKind: "balancing_valve" },
    );
    const cv = setPlumbingNodeMeta(
      makeNode("cv-1", "domestic_hot_water_return", "device", "CV-1", [{ text: "CV-1", bold: true }], {
        feed: { linkId: asElementId("hwr-s2"), device: "none", label: '¾"', load: "2 GPM", elementIds: [asElementId("hwr-s2")] },
      }),
      { deviceKind: "check_valve" },
    );
    const rp = setPlumbingNodeMeta(
      makeNode("rp-1", "domestic_hot_water_return", "device", "RP-1", [{ text: "RP-1", bold: true }], {
        feed: { linkId: asElementId("hwr-s3"), device: "none", label: '¾"', load: "2 GPM", elementIds: [asElementId("hwr-s3")] },
      }),
      { deviceKind: "recirc_pump" },
    );
    const wh = setPlumbingNodeMeta(
      makeNode("wh-1", "domestic_cold_water", "terminal", "WH-1", [{ text: "WH-1", bold: true }], {
        feed: { linkId: asElementId("cw-wh"), device: "none", label: '1¼"', elementIds: [asElementId("cw-wh")] },
        children: [lavHw, bv, cv, rp],
      }),
      { deviceKind: "water_heater", fixtureClass: "water_heater" },
    );
    const root = makeNode("wm-1", "domestic_cold_water", "source", "WM-1", [{ text: "WM-1", bold: true }, { text: "DOMESTIC WATER" }], {
      children: [wh, lavCw],
    });

    const layout = layoutWaterRiser([root], LEVELS_3);
    const words = itemTexts(layout.items);

    // Distinct HWR labels, devices, and legend
    expect(words).toContain("HOT WATER RETURN (HWR)");
    expect(words.some((w) => w.includes('¾" HWR') && w.includes("2 GPM"))).toBe(true);
    expect(words).toContain("RP-1");
    expect(words).toContain("CV-1");
    expect(words).toContain("BV-1");

    // Distinct line weight/pattern: CW solid medium, HW dashed medium, HWR dashed thin
    const pipeLines = layout.items.filter((it): it is Extract<OneLineItem, { shape: "line" }> => it.shape === "line" && it.nodeId.startsWith("pipe:"));
    expect(pipeLines.some((l) => !l.dashed && l.weight === "medium")).toBe(true); // CW
    expect(pipeLines.some((l) => l.dashed === true && l.weight === "medium")).toBe(true); // HW
    expect(pipeLines.some((l) => l.dashed === true && l.weight === "thin")).toBe(true); // DHWR

    // All three HWR loop devices are interactive nodes with ranges
    expect(layout.nodes.some((n) => n.id === "rp-1")).toBe(true);
    expect(layout.nodes.some((n) => n.id === "cv-1")).toBe(true);
    expect(layout.nodes.some((n) => n.id === "bv-1")).toBe(true);
    expect(layout.ranges?.["rp-1"]).toBeDefined();
    expect(layout.ranges?.["cv-1"]).toBeDefined();
    expect(layout.ranges?.["bv-1"]).toBeDefined();
  });

  it("renders Expansion Tank (ET-1) and Buffer Tank (BT-1) off CW/HW headers with zero pipe gaps", () => {
    const et = setPlumbingNodeMeta(
      makeNode("et-1", "domestic_cold_water", "terminal", "ET-1", [{ text: "ET-1", bold: true }], {
        feed: { linkId: asElementId("cw-et"), device: "none", label: '¾"', elementIds: [asElementId("cw-et")] },
      }),
      { deviceKind: "expansion_tank", fixtureClass: "expansion_tank" },
    );
    const bt = setPlumbingNodeMeta(
      makeNode("bt-1", "domestic_hot_water", "terminal", "BT-1", [{ text: "BT-1", bold: true }, { text: "80 GAL" }], {
        feed: { linkId: asElementId("hw-bt"), device: "none", label: '1½"', elementIds: [asElementId("hw-bt")] },
      }),
      { deviceKind: "buffer_tank", fixtureClass: "buffer_tank" },
    );
    const lavHw = makeNode("lav-hw", "domestic_hot_water", "terminal", "L-1", [{ text: "L-1", bold: true }, { text: "1.5 WFU" }], {
      elementId: asElementId("lav-1"),
      feed: { linkId: asElementId("hw-l1"), device: "none", label: '½"', load: "1.5 WFU", elementIds: [asElementId("hw-l1")] },
    });
    const wh = setPlumbingNodeMeta(
      makeNode("wh-1", "domestic_cold_water", "terminal", "WH-1", [{ text: "WH-1", bold: true }], {
        feed: { linkId: asElementId("cw-wh"), device: "none", label: '1½"', elementIds: [asElementId("cw-wh")] },
        children: [bt, lavHw],
      }),
      { deviceKind: "water_heater", fixtureClass: "water_heater" },
    );
    const root = makeNode("wm-1", "domestic_cold_water", "source", "WM-1", [{ text: "WM-1", bold: true }], {
      children: [wh, et],
    });

    const layout = layoutWaterRiser([root], LEVELS_1);
    const words = itemTexts(layout.items);
    expect(words).toContain("ET-1");
    expect(words).toContain("BT-1");

    // Verify ET-1 has its dashed bladder curve and a continuous vertical drop pipe touching its top dome (zero gap!)
    const etBladder = layout.items.find((it) => it.shape === "polyline" && it.nodeId === "et-1" && it.dashed === true);
    expect(etBladder).toBeDefined();
    const etShell = layout.items.find((it) => it.shape === "polyline" && it.nodeId === "et-1" && it.closed === true && it.points.length === 8);
    expect(etShell && etShell.shape === "polyline").toBe(true);
    if (etShell && etShell.shape === "polyline") {
      const tankTopY = Math.max(...etShell.points.map((p) => p.y));
      const etPipe = layout.items.find(
        (it) => it.shape === "line" && it.nodeId.startsWith("pipe:et-1:") && Math.abs(it.points[0].x - it.points[1].x) < 0.05,
      );
      expect(etPipe && etPipe.shape === "line").toBe(true);
      if (etPipe && etPipe.shape === "line") {
        const pipeBottomY = Math.min(etPipe.points[0].y, etPipe.points[1].y);
        expect(Math.abs(pipeBottomY - tankTopY)).toBeLessThan(0.05);
      }
    }

    // Verify BT-1 vertical HW drop pipe lands flush on BT-1 top dome (zero gap!)
    const btShell = layout.items.find((it) => it.shape === "polyline" && it.nodeId === "bt-1" && it.closed === true && it.points.length === 8);
    expect(btShell && btShell.shape === "polyline").toBe(true);
    if (btShell && btShell.shape === "polyline") {
      const btTopY = Math.max(...btShell.points.map((p) => p.y));
      const btPipe = layout.items.find(
        (it) => it.shape === "line" && it.nodeId.startsWith("pipe:bt-1:") && Math.abs(it.points[0].x - it.points[1].x) < 0.05,
      );
      expect(btPipe && btPipe.shape === "line").toBe(true);
      if (btPipe && btPipe.shape === "line") {
        const pipeBottomY = Math.min(btPipe.points[0].y, btPipe.points[1].y);
        expect(Math.abs(pipeBottomY - btTopY)).toBeLessThan(0.05);
      }
    }
  });

  it("renders distinct ASPE symbols for full backflow taxonomy (RPZ, DCVA, PVB, AVB, Air Gap) and PRV via semantic metadata and name fallback", () => {
    const devSpec: Array<{ id: string; name: string; metaKind?: Parameters<typeof setPlumbingNodeMeta>[1]["deviceKind"] }> = [
      // Semantic metadata overrides generic mark "BFP-1"
      { id: "dev-rpz", name: "BFP-1", metaKind: "rpz" },
      { id: "dev-dcva", name: "BFP-2", metaKind: "dcva" },
      { id: "dev-pvb", name: "BFP-3", metaKind: "pvb" },
      { id: "dev-avb", name: "AVB-1" }, // name fallback
      { id: "dev-ag", name: "AG-1", metaKind: "air_gap" },
      { id: "dev-prv", name: "PRV-1" }, // name fallback
    ];

    const devices = devSpec.map((d) => {
      const n = makeNode(d.id, "domestic_cold_water", "device", d.name, [{ text: d.name, bold: true }], {
        feed: { linkId: asElementId(`seg-${d.id}`), device: "none", label: '2"', elementIds: [asElementId(`seg-${d.id}`)] },
      });
      return d.metaKind ? setPlumbingNodeMeta(n, { deviceKind: d.metaKind }) : n;
    });
    expect(classifyPlumbingDevice(devices[0]!)).toBe("rpz");
    expect(classifyPlumbingDevice(devices[1]!)).toBe("dcva");
    expect(classifyPlumbingDevice(devices[2]!)).toBe("pvb");
    expect(classifyPlumbingDevice(devices[3]!)).toBe("avb");
    expect(classifyPlumbingDevice(devices[4]!)).toBe("air_gap");
    expect(classifyPlumbingDevice(devices[5]!)).toBe("prv");

    const fix = makeNode("hb-1", "domestic_cold_water", "terminal", "HB-1", [{ text: "HB-1", bold: true }, { text: "2.5 WFU" }], {
      feed: { linkId: asElementId("seg-hb"), device: "none", label: '¾"', load: "2.5 WFU", elementIds: [asElementId("seg-hb")] },
    });
    const root = makeNode("wm-1", "domestic_cold_water", "source", "WM-1", [{ text: "WM-1", bold: true }], {
      children: [...devices, fix],
    });

    const layout = layoutWaterRiser([root], LEVELS_1);
    const itemsOf = (id: string) => layout.items.filter((it) => it.nodeId === id);

    // RPZ has 2 closed check triangles + vertical relief drop + relief funnel polyline (>= 4 geometry items)
    expect(itemsOf("dev-rpz").filter((i) => i.shape !== "text").length).toBeGreaterThanOrEqual(4);
    // DCVA has 2 closed check triangles + end bar (NO relief drop below y - 2.4)
    const dcvaGeom = itemsOf("dev-dcva").filter((i) => i.shape !== "text");
    expect(dcvaGeom.filter((i) => i.shape === "polyline" && i.closed === true).length).toBe(2);
    // PVB has isolation ticks + vertical stem + umbrella hood (>= 5 geometry items)
    expect(itemsOf("dev-pvb").filter((i) => i.shape !== "text").length).toBeGreaterThanOrEqual(5);
    // AVB has compact hood over neck (3 geometry items)
    expect(itemsOf("dev-avb").filter((i) => i.shape !== "text").length).toBe(3);
    // Air Gap has nozzle + separate open receptor funnel below (4 geometry items)
    expect(itemsOf("dev-ag").filter((i) => i.shape !== "text").length).toBe(4);
    // PRV has bowtie + stem + domed spring bonnet (4 geometry items)
    expect(itemsOf("dev-prv").filter((i) => i.shape !== "text").length).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// 3. DWV Riser Upgrades: Multi-Drain, Multi-Stack, Semantic Classification
// ---------------------------------------------------------------------------

describe("WS-3.3 DWV Riser: Multi-Drain, Multi-Stack & Semantic Fixture Classification", () => {
  it("renders Sanitary + Grease Waste (heavy + GI) + Storm (roof drain) together without dropping secondary drainage roots", () => {
    const wc = setPlumbingNodeMeta(
      makeNode("wc-1", "sanitary", "terminal", "P01-1", [{ text: "P01-1", bold: true }, { text: "4 DFU" }], {
        elementId: asElementId("fix-wc"),
        feed: { linkId: asElementId("san-1"), device: "none", label: '4"', load: "4 DFU", slope: '1/8"/FT', elementIds: [asElementId("san-1")] },
      }),
      { fixtureClass: "water_closet" },
    );
    const lav = setPlumbingNodeMeta(
      makeNode("lav-1", "sanitary", "terminal", "P02-1", [{ text: "P02-1", bold: true }, { text: "1 DFU" }], {
        elementId: asElementId("fix-lav"),
        feed: { linkId: asElementId("san-2"), device: "none", label: '2"', load: "1 DFU", slope: '1/4"/FT', elementIds: [asElementId("san-2")] },
      }),
      { fixtureClass: "lavatory" },
    );
    const sanRoot = makeNode("root:san", "sanitary", "source", "TO SEWER", [{ text: "SANITARY", bold: true }, { text: "TO SEWER" }], {
      children: [wc, lav],
    });
    const ventLav = makeNode("v-lav", "vent", "terminal", "P02-1", [{ text: "P02-1", bold: true }], {
      elementId: asElementId("fix-lav"),
      feed: { linkId: asElementId("vent-1"), device: "none", label: '2"', elementIds: [asElementId("vent-1")] },
    });
    const ventRoot = makeNode("root:vent", "vent", "source", "THRU ROOF", [{ text: "VENT", bold: true }, { text: "THRU ROOF" }], {
      children: [ventLav],
    });

    const sk3 = setPlumbingNodeMeta(
      makeNode("sk-3", "grease_waste", "terminal", "K-3C", [{ text: "K-3C", bold: true }, { text: "4 DFU" }], {
        elementId: asElementId("fix-sk3"),
        feed: { linkId: asElementId("gw-1"), device: "none", label: '3"', load: "4 DFU", slope: '1/4"/FT', elementIds: [asElementId("gw-1")] },
      }),
      { fixtureClass: "sink" },
    );
    const giRoot = setPlumbingNodeMeta(
      makeNode("gi-1", "grease_waste", "source", "GI-1", [{ text: "GREASE WASTE", bold: true }, { text: "GI-1" }], {
        children: [sk3],
      }),
      { deviceKind: "grease_interceptor" },
    );

    const rd1 = setPlumbingNodeMeta(
      makeNode("rd-1", "storm", "terminal", "RD-1", [{ text: "RD-1", bold: true }, { text: "45 GPM" }], {
        elementId: asElementId("fix-rd1"),
        levelId: "lvl-3",
        at: { x: 0, y: 0, z: 24 * FT },
        feed: { linkId: asElementId("st-1"), device: "none", label: '4"', load: "45 GPM", elementIds: [asElementId("st-1")] },
      }),
      { fixtureClass: "roof_drain" },
    );
    const stormRoot = makeNode("root:storm", "storm", "source", "TO STORM", [{ text: "STORM", bold: true }, { text: "TO STORM" }], {
      children: [rd1],
    });

    const roots = [sanRoot, ventRoot, giRoot, stormRoot];
    expect(hasMergedDwvRoots(roots)).toBe(true);

    const layout = layoutPipingRiser(roots, LEVELS_3);
    const words = itemTexts(layout.items);

    // ALL THREE drainage systems rendered cleanly (none dropped!)
    expect(words).toContain("P01-1");
    expect(words).toContain("P02-1");
    expect(words).toContain("K-3C");
    expect(words).toContain("GI-1");
    expect(words).toContain("RD-1");
    expect(words).toContain("TO SEWER");
    expect(words).toContain("TO STORM");
    expect(words.some((w) => w.includes("TO SEWER VIA GI-1"))).toBe(true);

    // Legend includes all three drainage systems + Vent
    expect(words).toContain("SANITARY DRAIN (SAN)");
    expect(words).toContain("GREASE WASTE (GW)");
    expect(words).toContain("STORM DRAIN (ST)");
    expect(words).toContain("SANITARY VENT (V)");

    // Grease Waste uses heavy lineweight
    const gwLines = layout.items.filter((it): it is Extract<OneLineItem, { shape: "line" }> => it.shape === "line" && it.nodeId.includes("gi-1:main"));
    expect(gwLines.some((l) => l.weight === "heavy")).toBe(true);

    // Semantic fixture classification sorted P01-1 (water_closet) LEFT of P02-1 (lavatory) AND triggered IPC 912 wet-vent note even without /^WC/i or /^LAV/i marks!
    const xWc = layout.nodes.find((n) => n.id === "wc-1")!.center.x;
    const xLav = layout.nodes.find((n) => n.id === "lav-1")!.center.x;
    expect(xWc).toBeLessThan(xLav);
    expect(words.some((w) => w.includes("P01-1 HORIZONTALLY WET-VENTED VIA LAVATORY DRAINS PER IPC 912"))).toBe(true);
  });

  it("supports multi-stack / multi-wing shafts (West Wing S-1/V-1 + East Wing S-2/V-2 at separate horizontal X zones)", () => {
    const mkFix = (id: string, mark: string, lvl: "lvl-1" | "lvl-2" | "lvl-3", z: number, x: number, cls: "water_closet" | "lavatory") =>
      setPlumbingNodeMeta(
        makeNode(id, "sanitary", "terminal", mark, [{ text: mark, bold: true }, { text: cls === "water_closet" ? "4 DFU" : "1 DFU" }], {
          elementId: asElementId(id),
          levelId: lvl,
          at: { x, y: 0, z },
          feed: { linkId: asElementId(`seg-${id}`), device: "none", label: cls === "water_closet" ? '3"' : '2"', load: cls === "water_closet" ? "4 DFU" : "1 DFU", slope: '1/8"/FT', elementIds: [asElementId(`seg-${id}`)] },
        }),
        { fixtureClass: cls },
      );

    // West Wing (x = 0): L1 + L2 + L3 branch into Stack S-1
    const westBranch = makeNode("br-west", "sanitary", "branch", "West Stack", [], {
      levelId: "lvl-1",
      at: { x: 0, y: 0, z: 0 },
      feed: { linkId: asElementId("bd-west"), device: "none", label: '4"', load: "15 DFU", slope: '1/8"/FT', elementIds: [asElementId("bd-west")] },
      children: [
        mkFix("w-wc-1", "WC-W1", "lvl-1", 0, 0, "water_closet"),
        mkFix("w-lav-1", "L-W1", "lvl-1", 0, 1000, "lavatory"),
        mkFix("w-wc-2", "WC-W2", "lvl-2", 12 * FT, 0, "water_closet"),
        mkFix("w-lav-2", "L-W2", "lvl-2", 12 * FT, 1000, "lavatory"),
        mkFix("w-wc-3", "WC-W3", "lvl-3", 24 * FT, 0, "water_closet"),
      ],
    });

    // East Wing (x = 20m): L1 + L2 + L3 branch into Stack S-2
    const eastBranch = makeNode("br-east", "sanitary", "branch", "East Stack", [], {
      levelId: "lvl-1",
      at: { x: 20_000, y: 0, z: 0 },
      feed: { linkId: asElementId("bd-east"), device: "none", label: '4"', load: "15 DFU", slope: '1/8"/FT', elementIds: [asElementId("bd-east")] },
      children: [
        mkFix("e-wc-1", "WC-E1", "lvl-1", 0, 20_000, "water_closet"),
        mkFix("e-lav-1", "L-E1", "lvl-1", 0, 21_000, "lavatory"),
        mkFix("e-wc-2", "WC-E2", "lvl-2", 12 * FT, 20_000, "water_closet"),
        mkFix("e-lav-2", "L-E2", "lvl-2", 12 * FT, 21_000, "lavatory"),
        mkFix("e-wc-3", "WC-E3", "lvl-3", 24 * FT, 20_000, "water_closet"),
      ],
    });

    const sanRoot = makeNode("root:san-multi", "sanitary", "source", "TO SEWER", [{ text: "SANITARY", bold: true }, { text: "TO SEWER" }], {
      children: [westBranch, eastBranch],
    });
    const ventRoot = makeNode("root:vent-multi", "vent", "source", "VTR-1", [{ text: "VENT", bold: true }, { text: "THRU ROOF" }], {
      levelId: "lvl-3",
      at: { x: 0, y: 0, z: 24 * FT },
      children: [
        makeNode("vw1", "vent", "terminal", "L-W1", [{ text: "L-W1" }], { elementId: asElementId("w-lav-1"), levelId: "lvl-1", at: { x: 1000, y: 0, z: 0 }, feed: { linkId: asElementId("v-w1"), device: "none", label: '2"', elementIds: [asElementId("v-w1")] } }),
        makeNode("vw2", "vent", "terminal", "L-W2", [{ text: "L-W2" }], { elementId: asElementId("w-lav-2"), levelId: "lvl-2", at: { x: 1000, y: 0, z: 12 * FT }, feed: { linkId: asElementId("v-w2"), device: "none", label: '2"', elementIds: [asElementId("v-w2")] } }),
        makeNode("ve1", "vent", "terminal", "L-E1", [{ text: "L-E1" }], { elementId: asElementId("e-lav-1"), levelId: "lvl-1", at: { x: 21_000, y: 0, z: 0 }, feed: { linkId: asElementId("v-e1"), device: "none", label: '2"', elementIds: [asElementId("v-e1")] } }),
        makeNode("ve2", "vent", "terminal", "L-E2", [{ text: "L-E2" }], { elementId: asElementId("e-lav-2"), levelId: "lvl-2", at: { x: 21_000, y: 0, z: 12 * FT }, feed: { linkId: asElementId("v-e2"), device: "none", label: '2"', elementIds: [asElementId("v-e2")] } }),
      ],
    });

    const layout = layoutDwvRiser([sanRoot, ventRoot], LEVELS_3);
    const words = itemTexts(layout.items);

    // Both stacks S-1 and S-2 AND both vent stacks V-1 and V-2 labeled
    expect(words).toContain("S-1");
    expect(words).toContain("S-2");
    expect(words).toContain("V-1");
    expect(words).toContain("V-2");

    // Two distinct vertical soil stack lines at strictly separated X positions
    const s1Line = layout.items.find((it) => it.shape === "line" && it.nodeId.startsWith("pipe:root:san-multi:stack:1:"));
    const s2Line = layout.items.find((it) => it.shape === "line" && it.nodeId.startsWith("pipe:root:san-multi:stack:2:"));
    expect(s1Line && s1Line.shape === "line").toBe(true);
    expect(s2Line && s2Line.shape === "line").toBe(true);
    if (s1Line && s1Line.shape === "line" && s2Line && s2Line.shape === "line") {
      expect(s2Line.points[0].x - s1Line.points[0].x).toBeGreaterThan(40);
    }

    // Two distinct vertical vent stack lines at strictly separated X positions
    const v1Line = layout.items.find((it) => it.shape === "line" && it.nodeId.startsWith("pipe:root:san-multi:vstack:1:"));
    const v2Line = layout.items.find((it) => it.shape === "line" && it.nodeId.startsWith("pipe:root:san-multi:vstack:2:"));
    expect(v1Line && v1Line.shape === "line").toBe(true);
    expect(v2Line && v2Line.shape === "line").toBe(true);
    if (v1Line && v1Line.shape === "line" && v2Line && v2Line.shape === "line") {
      expect(v2Line.points[0].x - v1Line.points[0].x).toBeGreaterThan(40);
    }
  });

  it("propagates semantic fixture & device metadata from PartTypeDefinition through plumbingDiagramGraph", () => {
    const b = new Building();
    const wcType = makePartType(
      "Water closet, flushometer",
      "plumbing_fixture",
      [{ id: "w", label: "Waste", domain: "pipe", systemKind: "sanitary", position: [0, 0, 0], direction: [1, 0, 0], shape: "none", flow: 4 }],
      { default_connection_type: "WC-FV" },
    );
    const rpzType = makePartType(
      "Backflow preventer, reduced pressure zone",
      "pipe_accessory",
      [
        { id: "in", label: "In", domain: "pipe", systemKind: "domestic_cold_water", position: [-100, 0, 0], direction: [-1, 0, 0], shape: "none", flowDirection: "in" },
        { id: "out", label: "Out", domain: "pipe", systemKind: "domestic_cold_water", position: [100, 0, 0], direction: [1, 0, 0], shape: "none", flowDirection: "out" },
      ],
      { default_connection_type: "RPZ" },
    );
    b.ok({ type: "place_part", partId: "p-wc", typeId: "t-wc", partType: wcType, levelId: "lvl-1", position: { x: 0, y: 0 }, mark: "FIX-99" });
    b.ok({ type: "route_run", idPrefix: "san", levelId: "lvl-1", domain: "pipe", size: { shape: "pipe", nominalMm: 4 * IN, material: "pvc" }, system: { id: "sys-san", kind: "sanitary", name: "Sanitary" }, points: [{ x: 10 * FT, y: 0 }], from: { kind: "part", partId: "p-wc", connectorId: "w" } });
    b.ok({ type: "place_part", partId: "p-rpz", typeId: "t-rpz", partType: rpzType, levelId: "lvl-1", position: { x: 5 * FT, y: 10 * FT }, mark: "DEV-77" });
    b.ok({ type: "route_run", idPrefix: "cw-in", levelId: "lvl-1", domain: "pipe", size: { shape: "pipe", nominalMm: 2 * IN, material: "copper" }, system: { id: "sys-cw", kind: "domestic_cold_water", name: "Cold Water" }, points: [{ x: 0, y: 10 * FT }], from: { kind: "part", partId: "p-rpz", connectorId: "in" } });
    b.ok({ type: "route_run", idPrefix: "cw-out", levelId: "lvl-1", domain: "pipe", size: { shape: "pipe", nominalMm: 2 * IN, material: "copper" }, system: { id: "sys-cw", kind: "domestic_cold_water", name: "Cold Water" }, points: [{ x: 12 * FT, y: 10 * FT }], from: { kind: "part", partId: "p-rpz", connectorId: "out" } });

    const graph = plumbingDiagramGraph(b.head.elements, { systemKinds: ["sanitary", "domestic_cold_water"] });
    const allNodes: DiagramNode[] = [];
    const walk = (n: DiagramNode) => {
      allNodes.push(n);
      for (const c of n.children) walk(c);
    };
    for (const r of graph.roots) walk(r);

    const wcNode = allNodes.find((n) => n.elementId === "p-wc");
    const rpzNode = allNodes.find((n) => n.elementId === "p-rpz");
    expect(wcNode).toBeDefined();
    expect(rpzNode).toBeDefined();
    // Despite non-standard marks ("FIX-99", "DEV-77"), semantic metadata classifies them accurately!
    expect(classifyPlumbingFixture(wcNode!)).toBe("water_closet");
    expect(classifyPlumbingDevice(rpzNode!)).toBe("rpz");
  });
});

// ---------------------------------------------------------------------------
// 4. Isometric Layout Upgrades: Inline Device Labels, Azimuths & Floor Datums
// ---------------------------------------------------------------------------

describe("WS-3.4 Isometric Layout: Labeled Devices, Configurable Azimuths & Floor Datums", () => {
  it("labels inline devices (meter, RPZ, gas regulator, SOV, cleanout) with thin leaders when displaced, while leaving anonymous reducers unlabeled", () => {
    const meter = setPlumbingNodeMeta(
      makeNode("mtr-1", "domestic_cold_water", "device", "MTR-1", [{ text: "MTR-1", bold: true }], { at: { x: 0, y: 0, z: 3 * FT } }),
      { deviceKind: "water_meter" },
    );
    const rpz = setPlumbingNodeMeta(
      makeNode("rpz-1", "domestic_cold_water", "device", "RPZ-1", [{ text: "RPZ-1", bold: true }], { at: { x: 2 * FT, y: 0, z: 3 * FT } }),
      { deviceKind: "rpz" },
    );
    const reg = setPlumbingNodeMeta(
      makeNode("lr-1", "natural_gas", "device", "LR-1", [{ text: "LR-1", bold: true }], { at: { x: 2 * FT, y: 0, z: 3 * FT + 100 } }),
      { deviceKind: "gas_regulator" },
    );
    const sov = setPlumbingNodeMeta(
      makeNode("sov-1", "domestic_cold_water", "device", "Ball valve, full port", [{ text: "BALL VALVE, FULL PORT" }], { at: { x: 6 * FT, y: 0, z: 3 * FT } }),
      { deviceKind: "shutoff_valve" },
    );
    const co = setPlumbingNodeMeta(
      makeNode("co-1", "sanitary", "device", "Cleanout (wye + plug)", [{ text: "CLEANOUT (WYE + PLUG)" }], { at: { x: 10 * FT, y: 0, z: 0 } }),
      { deviceKind: "cleanout" },
    );
    const reducer = makeNode("red-1", "domestic_cold_water", "device", "Reducer", [], { at: { x: 8 * FT, y: 0, z: 3 * FT } });
    const root = makeNode("src-1", "domestic_cold_water", "source", "SERVICE", [{ text: "SERVICE", bold: true }], {
      at: { x: -2 * FT, y: 0, z: 3 * FT },
      children: [meter, rpz, reg, sov, reducer, co],
    });
    const pipes: DiagramPipe[] = [
      { elementId: asElementId("p-1"), systemKind: "domestic_cold_water", a: { x: -2 * FT, y: 0, z: 3 * FT }, b: { x: 10 * FT, y: 0, z: 3 * FT } },
    ];

    const iso = layoutPipingIsometric([root], pipes);
    const words = itemTexts(iso.items);

    expect(words).toContain("MTR-1");
    expect(words).toContain("RPZ-1");
    expect(words).toContain("LR-1");
    expect(words).toContain("SOV");
    expect(words).toContain("CO");
    expect(words).not.toContain("REDUCER");

    // Because rpz-1 and lr-1 sit nearly co-located, placeLabel displaces the second label and emits a thin leader line!
    const hasDisplacedLeader = iso.items.some((it) => it.shape === "line" && it.weight === "thin" && (it.nodeId === "lr-1" || it.nodeId === "rpz-1"));
    expect(hasDisplacedLeader).toBe(true);
  });

  it("supports all four viewing azimuths (sw, se, nw, ne) with vertical stacks preserved and optional floor datum lines via hints", () => {
    const s = stackRisers();
    const makeIsoView = (id: string, hints: Record<string, unknown>): ViewElement => ({
      id: asElementId(id),
      version: 0,
      authoredRev: {},
      kind: "view",
      name: `Iso ${id}`,
      viewType: "detail",
      cropMin: { x: 0, y: 0 },
      cropMax: { x: 1000, y: 1000 },
      props: { diagram: { kind: "plumbing_isometric", hints: hints as DiagramHints } },
    });

    const swEv = evaluateDiagram(s.head.elements, makeIsoView("v-iso-sw", { azimuth: "sw" }), "imperial")!;
    const seEv = evaluateDiagram(s.head.elements, makeIsoView("v-iso-se", { azimuth: "se" }), "imperial")!;
    const nwEv = evaluateDiagram(s.head.elements, makeIsoView("v-iso-nw", { azimuth: "nw" }), "imperial")!;
    const neEv = evaluateDiagram(s.head.elements, makeIsoView("v-iso-ne", { azimuth: "ne" }), "imperial")!;

    // All four azimuths render valid piping AND produce distinct projected coordinates for non-origin fixtures
    const boxPos = (ev: DiagramEvaluation, id: string) => {
      const b = ev.boxes.find((x) => x.elementId === id && !x.pipe);
      if (!b) throw new Error(`missing box ${id}`);
      return `${Math.round(b.min.x)},${Math.round(b.min.y)}`;
    };
    const positions = new Set([boxPos(swEv, "san-wc-3-1"), boxPos(seEv, "san-wc-3-1"), boxPos(nwEv, "san-wc-3-1"), boxPos(neEv, "san-wc-3-1")]);
    expect(positions.size).toBe(4);

    // Vertical riser stays strictly vertical in EVERY azimuth
    for (const ev of [swEv, seEv, nwEv, neEv]) {
      const riser = ev.boxes.find((x) => x.pipe && x.elementId === "cw-s1");
      expect(riser && Math.abs(riser.max.x - riser.min.x)).toBeLessThan(3);
      // Cleanout inline device CO is now labeled on the isometric!
      expect(evalTexts(ev)).toContain("CO");
    }

    // Optional light floor datum reference lines & elevations
    const datumEv = evaluateDiagram(s.head.elements, makeIsoView("v-iso-datums", { azimuth: "se", showFloorDatums: true }), "imperial")!;
    const datumWords = evalTexts(datumEv);
    expect(datumWords.some((w) => w.includes("LEVEL 1") && w.includes("0'-0\""))).toBe(true);
    expect(datumWords.some((w) => w.includes("LEVEL 2") && w.includes("12'-0\""))).toBe(true);
    expect(datumWords.some((w) => w.includes("LEVEL 3") && w.includes("24'-0\""))).toBe(true);
    // Floor datum lines are light dashed lines ordered strictly upward (L3 > L2 > L1)
    const datumLines = datumEv.items.filter(
      (i) => i.shape === "line" && i.lineStyle?.weight === "thin" && i.lineStyle?.pattern === "dashed" && Math.abs(i.points[0]!.y - i.points[1]!.y) < 0.05,
    );
    expect(datumLines.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps WH-1 CW/HW/HWR, RPZ-1, MTR-1, and RP-1 pipes cleanly attached on drag and inserts crossing breaks, tap dots, spaced HWR arrows, and RPZ relief drain", () => {
    const mtr = makeNode("mtr-1", "domestic_cold_water", "device", "MTR-1", [{ text: "MTR-1", bold: true }], {
      feed: { linkId: asElementId("s-mtr"), device: "none", label: '2"', elementIds: [asElementId("s-mtr")] },
    });
    const rpz = setPlumbingNodeMeta(
      makeNode("rpz-1", "domestic_cold_water", "device", "RPZ-1", [{ text: "RPZ-1", bold: true }], {
        feed: { linkId: asElementId("s-rpz"), device: "none", label: '2"', elementIds: [asElementId("s-rpz")] },
      }),
      { deviceKind: "rpz" },
    );
    const l1Cw = makeNode("lav-1", "domestic_cold_water", "terminal", "L-1", [{ text: "L-1", bold: true }, { text: "1 WFU" }], {
      elementId: asElementId("lav-1"),
      feed: { linkId: asElementId("s-l1-cw"), device: "none", label: '½"', load: "1 WFU", elementIds: [asElementId("s-l1-cw")] },
    });
    const l1Hw = makeNode("lav-1:hw", "domestic_hot_water", "terminal", "L-1", [{ text: "L-1", bold: true }, { text: "1 WFU" }], {
      elementId: asElementId("lav-1"),
      feed: { linkId: asElementId("s-l1-hw"), device: "none", label: '½"', load: "1 WFU", elementIds: [asElementId("s-l1-hw")] },
    });
    const wc1Cw = makeNode("wc-1", "domestic_cold_water", "terminal", "WC-1", [{ text: "WC-1", bold: true }, { text: "10 WFU" }], {
      elementId: asElementId("wc-1"),
      feed: { linkId: asElementId("s-wc1"), device: "none", label: '1"', load: "10 WFU", elementIds: [asElementId("s-wc1")] },
    });
    const rp1 = setPlumbingNodeMeta(
      makeNode("rp-1", "domestic_hot_water_return", "device", "RP-1", [{ text: "RP-1", bold: true }], {
        feed: { linkId: asElementId("s-hwr"), device: "none", label: '¾"', elementIds: [asElementId("s-hwr")] },
      }),
      { deviceKind: "recirc_pump" },
    );
    const wh1 = makeNode("wh-1", "domestic_cold_water", "terminal", "WH-1", [{ text: "WH-1", bold: true }], {
      elementId: asElementId("wh-1"),
      feed: { linkId: asElementId("s-wh-cw"), device: "none", label: '1¼"', elementIds: [asElementId("s-wh-cw")] },
      children: [l1Hw, rp1],
    });
    const root = makeNode("dcw-src", "domestic_cold_water", "source", "CW ENTRY", [{ text: "CW ENTRY", bold: true }], {
      children: [mtr, rpz, wh1, wc1Cw, l1Cw],
    });

    // Base layout: verify RPZ relief-valve drain funnel, solid HWR tap dot, crossing break on WC-1 CW drop crossing HW header, and pipe-anchored leaders
    const base = layoutWaterRiser([root], LEVELS_1);
    const rpzGeom = base.items.filter((i) => i.nodeId === "rpz-1" && i.shape !== "text");
    expect(rpzGeom.length).toBeGreaterThanOrEqual(6); // 2 check triangles + relief stem + nozzle bar + air-gap funnel + drain tailpiece
    const hwrTapDot = base.items.find((i) => i.nodeId === "hwr-tap" && i.shape === "polyline" && i.closed && i.weight === "heavy");
    expect(hwrTapDot).toBeDefined();

    // Horizontal dashed HW header crosses solid CW drop to WC-1 -> dashed HW breaks cleanly with ~1.8 mm gap around solid CW drop!
    const hwHdrPieces = base.items.filter((i) => i.shape === "line" && i.nodeId.startsWith("pipe:hw-hdr:") && Math.abs(i.points[0].y - i.points[1].y) < 0.05);
    expect(hwHdrPieces.length).toBeGreaterThanOrEqual(2);

    // Every pipe label nodeId anchors directly onto an existing drawn pipe segment's nodeId!
    const drawnPipeIds = new Set(base.items.filter((i) => i.shape === "line" && i.nodeId.startsWith("pipe:")).map((i) => i.nodeId));
    const pipeLabels = base.items.filter((i) => i.shape === "text" && i.nodeId.includes(":lbl:"));
    expect(pipeLabels.length).toBeGreaterThan(0);
    for (const lbl of pipeLabels) {
      const targetId = lbl.nodeId.replace(/:lbl:\d+$/, "");
      expect(drawnPipeIds.has(targetId)).toBe(true);
    }

    // Drag WH-1 (+20 mm right, -10 mm down), RPZ-1 (+5 mm right, +8 mm up), and RP-1 (-6 mm left, -7 mm down)
    const dragged = layoutWaterRiser([root], LEVELS_1, {
      pins: {
        "wh-1": { dx: 20, dy: -10 },
        "rpz-1": { dx: 5, dy: 8 },
        "rp-1": { dx: -6, dy: -7 },
      },
    });
    const whBase = base.nodes.find((n) => n.id === "wh-1")!;
    const whHwPipes = dragged.items.filter(
      (i): i is Extract<typeof i, { shape: "line" }> => i.shape === "line" && i.nodeId.startsWith("pipe:wh-1:hw:"),
    );
    expect(whHwPipes.length).toBeGreaterThanOrEqual(1);
    // HW vertical outlet pipe moved +20 mm right with WH-1 (NOT frozen at old X!)
    expect(Math.abs(whHwPipes[0]!.points[0].x - (whBase.center.x + 20 + 2.8))).toBeLessThan(0.2);
    // HWR tie-in line touches moved WH-1 right side (x = whBase.center.x + 20 + 6, y moved -10 mm)
    const hwrWhLines = dragged.items.filter(
      (i): i is Extract<typeof i, { shape: "line" }> => i.shape === "line" && i.nodeId.startsWith("pipe:hwr-wh:"),
    );
    expect(hwrWhLines.some((l) => Math.abs(l.points[1].x - (whBase.center.x + 20 + 6)) < 0.25)).toBe(true);
    // Pinned nodes omit ranges so evaluate.ts does not double-shift or emit detached dogleg stubs
    expect(dragged.ranges?.["wh-1"]).toBeUndefined();
    expect(dragged.ranges?.["rpz-1"]).toBeUndefined();
    expect(dragged.ranges?.["rp-1"]).toBeUndefined();
  });

  it("recomputes DWV riser upper branch & wye sweep cleanly when WC-3 is dragged with zero orphaned elbow stubs", () => {
    const wc3 = makeNode("wc-3", "sanitary", "terminal", "WC-3", [{ text: "WC-3", bold: true }, { text: "4 DFU" }], {
      levelId: asElementId("L2"),
      at: { x: 0, y: 0, z: 3658 },
      feed: { linkId: asElementId("s-wc3"), device: "none", label: '3"', load: "4 DFU", elementIds: [asElementId("s-wc3")] },
    });
    const wc4 = makeNode("wc-4", "sanitary", "terminal", "WC-4", [{ text: "WC-4", bold: true }, { text: "4 DFU" }], {
      levelId: asElementId("L2"),
      at: { x: 1000, y: 0, z: 3658 },
      feed: { linkId: asElementId("s-wc4"), device: "none", label: '3"', load: "4 DFU", elementIds: [asElementId("s-wc4")] },
    });
    const l2Branch = makeNode("br-l2", "sanitary", "branch", "L2 Branch", [], {
      levelId: asElementId("L2"),
      at: { x: 0, y: 0, z: 3658 },
      feed: { linkId: asElementId("s-br2"), device: "none", label: '3"', load: "8 DFU", slope: '1/4"/ft', elementIds: [asElementId("s-br2")] },
      children: [wc3, wc4],
    });
    const sanRoot = makeNode("san-out", "sanitary", "source", "SANITARY", [{ text: "SANITARY", bold: true }], {
      levelId: asElementId("L1"),
      children: [l2Branch],
    });

    const twoLevels: RiserLevel[] = [
      { id: asElementId("L2"), name: "Level 2", elevationMm: 3658 },
      { id: asElementId("L1"), name: "Level 1", elevationMm: 0 },
    ];
    const base = layoutDwvRiser([sanRoot], twoLevels);
    const wc3Base = base.nodes.find((n) => n.id === "wc-3")!;
    const dragged = layoutDwvRiser([sanRoot], twoLevels, { pins: { "wc-3": { dx: -18, dy: 6 } } });

    const movedX = wc3Base.center.x - 18;
    // Upper horizontal sanitary branch extends left to cover moved WC-3 X cleanly
    const l2Horiz = dragged.items.find(
      (i) => i.shape === "line" && i.nodeId.includes(":br:0:0:") && Math.abs(i.points[0].y - i.points[1].y) < 0.05,
    );
    expect(l2Horiz && l2Horiz.shape === "line").toBe(true);
    if (l2Horiz && l2Horiz.shape === "line") {
      const branchY = l2Horiz.points[0].y;
      expect(Math.min(l2Horiz.points[0].x, l2Horiz.points[1].x)).toBeLessThanOrEqual(movedX + 0.2);
      // WC-3 vertical gravity drop lands straight on branchY at movedX!
      const drop = dragged.items.find(
        (i) => i.shape === "line" && i.nodeId.startsWith("pipe:wc-3:") && Math.abs(i.points[0].x - movedX) < 0.2,
      );
      expect(drop && drop.shape === "line").toBe(true);
      if (drop && drop.shape === "line") {
        expect(Math.min(drop.points[0].y, drop.points[1].y)).toBeCloseTo(branchY, 1);
      }
      // 45° wye sweep sits directly on the horizontal branch (NOT floating detached above it!)
      const wye = dragged.items.find((i) => i.shape === "line" && i.nodeId === "wc-3" && Math.abs(i.points[0].x - i.points[1].x) > 1);
      expect(wye && wye.shape === "line").toBe(true);
      if (wye && wye.shape === "line") {
        expect(Math.min(wye.points[0].y, wye.points[1].y)).toBeCloseTo(branchY, 1);
      }
    }
    expect(dragged.ranges?.["wc-3"]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 7. WS-8 Batch 2: Showcase Gas, Water & DWV Riser Overhaul Regression Suite
// ---------------------------------------------------------------------------

describe("WS-8 Batch 2 Showcase Riser Overhaul (Gas, Water & DWV)", () => {
  function showcaseLevels(els: ReturnType<typeof createShowcaseDemoModel>["elements"]): RiserLevel[] {
    return Object.values(els)
      .filter((e): e is Extract<typeof e, { kind: "level" }> => e.kind === "level")
      .map((l) => ({ id: l.id, name: l.name, elevationMm: l.elevationMm, buildingStory: l.buildingStory }))
      .sort((a, b) => b.elevationMm - a.elevationMm);
  }

  function textBBox(item: Extract<OneLineItem, { shape: "text" }>): { minX: number; maxX: number; minY: number; maxY: number } {
    const lineCount = item.lines.reduce((acc, l) => {
      const charsPerLine = Math.max(4, Math.floor((item.widthMm || 20) / 1.92));
      return acc + Math.max(1, Math.ceil(l.text.length / charsPerLine));
    }, 0);
    const maxChars = item.lines.reduce((m, l) => Math.max(m, l.text.length), 1);
    const w = Math.min(item.widthMm, maxChars * 1.92 + 1.5);
    const h = lineCount * 3.8;
    const minX = item.align === "center" ? item.at.x + (item.widthMm - w) / 2 : item.at.x;
    return { minX, maxX: minX + w, minY: item.at.y - h, maxY: item.at.y };
  }

  function boxesOverlap(
    a: { minX: number; maxX: number; minY: number; maxY: number },
    b: { minX: number; maxX: number; minY: number; maxY: number },
  ): boolean {
    return a.minX < b.maxX - 0.4 && a.maxX > b.minX + 0.4 && a.minY < b.maxY - 0.4 && a.maxY > b.minY + 0.4;
  }

  it("Showcase Gas Riser: GR-1 on main header (not Roof), zero overlapping labels, zero pipes crossing RTU-1 box, zero datum collisions, zero floating stubs", () => {
    const m = createShowcaseDemoModel();
    const levels = showcaseLevels(m.elements);
    const graph = plumbingDiagramGraph(m.elements, { systemKinds: ["natural_gas"] });
    const layout = layoutGasRiser(graph.roots, levels);

    // Ceiling datum omitted; real story + roof datums present
    const allTexts = itemTexts(layout.items);
    expect(allTexts).not.toContain("L1 CEILING");
    expect(allTexts).toContain("LEVEL 1");
    expect(allTexts).toContain("ROOF");

    // GR-1 sits horizontally inline on the main header elevation with GM-1 (NOT jumped up to Roof!)
    const gm1 = layout.nodes.find((n) => n.name === "GM-1");
    const gr1 = layout.nodes.find((n) => n.name === "GR-1");
    const rtu1 = layout.nodes.find((n) => n.name === "RTU-1");
    expect(gm1).toBeDefined();
    expect(gr1).toBeDefined();
    expect(rtu1).toBeDefined();
    expect(Math.abs(gr1!.center.y - gm1!.center.y)).toBeLessThan(1.0);
    expect(gr1!.center.x).toBeGreaterThan(gm1!.center.x);
    expect(rtu1!.center.y).toBeGreaterThan(gr1!.center.y + 35);

    // Every text item has tight widthMm <= 48
    const textItems = layout.items.filter((i): i is Extract<OneLineItem, { shape: "text" }> => i.shape === "text");
    for (const t of textItems) {
      expect(t.widthMm).toBeLessThanOrEqual(48);
    }

    // Zero overlapping text boxes across the entire Gas riser
    const bboxes = textItems.map((t) => ({ id: t.nodeId, text: t.lines.map((l) => l.text).join(" / "), box: textBBox(t) }));
    const overlaps: string[] = [];
    for (let i = 0; i < bboxes.length; i++) {
      for (let j = i + 1; j < bboxes.length; j++) {
        // Skip checking M inside meter circle vs non-overlapping or identical nodeId symbol internals
        if (bboxes[i]!.id === bboxes[j]!.id) continue;
        if (boxesOverlap(bboxes[i]!.box, bboxes[j]!.box)) {
          overlaps.push(`${bboxes[i]!.text} <-> ${bboxes[j]!.text}`);
        }
      }
    }
    expect(overlaps).toEqual([]);

    const geomPoints = (i: OneLineItem): readonly { readonly x: number; readonly y: number }[] =>
      "points" in i ? i.points : "at" in i ? [i.at] : [i.center];

    // Zero pipe segments cut through the interior of the RTU-1 appliance box!
    const rtuPts = layout.items
      .filter((i) => i.nodeId === rtu1!.id && i.shape !== "text")
      .flatMap(geomPoints);
    expect(rtuPts.length).toBeGreaterThanOrEqual(4);
    const rtuMinX = Math.min(...rtuPts.map((p) => p.x)) + 0.5;
    const rtuMaxX = Math.max(...rtuPts.map((p) => p.x)) - 0.5;
    const rtuMinY = Math.min(...rtuPts.map((p) => p.y)) + 0.5;
    const rtuMaxY = Math.max(...rtuPts.map((p) => p.y)) - 0.5;
    const pipeLines = layout.items.filter(
      (i): i is Extract<OneLineItem, { shape: "line" }> => i.shape === "line" && i.nodeId.startsWith("pipe:"),
    );
    expect(pipeLines.length).toBeGreaterThanOrEqual(5);
    for (const seg of pipeLines) {
      const [p0, p1] = seg.points;
      const sx0 = Math.min(p0.x, p1.x);
      const sx1 = Math.max(p0.x, p1.x);
      const sy0 = Math.min(p0.y, p1.y);
      const sy1 = Math.max(p0.y, p1.y);
      const entersInterior = sx1 > rtuMinX && sx0 < rtuMaxX && sy1 > rtuMinY && sy0 < rtuMaxY;
      expect(entersInterior).toBe(false);
    }

    // Zero labels (including zone banners & legend) colliding with any floor datum line!
    const datumYs = layout.items
      .filter((i): i is Extract<OneLineItem, { shape: "line" }> => i.shape === "line" && i.nodeId === "levels")
      .map((l) => l.points[0].y);
    expect(datumYs.length).toBeGreaterThanOrEqual(2);
    for (const b of bboxes) {
      if (b.id === "levels") continue;
      for (const dy of datumYs) {
        const crossesDatum = b.box.minY < dy + 0.2 && b.box.maxY > dy - 0.2;
        expect(crossesDatum).toBe(false);
      }
    }

    // Zone banners and legend maintain >= 4.5 mm clearance from every floor datum line
    for (const b of bboxes.filter((x) => x.id.startsWith("legend:") || x.id.startsWith("gas-zone:"))) {
      for (const dy of datumYs) {
        const dist = b.box.minY >= dy ? b.box.minY - dy : b.box.maxY <= dy ? dy - b.box.maxY : 0;
        expect(dist).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Zero floating dead-end pipe stubs: every pipe endpoint touches another pipe or a drawn node symbol/box
    const nodeBounds = layout.nodes.map((n) => {
      const pts = layout.items
        .filter((i) => i.nodeId === n.id && i.shape !== "text")
        .flatMap(geomPoints);
      if (pts.length === 0) {
        return { minX: n.center.x - 4, maxX: n.center.x + 4, minY: n.center.y - 4, maxY: n.center.y + 4 };
      }
      return {
        minX: Math.min(...pts.map((p) => p.x)) - 1.0,
        maxX: Math.max(...pts.map((p) => p.x)) + 1.0,
        minY: Math.min(...pts.map((p) => p.y)) - 1.0,
        maxY: Math.max(...pts.map((p) => p.y)) + 1.0,
      };
    });
    const ptOnSegment = (pt: { x: number; y: number }, seg: Extract<OneLineItem, { shape: "line" }>): boolean => {
      const [a, b] = seg.points;
      const minX = Math.min(a.x, b.x) - 0.35;
      const maxX = Math.max(a.x, b.x) + 0.35;
      const minY = Math.min(a.y, b.y) - 0.35;
      const maxY = Math.max(a.y, b.y) + 0.35;
      if (pt.x < minX || pt.x > maxX || pt.y < minY || pt.y > maxY) return false;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) return true;
      const dist = Math.abs(dy * pt.x - dx * pt.y + b.x * a.y - b.y * a.x) / len;
      return dist < 0.35;
    };
    for (let i = 0; i < pipeLines.length; i++) {
      for (const pt of pipeLines[i]!.points) {
        const hitsOtherPipe = pipeLines.some((other, j) => j !== i && ptOnSegment(pt, other));
        const hitsNode = nodeBounds.some((nb) => pt.x >= nb.minX && pt.x <= nb.maxX && pt.y >= nb.minY && pt.y <= nb.maxY);
        const hitsMeter = Math.hypot(pt.x - gm1!.center.x, pt.y - gm1!.center.y) < 12;
        expect(hitsOtherPipe || hitsNode || hitsMeter).toBe(true);
      }
    }
  });

  it("Showcase Water Riser: RPZ-1 inline on CW main after MTR-1 (not WC-1), independent drag, tight tags <= 48 mm, 90° leaders, crossing-break gaps >= 2.6 mm, snap tolerance", () => {
    const m = createShowcaseDemoModel();
    const levels = showcaseLevels(m.elements);
    const graph = plumbingDiagramGraph(m.elements, {
      systemKinds: ["domestic_cold_water", "domestic_hot_water", "domestic_hot_water_return"],
    });
    const layout = layoutWaterRiser(graph.roots, levels);

    // Ceiling datum auto-omitted
    const allTexts = itemTexts(layout.items);
    expect(allTexts).not.toContain("L1 CEILING");
    expect(allTexts).toContain("LEVEL 1");
    expect(allTexts).toContain("LEVEL 2");

    // RPZ-1 sits horizontally inline on the incoming CW main immediately after MTR-1, upstream of WH-1 and WC-1!
    const mtr = layout.nodes.find((n) => n.name === "MTR-1" || n.id.includes("mtr"));
    const rpz = layout.nodes.find((n) => n.name === "RPZ-1" || n.id.includes("rpz"));
    const wh1 = layout.nodes.find((n) => n.name === "WH-1" || n.id.includes("wh"));
    const wc1 = layout.nodes.find((n) => n.name === "WC-1");
    expect(mtr).toBeDefined();
    expect(rpz).toBeDefined();
    expect(wh1).toBeDefined();
    expect(wc1).toBeDefined();

    expect(Math.abs(rpz!.center.y - mtr!.center.y)).toBeLessThan(1.0);
    expect(rpz!.center.x).toBeGreaterThan(mtr!.center.x);
    expect(rpz!.center.x).toBeLessThan(wh1!.center.x);
    expect(Math.abs(rpz!.center.x - wc1!.center.x)).toBeGreaterThan(15);

    // Moving WC-1 via evaluateDiagram pins moves WC-1 and does NOT move RPZ-1!
    const baseView = m.elements["view-plumb-riser-water"] as ViewElement;
    const evBase = evaluateDiagram(m.elements, baseView, "imperial")!;
    const pinnedView: ViewElement = {
      ...baseView,
      props: {
        ...baseView.props,
        diagram: {
          ...baseView.props!.diagram!,
          hints: {
            ...baseView.props!.diagram!.hints,
            pins: { [wc1!.id]: { dx: 18, dy: 0 } },
          },
        },
      },
    };
    const evMovedWc1 = evaluateDiagram(m.elements, pinnedView, "imperial")!;
    const wc1BoxBase = evBase.boxes.find((b) => b.elementId === wc1!.id && !b.pipe)!;
    const wc1BoxMoved = evMovedWc1.boxes.find((b) => b.elementId === wc1!.id && !b.pipe)!;
    const rpzBoxBase = evBase.boxes.find((b) => b.elementId === rpz!.id && !b.pipe)!;
    const rpzBoxMoved = evMovedWc1.boxes.find((b) => b.elementId === rpz!.id && !b.pipe)!;
    expect(rpzBoxMoved.min.x).toBeCloseTo(rpzBoxBase.min.x, 2);
    expect(rpzBoxMoved.min.y).toBeCloseTo(rpzBoxBase.min.y, 2);
    expect(wc1BoxMoved.min.x).toBeCloseTo(wc1BoxBase.min.x + 18, 2);

    // Small vertical drag (<= 3 mm) on MTR-1 snaps cleanly back to exact header Y alignment
    const nudgedMtr = layoutWaterRiser(graph.roots, levels, {
      pins: { [mtr!.id]: { dx: 4, dy: 2 } },
    });
    const mtrGeomBase = layout.items.filter((i) => i.nodeId === mtr!.id && i.shape !== "text");
    const mtrGeomNudged = nudgedMtr.items.filter((i) => i.nodeId === mtr!.id && i.shape !== "text");
    const itemPoints = (i: OneLineItem): readonly { readonly x: number; readonly y: number }[] =>
      "points" in i ? i.points : "at" in i ? [i.at] : [i.center];
    const avgY = (arr: readonly OneLineItem[]) => {
      const ys = arr.flatMap((i) => itemPoints(i).map((p) => p.y));
      return ys.reduce((s, y) => s + y, 0) / ys.length;
    };
    const avgX = (arr: readonly OneLineItem[]) => {
      const xs = arr.flatMap((i) => itemPoints(i).map((p) => p.x));
      return xs.reduce((s, x) => s + x, 0) / xs.length;
    };
    expect(avgY(mtrGeomNudged)).toBeCloseTo(avgY(mtrGeomBase), 1);
    expect(avgX(mtrGeomNudged)).toBeCloseTo(avgX(mtrGeomBase) + 4, 1);

    // Every tag / text item on Water riser has tight widthMm <= 48 (zero runaway bounding boxes!)
    const textItems = layout.items.filter((i): i is Extract<OneLineItem, { shape: "text" }> => i.shape === "text");
    expect(textItems.length).toBeGreaterThan(10);
    for (const t of textItems) {
      expect(t.widthMm).toBeLessThanOrEqual(48);
    }

    // Every leader is strictly 90-degree orthogonal (no diagonal line segments!)
    const leaderItems = layout.items.filter((i) => (i as { readonly role?: string }).role === "leader");
    for (const ldr of leaderItems) {
      if (ldr.shape === "line") {
        const [a, b] = ldr.points;
        expect(Math.abs(a.x - b.x) < 0.05 || Math.abs(a.y - b.y) < 0.05).toBe(true);
      } else if (ldr.shape === "polyline") {
        for (let k = 0; k < ldr.points.length - 1; k++) {
          const a = ldr.points[k]!;
          const b = ldr.points[k + 1]!;
          expect(Math.abs(a.x - b.x) < 0.05 || Math.abs(a.y - b.y) < 0.05).toBe(true);
        }
      }
    }

    // Unmistakable crossing-break gaps >= 2.6 mm where horizontal dashed HW/HWR pipes cross vertical solid CW pipes
    const dashedHorizByY = new Map<number, Array<{ x0: number; x1: number }>>();
    for (const it of layout.items) {
      if (it.shape !== "line" || !it.dashed || !it.nodeId.startsWith("pipe:")) continue;
      const [a, b] = it.points;
      if (Math.abs(a.y - b.y) > 0.05) continue;
      const yKey = Math.round(a.y * 10) / 10;
      const arr = dashedHorizByY.get(yKey) ?? [];
      arr.push({ x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x) });
      dashedHorizByY.set(yKey, arr);
    }
    const gaps: number[] = [];
    for (const segs of dashedHorizByY.values()) {
      segs.sort((a, b) => a.x0 - b.x0);
      for (let i = 0; i < segs.length - 1; i++) {
        const g = segs[i + 1]!.x0 - segs[i]!.x1;
        if (g > 0.5 && g < 12) gaps.push(g);
      }
    }
    expect(gaps.length).toBeGreaterThanOrEqual(2);
    for (const g of gaps) {
      expect(g).toBeGreaterThanOrEqual(2.6);
    }

    // Filled tee/connection dots exist at HWR tap off HW AND HWR return tie-in to WH-1
    const hwrTapDot = layout.items.find((i) => i.nodeId === "hwr-tap" && i.shape === "polyline" && i.closed && i.weight === "heavy");
    const hwrTieDot = layout.items.find((i) => i.nodeId === "hwr-wh-dot" && i.shape === "polyline" && i.closed && i.weight === "heavy");
    expect(hwrTapDot).toBeDefined();
    expect(hwrTieDot).toBeDefined();
  });

  it("Showcase DWV Riser: dragging VTR moves its connected vertical vent stack cleanly with zero gap, filters ceiling datum, tight tags <= 48 mm & 90° leaders", () => {
    const m = createShowcaseDemoModel();
    const levels = showcaseLevels(m.elements);
    const graph = plumbingDiagramGraph(m.elements, { systemKinds: ["sanitary", "vent"] });
    const base = layoutDwvRiser(graph.roots, levels);

    // Ceiling datum omitted; tight tag widths <= 48 mm (excluding full-width IPC general notes); orthogonal leaders only
    expect(itemTexts(base.items)).not.toContain("L1 CEILING");
    for (const t of base.items.filter(
      (i): i is Extract<OneLineItem, { shape: "text" }> => i.shape === "text" && !i.nodeId.startsWith("note:"),
    )) {
      expect(t.widthMm).toBeLessThanOrEqual(48);
    }
    for (const ldr of base.items.filter((i) => (i as { readonly role?: string }).role === "leader")) {
      if (ldr.shape === "line") {
        const [a, b] = ldr.points;
        expect(Math.abs(a.x - b.x) < 0.05 || Math.abs(a.y - b.y) < 0.05).toBe(true);
      }
    }

    // Find VTR node and drag it right +22 mm and up +6 mm
    const vtrBase = base.nodes.find((n) => n.id.startsWith("vtr-") || n.name.includes("VTR"));
    expect(vtrBase).toBeDefined();

    const dx = 22;
    const dy = 6;
    const dragged = layoutDwvRiser(graph.roots, levels, {
      pins: { [vtrBase!.id]: { dx, dy } },
    });
    const movedX = vtrBase!.center.x + dx;
    const vtrCapItems = dragged.items.filter(
      (i) => i.nodeId === vtrBase!.id && i.shape !== "text" && "weight" in i && i.weight === "medium",
    );
    const vtrGeomXs = vtrCapItems.flatMap((i) =>
      ("points" in i ? i.points : "at" in i ? [i.at] : [i.center]).map((p) => p.x),
    );
    const vtrGeomCenterX = (Math.min(...vtrGeomXs) + Math.max(...vtrGeomXs)) / 2;
    expect(vtrGeomCenterX).toBeCloseTo(movedX, 1);

    // Vertical vent stack pipe moves horizontally to movedX AND connects right into the VTR cap base with zero gap!
    const dashedVertPipes = dragged.items.filter(
      (i): i is Extract<OneLineItem, { shape: "line" }> =>
        i.shape === "line" &&
        i.dashed === true &&
        i.nodeId.startsWith("pipe:") &&
        Math.abs(i.points[0].x - i.points[1].x) < 0.1 &&
        Math.abs(i.points[0].x - movedX) < 0.3,
    );
    expect(dashedVertPipes.length).toBeGreaterThanOrEqual(1);
    const highestPipeY = Math.max(...dashedVertPipes.flatMap((l) => [l.points[0].y, l.points[1].y]));
    const vtrStem = dragged.items.find(
      (i): i is Extract<OneLineItem, { shape: "line" }> => i.nodeId === vtrBase!.id && i.shape === "line" && i.dashed === true,
    );
    expect(vtrStem).toBeDefined();
    const vtrStemMinY = Math.min(vtrStem!.points[0].y, vtrStem!.points[1].y);
    const vtrStemMaxY = Math.max(vtrStem!.points[0].y, vtrStem!.points[1].y);
    expect(highestPipeY).toBeGreaterThanOrEqual(vtrStemMinY - 0.05);
    expect(highestPipeY).toBeLessThanOrEqual(vtrStemMaxY + 0.05);

    // Horizontal vent headers also stretch to touch movedX with zero gap!
    const dashedHorizs = dragged.items.filter(
      (i): i is Extract<OneLineItem, { shape: "line" }> =>
        i.shape === "line" && i.dashed === true && Math.abs(i.points[0].y - i.points[1].y) < 0.1,
    );
    expect(
      dashedHorizs.some(
        (l) => Math.abs(l.points[0].x - movedX) < 0.5 || Math.abs(l.points[1].x - movedX) < 0.5,
      ),
    ).toBe(true);
    // Pinned VTR omits ranges so evaluate.ts never double-shifts it
    expect(dragged.ranges?.[vtrBase!.id]).toBeUndefined();
  });

  it("supports Water Riser showLengths, showCapacity, highlightCriticalPath, Gas/DWV showCapacity, DWV L2 venting, and IPC unvented-fixture-trap check", async () => {
    const { createShowcaseDemoModel } = await import("@permitzip/bim-first-party/seed");
    const { checkTrapVenting } = await import("../src/checks/venting");
    const { missingCleanoutFindings } = await import("../src/drainage/cleanouts");
    const model = createShowcaseDemoModel("riser-toggles-check");
    const levels = showcaseLevels(model.elements);

    // 1. Water Riser: showLengths prints LF; showCapacity prints gpm / WSFU; highlightCriticalPath emits CRITICAL PATH banner + heavy rails
    const waterGraph = plumbingDiagramGraph(model.elements, { systemKinds: ["domestic_cold_water", "domestic_hot_water", "domestic_hot_water_return"] });
    const waterWithAll = layoutPipingRiser(waterGraph.roots, levels, {
      labels: ["size", "load", "length"],
      showCapacity: true,
      highlightCriticalPath: true,
      elements: model.elements,
    });
    const waterTexts = waterWithAll.items
      .filter((i): i is Extract<OneLineItem, { shape: "text" }> => i.shape === "text")
      .flatMap((i) => i.lines.map((l) => l.text));
    expect(waterTexts.some((t) => /\b\d+\s*LF\b/.test(t))).toBe(true);
    expect(waterTexts.some((t) => /[\d.]+\s*WSFU\s*\([\d.]+\s*gpm\)/i.test(t))).toBe(true);
    expect(waterTexts.some((t) => /^CRITICAL PATH\b/i.test(t))).toBe(true);
    expect(waterWithAll.items.some((i) => i.shape === "polyline" && i.nodeId.endsWith(":crit-main") && i.points.length >= 5)).toBe(true);
    expect(waterWithAll.items.some((i) => i.nodeId.endsWith(":crit-halo"))).toBe(false);

    // 2. Gas Riser: VENT replaces VL; showCapacity prints load / capacity CFH
    const gasGraph = plumbingDiagramGraph(model.elements, { systemKinds: ["natural_gas"] });
    const gasCap = layoutPipingRiser(gasGraph.roots, levels, {
      labels: ["size", "load", "length"],
      showCapacity: true,
      elements: model.elements,
    });
    const gasTexts = gasCap.items
      .filter((i): i is Extract<OneLineItem, { shape: "text" }> => i.shape === "text")
      .flatMap((i) => i.lines.map((l) => l.text));
    expect(gasTexts.some((t) => t.includes("VENT"))).toBe(true);
    expect(gasTexts.some((t) => /\bVL\b/.test(t))).toBe(false);
    expect(gasTexts.some((t) => /[\d,]+\s*\/\s*[\d,]+\s*CFH/i.test(t))).toBe(true);

    // 3. DWV Riser: Level 2 fixtures L-3 & L-4 have dashed vent branches tying into the vertical V stack, and showCapacity prints DFU / capacity
    const dwvGraph = plumbingDiagramGraph(model.elements, { systemKinds: ["sanitary", "vent", "storm"] });
    const dwvCap = layoutPipingRiser(dwvGraph.roots, levels, {
      labels: ["size", "load", "slope"],
      showCapacity: true,
      elements: model.elements,
    });
    const dwvTexts = dwvCap.items
      .filter((i): i is Extract<OneLineItem, { shape: "text" }> => i.shape === "text")
      .flatMap((i) => i.lines.map((l) => l.text));
    expect(dwvTexts.some((t) => /[\d.]+\s*\/\s*[\d,]+\s*DFU/i.test(t))).toBe(true);
    // Dashed horizontal vent branches exist on BOTH Level 1 and Level 2!
    const ventHorizYs = new Set(
      dwvCap.items
        .filter((i): i is Extract<OneLineItem, { shape: "line" }> => i.shape === "line" && i.dashed === true && Math.abs(i.points[0].y - i.points[1].y) < 0.1 && Math.abs(i.points[1].x - i.points[0].x) > 5)
        .map((i) => Math.round(i.points[0].y)),
    );
    expect(ventHorizYs.size).toBeGreaterThanOrEqual(2);

    // 4. IPC Cleanouts (708.1) & IPC Trap Venting (901.2 / 912): Showcase passes with 0 findings; disconnecting L2 vents flags unvented_fixture_trap!
    expect(missingCleanoutFindings(model.elements, asElementId("sys-san"))).toEqual([]);
    expect(checkTrapVenting(model)).toEqual([]);
    const unventedEls = { ...model.elements };
    for (const id of Object.keys(unventedEls)) {
      if (id.startsWith("vent-l2-east") || id.startsWith("vent-lav201")) delete unventedEls[id];
    }
    const unventedFindings = checkTrapVenting({ elements: unventedEls });
    expect(unventedFindings.length).toBeGreaterThanOrEqual(4);
    expect(unventedFindings.every((f) => f.code === "unvented_fixture_trap")).toBe(true);

    // 5. Configurable Water Pressure Loss calc options (supplyPsi, hunterCurve, maxVelocityFps, maxFrictionPsi)
    const { renderFieldBlock } = await import("@permitzip/bim-kernel");
    const renderedCustom = renderFieldBlock(model, {
      template: "Water pressure loss",
      subjectId: asElementId("sys-dcw"),
      title: "WATER PRESSURE LOSS CALCULATION",
      calc: {
        template: "water_pressure_loss",
        options: { supplyPsi: 80, hunterCurve: "ashrae_d", maxVelocityFps: 2 },
      },
    });
    expect(renderedCustom.text).toContain("Sheet override: 80 psi static");
    expect(renderedCustom.text).toContain("ASHRAE Curve D");
    expect(renderedCustom.text).toContain("FAIL: Max system velocity");
    expect(renderedCustom.text).toContain("configured limit 2 ft/s");
  });
});
