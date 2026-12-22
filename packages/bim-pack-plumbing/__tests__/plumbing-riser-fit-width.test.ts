/**
 * @jest-environment node
 *
 * Verifies `compact` and `maxWidthMm` fit-to-width layout hints on live
 * `plumbing_riser` diagrams (sanitary DWV multi-stack & domestic water risers).
 */
import {
  asElementId,
  diagramHintsSchema,
  oneLineItemsExtent,
  type DiagramNode,
  type RiserLevel,
} from "@permitzip/bim-kernel";
import { fitRiserLayoutWidth, layoutPipingRiser } from "../src";

const FT = 304.8;

const LEVELS_3: readonly RiserLevel[] = [
  { id: asElementId("lvl-3"), name: "Level 3", elevationMm: 24 * FT },
  { id: asElementId("lvl-2"), name: "Level 2", elevationMm: 12 * FT },
  { id: asElementId("lvl-1"), name: "Level 1", elevationMm: 0 },
];

function makeNode(
  id: string,
  service: string,
  role: NonNullable<DiagramNode["role"]>,
  name: string,
  opts: Partial<DiagramNode> = {},
): DiagramNode {
  return {
    id,
    elementId: asElementId(opts.elementId ?? id),
    kind: "equipment",
    labelKind: "equipment",
    name,
    lines: [{ text: name, bold: true }],
    levelId: opts.levelId ?? "lvl-1",
    service,
    role,
    at: opts.at ?? { x: 0, y: 0, z: 0 },
    ...(opts.feed ? { feed: opts.feed } : {}),
    children: opts.children ?? [],
  };
}

function buildMultiStackSanitaryRoot(stackCount: number): DiagramNode {
  const stackBranches: DiagramNode[] = [];
  for (let s = 1; s <= stackCount; s++) {
    const fixtures: DiagramNode[] = [];
    for (let fl = 1; fl <= 3; fl++) {
      const elev = (fl - 1) * 12 * FT;
      const lvlId = `lvl-${fl}`;
      fixtures.push(
        makeNode(`wc-s${s}-f${fl}`, "sanitary", "terminal", `WC-${s}-${fl}`, {
          levelId: lvlId,
          at: { x: s * 5000, y: 0, z: elev },
          feed: { linkId: null, device: "none", elementIds: [asElementId(`p-wc-${s}-${fl}`)], label: '3"', load: "4 DFU" },
        }),
        makeNode(`lav-s${s}-f${fl}`, "sanitary", "terminal", `LAV-${s}-${fl}`, {
          levelId: lvlId,
          at: { x: s * 5000 + 800, y: 0, z: elev },
          feed: { linkId: null, device: "none", elementIds: [asElementId(`p-lav-${s}-${fl}`)], label: '2"', load: "1 DFU" },
        }),
      );
    }
    stackBranches.push(
      makeNode(`stack-${s}`, "sanitary", "branch", `SS-${s}`, {
        levelId: "lvl-1",
        at: { x: s * 5000, y: 0, z: 0 },
        feed: { linkId: null, device: "none", elementIds: [asElementId(`p-stack-${s}`)], label: '4"', load: "15 DFU" },
        children: fixtures,
      }),
    );
  }
  return makeNode("san-outfall", "sanitary", "source", "SANITARY OUTFALL", {
    levelId: "lvl-1",
    at: { x: 0, y: 0, z: 0 },
    children: stackBranches,
  });
}

function buildWideWaterRoot(fixtureCount: number): DiagramNode {
  const fixtures: DiagramNode[] = [];
  for (let i = 1; i <= fixtureCount; i++) {
    fixtures.push(
      makeNode(`cw-fix-${i}`, "domestic_cold_water", "terminal", `LAV-${i}`, {
        levelId: "lvl-1",
        at: { x: i * 1500, y: 0, z: 0 },
        feed: { linkId: null, device: "none", elementIds: [asElementId(`p-cw-${i}`)], label: '1/2"', load: "2 WSFU" },
      }),
    );
  }
  return makeNode("water-service", "domestic_cold_water", "source", "DOMESTIC WATER", {
    levelId: "lvl-1",
    at: { x: 0, y: 0, z: 0 },
    children: fixtures,
  });
}

describe("plumbing_riser compact and maxWidthMm fit-to-width layout", () => {
  it.each([false, true])("keeps labels clear across isolated water branches (compact %s)", (compact) => {
    const warning = "NO SOURCE CONNECTED";
    const roots = Array.from({ length: 6 }, (_, i) => {
      const service = i < 4 ? "domestic_cold_water" : "domestic_hot_water";
      const fixture = makeNode(`tap-${i}`, service, "terminal", `LAV-${i}`, {
        feed: { linkId: null, device: "none", elementIds: [asElementId(`pipe-${i}`)], label: '½"', load: "1 WFU" },
      });
      return {
        ...makeNode(`entry-${i}`, service, "source", warning, { children: [fixture] }),
        lines: [{ text: service.replaceAll("_", " ").toUpperCase(), bold: true }, { text: warning }],
      };
    });
    const layout = layoutPipingRiser(roots, LEVELS_3.slice(-1), { compact });
    const labels = layout.items.filter(item => item.shape === "text");
    expect(labels.filter(item => item.lines.some(line => line.text === warning))).toHaveLength(6);
    expect(labels.filter(item => item.lines[0]?.text === '½" CW · 1 WFU')).toHaveLength(8);
    expect(labels.filter(item => item.lines[0]?.text === '½" HW · 1 WFU')).toHaveLength(2);
    expect(labels.filter(item => item.lines[0]?.text === '½"')).toHaveLength(6);
    expect(labels.filter(item => item.nodeId?.startsWith("legend:"))).toHaveLength(2);

    const boxes = labels.map(item => ({ id: item.nodeId, ...oneLineItemsExtent([item]) }));
    const overlaps: string[] = [];
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        if (a.min.x < b.max.x && b.min.x < a.max.x && a.min.y < b.max.y && b.min.y < a.max.y) {
          overlaps.push(`${a.id} / ${b.id}`);
        }
      }
    }
    expect(overlaps).toEqual([]);
  });

  it("accepts maxWidthMm and compact in diagramHintsSchema", () => {
    const parsed = diagramHintsSchema.parse({ maxWidthMm: 820, compact: true });
    expect(parsed.maxWidthMm).toBe(820);
    expect(parsed.compact).toBe(true);
  });

  it("tightens an 18-stack sanitary riser with compact:true and fits inside ARCH D (820 mm) with maxWidthMm", () => {
    const root = buildMultiStackSanitaryRoot(18);
    const standard = layoutPipingRiser([root], LEVELS_3);
    const compact = layoutPipingRiser([root], LEVELS_3, { compact: true });
    const fitted = layoutPipingRiser([root], LEVELS_3, { compact: true, maxWidthMm: 820 });

    const stdW = standard.extent.max.x - standard.extent.min.x;
    const cmpW = compact.extent.max.x - compact.extent.min.x;
    const fitW = fitted.extent.max.x - fitted.extent.min.x;

    // 18 stacks naturally exceed ARCH D width; compact narrows it; maxWidthMm fits inside 820 mm.
    expect(stdW).toBeGreaterThan(820);
    expect(cmpW).toBeLessThan(stdW);
    expect(fitW).toBeLessThanOrEqual(820.5);

    // Vertical level band Y-coordinates and every node's Y position remain strictly preserved.
    const levelYs = (l: typeof compact) =>
      l.items.filter((it) => it.shape === "line" && it.nodeId === "levels").map((it) => (it.shape === "line" ? it.points[0].y : NaN));
    expect(levelYs(fitted)).toEqual(levelYs(compact));
    expect(fitted.nodes.map((n) => n.center.y)).toEqual(compact.nodes.map((n) => n.center.y));

    // Relative horizontal ordering of nodes is preserved.
    expect(fitted.nodes.length).toBe(compact.nodes.length);
    for (let i = 1; i < fitted.nodes.length; i++) {
      const aOrig = compact.nodes[i - 1]!.center.x;
      const bOrig = compact.nodes[i]!.center.x;
      const aFit = fitted.nodes[i - 1]!.center.x;
      const bFit = fitted.nodes[i]!.center.x;
      if (aOrig < bOrig - 1e-3) expect(aFit).toBeLessThanOrEqual(bFit + 0.01);
    }

    // Fitting a layout that already fits is a no-op.
    expect(fitRiserLayoutWidth(fitted, 1200)).toBe(fitted);
  });

  it("fits a wide domestic water riser within maxWidthMm while preserving vertical extent", () => {
    const root = buildWideWaterRoot(30);
    const standard = layoutPipingRiser([root], LEVELS_3);
    const compact = layoutPipingRiser([root], LEVELS_3, { compact: true });
    const fitted = layoutPipingRiser([root], LEVELS_3, { compact: true, maxWidthMm: 500 });

    const stdW = standard.extent.max.x - standard.extent.min.x;
    const cmpW = compact.extent.max.x - compact.extent.min.x;
    const fitW = fitted.extent.max.x - fitted.extent.min.x;

    expect(stdW).toBeGreaterThan(500);
    expect(cmpW).toBeLessThan(stdW);
    expect(fitW).toBeLessThanOrEqual(500.5);
    expect(fitted.extent.min.y).toBeCloseTo(compact.extent.min.y, 4);
    expect(fitted.extent.max.y).toBeCloseTo(compact.extent.max.y, 4);
  });
});
