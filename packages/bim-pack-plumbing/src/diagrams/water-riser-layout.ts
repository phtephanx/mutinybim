import { oneLineItemsExtent, oneLineTextHeight } from "@permitzip/bim-kernel";
import type { DiagramEdge, DiagramNode, ElementId, OneLineItem, OneLineTextLine, Pen, RiserLevel, Vec2 } from "@permitzip/bim-kernel";
import { edgeLengthText } from "./edge-text";
import { waterReportOf } from "../fields/water";
import { ASHRAE_CURVE_POINTS, isAshraeCurveId } from "../routing/pipe/demand-curves";
import { hunterStyleGpm, interpolateTable, type WaterReport } from "../routing/pipe/hydraulics";
import {
  applyRiserCrossingBreaks,
  filterRiserLevels,
  orthogonalLeaderPoints,
  orthogonalSegments,
  rectsOverlap,
  snapHeaderPin,
  tightTextWidth,
  type RectBox,
} from "./crossing-breaks";
import { riserBandOf, RISER_EQUIPMENT_TOLERANCE_MM } from "./riser-bands";
import { classifyPlumbingDevice, classifyPlumbingFixture, type PlumbingDeviceKind } from "./plumbing-topology";
import type { PipeRef, PipingLayout, PipingLayoutOptions } from "./piping-layout";

/**
 * ASPE-standard Domestic Water Riser Diagram layout (Cold Water + Hot Water + DHWR):
 * - Merges shared fixtures by `elementId` per floor so every lavatory/sink is drawn ONCE
 *   with its SOLID cold-water drop on the left and its DASHED hot-water drop on the right.
 * - Renders a distinct **DHWR (Hot Water Return)** loop (thin dashed line with return-flow
 *   chevrons, `HWR` tags, recirc pump symbol, check valve, balancing valve) returning to the heater.
 * - Renders **Expansion Tanks** (`ET-1`) and **Buffer Tanks** (`BT-1`) cleanly off the cold/hot
 *   headers beside the water heater with zero pipe gaps.
 * - Renders ASPE schematic symbols for the full backflow prevention taxonomy (RPZ with relief drop
 *   & funnel, DCVA double check, PVB/AVB vacuum breakers, Air Gap) plus PRV, water meter (M),
 *   recirculation pump, check valve, balancing valve, shut-off valve (SOV), and domed water heater tank.
 * - Keeps every pipe piece clickable via `pipes` and every node/label draggable via `ranges`/`entries`.
 */

const ROW = 76;
const LEFT = 38;
const COL = 23;
const DEVICE_STEP = 22;
const SHAFT_W = 24;
const SYMBOL_W = 10;
const SYMBOL_H = 5.5;
const TANK_W = 12;
const TANK_H = 13;
const EXP_TANK_W = 7.6;
const EXP_TANK_H = 9.6;
const BUF_TANK_W = 11;
const BUF_TANK_H = 12;
/** A pipe up to 4 ft under a floor belongs to that floor. */
const TOLERANCE_MM = 1219;

const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });

export function isDomesticWaterKind(kind: string): boolean {
  return kind === "domestic_cold_water" || kind === "domestic_hot_water" || kind === "domestic_hot_water_return";
}

function bandOf(levels: readonly RiserLevel[], z: number | undefined, levelId: string | null, toleranceMm: number = TOLERANCE_MM): number {
  return riserBandOf(levels, z, levelId, toleranceMm);
}

function parseLoadNumber(load: string | undefined): number {
  if (!load) return 0;
  const m = load.replace(/,/g, "").match(/[\d.]+/);
  return m ? Number(m[0]) : 0;
}

function formatWfu(n: number): string {
  const r = Math.round(n * 100) / 100;
  return `${r.toLocaleString("en-US")} WFU`;
}

function isCapOrOpen(n: DiagramNode): boolean {
  const u = n.name.toUpperCase();
  return u === "CAP" || u === "OPEN END";
}

function isHeaterNode(n: DiagramNode): boolean {
  if (n.children.some((c) => c.service === "domestic_hot_water" || c.service === "domestic_hot_water_return")) return true;
  const dk = classifyPlumbingDevice(n);
  if (dk === "water_heater") return true;
  if (classifyPlumbingFixture(n) === "water_heater") return true;
  const u = n.name.toUpperCase();
  return /^G?WH\b|^WH-|^EWH\b|^DWH\b/.test(u) || u.includes("WATER HEATER");
}

function auxiliaryTankKindOf(n: DiagramNode): "expansion_tank" | "buffer_tank" | null {
  const dk = classifyPlumbingDevice(n);
  if (dk === "expansion_tank" || dk === "buffer_tank") return dk;
  const fc = classifyPlumbingFixture(n);
  if (fc === "expansion_tank" || fc === "buffer_tank") return fc;
  return null;
}

function waterDeviceKindOf(s: DiagramNode): PlumbingDeviceKind {
  return classifyPlumbingDevice(s);
}

function deviceHalfSpan(dk: PlumbingDeviceKind): number {
  switch (dk) {
    case "water_meter":
    case "gas_meter":
      return 3.2;
    case "rpz":
    case "dcva":
      return 4.2;
    case "pvb":
      return 3.4;
    case "avb":
      return 2.8;
    case "air_gap":
      return 3.2;
    case "prv":
    case "gas_regulator":
      return 3.0;
    case "recirc_pump":
      return 3.0;
    case "check_valve":
    case "balancing_valve":
    case "shutoff_valve":
    default:
      return 2.6;
  }
}

function deviceLabelText(s: DiagramNode, dk: PlumbingDeviceKind): string {
  const n = s.name.toLowerCase();
  if (dk === "prv") return /^prv\b|^prv-/i.test(s.name) ? s.name.toUpperCase().slice(0, 12) : "PRV";
  if (dk === "rpz") return s.name.toUpperCase().slice(0, 12);
  if (dk === "dcva") return /dcva|dc-/i.test(s.name) ? s.name.toUpperCase().slice(0, 12) : "DCVA";
  if (dk === "pvb") return /pvb|svb/i.test(s.name) ? s.name.toUpperCase().slice(0, 12) : "PVB";
  if (dk === "avb") return /avb/i.test(s.name) ? s.name.toUpperCase().slice(0, 12) : "AVB";
  if (dk === "air_gap") return /^ag\b|^ag-|air/i.test(s.name) ? s.name.toUpperCase().slice(0, 12) : "AIR GAP";
  if (dk === "recirc_pump") return /^rp\b|^rp-|^cp\b|^cp-/i.test(s.name) ? s.name.toUpperCase().slice(0, 12) : "RP";
  if (dk === "check_valve") return /^cv\b|^cv-/i.test(s.name) ? s.name.toUpperCase().slice(0, 12) : "CV";
  if (dk === "balancing_valve") return /^bv\b|^bv-|^cs\b|^cs-/i.test(s.name) ? s.name.toUpperCase().slice(0, 12) : "BV";
  if (dk === "shutoff_valve" && (n.includes("valve") || n.includes("cock")) && !n.includes("rpz") && !n.includes("backflow")) return "SOV";
  return s.name.toUpperCase().slice(0, 12);
}

interface FixtureDrop {
  readonly node: DiagramNode;
  readonly edge: DiagramEdge | undefined;
  readonly devices: readonly DiagramNode[];
  readonly service: string;
}

interface MergedFixture {
  readonly key: string;
  readonly elementId: ElementId | null;
  readonly band: number;
  cw?: FixtureDrop;
  hw?: FixtureDrop;
  readonly order: number;
}

interface AuxiliaryTank {
  readonly kind: "expansion_tank" | "buffer_tank";
  readonly node: DiagramNode;
  readonly band: number;
  readonly service: "cw" | "hw";
  readonly edge: DiagramEdge | undefined;
  readonly devices: readonly DiagramNode[];
}

interface FloorBranchInfo {
  size?: string;
  load?: string;
  loadNum: number;
  edge?: DiagramEdge;
  hasCap: boolean;
  capNode?: DiagramNode;
}

interface ExtractedWaterNetwork {
  readonly root: DiagramNode;
  readonly rootBand: number;
  readonly entryDevices: DiagramNode[];
  readonly entryEdge: DiagramEdge | undefined;
  readonly serviceSize: string | undefined;
  readonly mainSizeAfterEntry: string | undefined;
  readonly cwTotalLoad: string | undefined;
  readonly hwTotalLoad: string | undefined;
  readonly hwTotalSize: string | undefined;
  readonly heaters: Array<{ readonly node: DiagramNode; readonly band: number; readonly cwEdge: DiagramEdge | undefined; readonly hwRootEdge: DiagramEdge | undefined; readonly cwDevices: readonly DiagramNode[] }>;
  readonly auxiliaryTanks: AuxiliaryTank[];
  readonly fixturesByBand: Map<number, MergedFixture[]>;
  readonly cwFloorInfo: Map<number, FloorBranchInfo>;
  readonly hwFloorInfo: Map<number, FloorBranchInfo>;
  readonly hwrFloorInfo: Map<number, FloorBranchInfo>;
  readonly hwrDevices: DiagramNode[];
  readonly hwrMainEdge: DiagramEdge | undefined;
  readonly hwrSize: string | undefined;
  readonly hwrLoad: string | undefined;
  readonly hasHot: boolean;
  readonly hasHwr: boolean;
  readonly usedUnknown: boolean;
}

function extractWaterNetwork(root: DiagramNode, levels: readonly RiserLevel[], extraHwrRoots: readonly DiagramNode[] = []): ExtractedWaterNetwork {
  let usedUnknown = false;
  const band = (n: DiagramNode): number => {
    const b = bandOf(levels, n.at?.z, n.levelId);
    if (b >= levels.length) usedUnknown = true;
    return b;
  };
  /** Equipment (the service entry, heaters, tanks) draws on the floor it is on: the lowest, or the basement, when it is below grade, and never on the floor above when it hangs under that floor. */
  const equipmentBand = (n: DiagramNode): number => {
    const b = bandOf(levels, n.at?.z, n.levelId, RISER_EQUIPMENT_TOLERANCE_MM);
    if (b >= levels.length) usedUnknown = true;
    return b;
  };
  const rootBand = equipmentBand(root);
  const entryDevices: DiagramNode[] = [];
  let entryEdge: DiagramEdge | undefined;
  let serviceSize: string | undefined;
  let mainSizeAfterEntry: string | undefined;
  let cwTotalLoad: string | undefined;
  let cwTotalNum = 0;
  let hwTotalLoad: string | undefined;
  let hwTotalSize: string | undefined;
  let hwTotalNum = 0;
  const heaters: ExtractedWaterNetwork["heaters"] = [];
  const auxiliaryTanks: AuxiliaryTank[] = [];
  const seenAuxTankIds = new Set<string>();
  const mergedMap = new Map<string, MergedFixture>();
  const cwFloorInfo = new Map<number, FloorBranchInfo>();
  const hwFloorInfo = new Map<number, FloorBranchInfo>();
  const hwrFloorInfo = new Map<number, FloorBranchInfo>();
  const hwrDevices: DiagramNode[] = [];
  const seenHwrDeviceIds = new Set<string>();
  let hwrMainEdge: DiagramEdge | undefined;
  let hwrSize: string | undefined;
  let hwrLoad: string | undefined;
  let hwrLoadNum = 0;
  let orderSeq = 0;
  let hasHot = root.service === "domestic_hot_water";
  let hasHwr = root.service === "domestic_hot_water_return" || extraHwrRoots.length > 0;

  const ensureFloor = (map: Map<number, FloorBranchInfo>, b: number): FloorBranchInfo => {
    let info = map.get(b);
    if (!info) {
      info = { loadNum: 0, hasCap: false };
      map.set(b, info);
    }
    return info;
  };

  /** Record a pipe actually serving floor `b` (never overwriting with an upstream trunk from a lower floor). */
  const recordFloorPipe = (map: Map<number, FloorBranchInfo>, b: number, edge: DiagramEdge | undefined) => {
    if (!edge) return;
    const info = ensureFloor(map, b);
    const n = parseLoadNumber(edge.load);
    if (!info.edge || n > info.loadNum) {
      if (n > info.loadNum) {
        info.loadNum = n;
        if (edge.load) info.load = edge.load;
      }
      if (edge.label) info.size = edge.label;
      info.edge = edge;
    } else if (!info.size && edge.label) {
      info.size = edge.label;
      info.edge = edge;
    }
  };

  const addAuxTank = (kind: "expansion_tank" | "buffer_tank", n: DiagramNode, edge: DiagramEdge | undefined, dropDevices: readonly DiagramNode[], isHot: boolean) => {
    const key = n.elementId ?? n.id;
    if (seenAuxTankIds.has(key)) return;
    seenAuxTankIds.add(key);
    auxiliaryTanks.push({ kind, node: n, band: equipmentBand(n), service: isHot ? "hw" : "cw", edge, devices: dropDevices });
  };

  const addHwrDevice = (s: DiagramNode) => {
    const key = s.elementId ?? s.id;
    if (seenHwrDeviceIds.has(key)) return;
    seenHwrDeviceIds.add(key);
    hwrDevices.push(s);
  };

  const walkHwrSubtree = (nodes: readonly DiagramNode[]) => {
    hasHwr = true;
    for (const s of nodes) {
      const b = band(s);
      if (s.feed) {
        if (!hwrMainEdge) hwrMainEdge = s.feed;
        if (!hwrSize && s.feed.label) hwrSize = s.feed.label;
        const n = parseLoadNumber(s.feed.load);
        if (n > hwrLoadNum) {
          hwrLoadNum = n;
          hwrLoad = s.feed.load;
          if (s.feed.label) hwrSize = s.feed.label;
          hwrMainEdge = s.feed;
        }
        recordFloorPipe(hwrFloorInfo, b, s.feed);
      } else {
        ensureFloor(hwrFloorInfo, b);
      }
      if (s.role === "device") {
        if (s.lines.length > 0) addHwrDevice(s);
      } else if (s.role === "terminal") {
        const dk = waterDeviceKindOf(s);
        if (!isCapOrOpen(s) && (dk === "recirc_pump" || dk === "check_valve" || dk === "balancing_valve" || dk === "shutoff_valve")) {
          addHwrDevice(s);
        } else if (s.name.toUpperCase() === "CAP") {
          const info = ensureFloor(hwrFloorInfo, b);
          info.hasCap = true;
          info.capNode = s;
        }
      }
      if (s.children.length > 0) walkHwrSubtree(s.children);
    }
  };

  const addFixture = (n: DiagramNode, edge: DiagramEdge | undefined, dropDevices: readonly DiagramNode[], isHot: boolean) => {
    const b = band(n);
    const floorMap = isHot ? hwFloorInfo : cwFloorInfo;
    if (isCapOrOpen(n)) {
      const info = ensureFloor(floorMap, b);
      if (n.name.toUpperCase() === "CAP") {
        info.hasCap = true;
        info.capNode = n;
      }
      return;
    }
    const tankKind = auxiliaryTankKindOf(n);
    if (tankKind) {
      addAuxTank(tankKind, n, edge, dropDevices, isHot);
      return;
    }
    // Merge by elementId first, or by matching fixture mark on the same floor band when a model uses separate CW/HW load-point parts for one fixture.
    const byIdKey = `${b}:${n.elementId ?? n.id}`;
    const byNameKey = n.name.trim() ? `${b}:mark:${n.name.trim().toUpperCase()}` : null;
    let entry = mergedMap.get(byIdKey);
    if (!entry && byNameKey) {
      const candidate = Array.from(mergedMap.values()).find(
        (m) => m.band === b && (m.cw?.node.name ?? m.hw?.node.name ?? "").trim().toUpperCase() === n.name.trim().toUpperCase() && (isHot ? !m.hw : !m.cw),
      );
      if (candidate) entry = candidate;
    }
    if (!entry) {
      entry = { key: byIdKey, elementId: n.elementId, band: b, order: orderSeq++ };
      mergedMap.set(byIdKey, entry);
    }
    const drop: FixtureDrop = { node: n, edge, devices: dropDevices, service: isHot ? "domestic_hot_water" : "domestic_cold_water" };
    if (isHot) {
      hasHot = true;
      entry.hw = drop;
    } else {
      entry.cw = drop;
    }
    if (edge?.label) {
      const info = ensureFloor(floorMap, b);
      if (!info.edge) info.edge = edge;
    }
  };

  const walkSubtree = (nodes: readonly DiagramNode[], isHot: boolean, topLevel: boolean, inheritedDevices: readonly DiagramNode[] = []) => {
    let seenNonDevice = !topLevel;
    let pendingDropDevices: DiagramNode[] = [...inheritedDevices];
    let lastTransitionEdge: DiagramEdge | undefined;

    for (const s of nodes) {
      // Dedicated DHWR branch or child: route to HWR loop instead of collapsing into HW!
      if (s.service === "domestic_hot_water_return") {
        walkHwrSubtree([s]);
        continue;
      }

      const b = band(s);
      const nodeIsHot = isHot || s.service === "domestic_hot_water";
      if (nodeIsHot) hasHot = true;

      // Capture service size/load at entry, and main interior header size right after entry devices!
      if (s.feed) {
        const loadN = parseLoadNumber(s.feed.load);
        if (!nodeIsHot) {
          if (!entryEdge && topLevel) entryEdge = s.feed;
          if (!serviceSize && topLevel && s.feed.label) serviceSize = s.feed.label;
          if (seenNonDevice && topLevel && !mainSizeAfterEntry && s.feed.label) mainSizeAfterEntry = s.feed.label;
          if (loadN > cwTotalNum) {
            cwTotalNum = loadN;
            cwTotalLoad = s.feed.load;
          }
        } else {
          if (loadN > hwTotalNum) {
            hwTotalNum = loadN;
            hwTotalLoad = s.feed.load;
            if (s.feed.label) hwTotalSize = s.feed.label;
          } else if (!hwTotalSize && s.feed.label) {
            hwTotalSize = s.feed.label;
          }
        }
      }

      if (s.role === "device") {
        // Anonymous pipe reducer/transition fitting: remember its upstream edge (size/elementIds) so the terminal after it doesn't lose its label!
        if (s.lines.length === 0) {
          if (s.feed?.label) {
            lastTransitionEdge = s.feed;
            if (topLevel && seenNonDevice && !nodeIsHot && !mainSizeAfterEntry) mainSizeAfterEntry = s.feed.label;
          }
          continue;
        }
        const tankKind = auxiliaryTankKindOf(s);
        if (tankKind) {
          addAuxTank(tankKind, s, s.feed, [], nodeIsHot);
          continue;
        }
        const dk = waterDeviceKindOf(s);
        const isMainTrunkEntryDevice =
          topLevel &&
          !nodeIsHot &&
          (!seenNonDevice || ((dk === "rpz" || dk === "dcva" || dk === "water_meter" || dk === "prv") && heaters.length === 0 && mergedMap.size === 0));
        if (isMainTrunkEntryDevice) {
          entryDevices.push(s);
          if (s.feed?.label && !serviceSize) serviceSize = s.feed.label;
        } else {
          pendingDropDevices.push(s);
        }
        continue;
      }

      // Never let an upstream street OPEN END or end CAP flip `seenNonDevice` and demote a main-trunk RPZ/meter into a fixture drop!
      if (s.role === "terminal" && isCapOrOpen(s)) {
        if (s.name.toUpperCase() === "CAP") {
          const info = ensureFloor(nodeIsHot ? hwFloorInfo : cwFloorInfo, b);
          info.hasCap = true;
          info.capNode = s;
        }
        continue;
      }

      seenNonDevice = true;
      const effectiveFeed = s.feed?.label ? s.feed : (lastTransitionEdge ?? s.feed);
      lastTransitionEdge = undefined;

      if (s.role === "terminal") {
        if (!nodeIsHot && isHeaterNode(s)) {
          const hwKids = s.children.filter((c) => c.service === "domestic_hot_water");
          const hwrKids = s.children.filter((c) => c.service === "domestic_hot_water_return");
          const hwFirstEdge = hwKids[0]?.feed;
          heaters.push({ node: s, band: equipmentBand(s), cwEdge: effectiveFeed, hwRootEdge: hwFirstEdge, cwDevices: pendingDropDevices });
          pendingDropDevices = [];
          if (hwKids.length > 0) {
            hasHot = true;
            walkSubtree(hwKids, true, false);
          }
          if (hwrKids.length > 0) {
            walkHwrSubtree(hwrKids);
          }
        } else {
          addFixture(s, effectiveFeed, pendingDropDevices, nodeIsHot);
          pendingDropDevices = [];
          if (s.children.length > 0) walkSubtree(s.children, nodeIsHot, false);
        }
        continue;
      }

      // Branch node: notice `s.feed` is the UPSTREAM trunk leading to the tee, while `s.children[0].feed` is the ACTUAL branch/riser pipe leaving the tee!
      const branchDevices = pendingDropDevices;
      pendingDropDevices = [];
      if (s.children.length > 0) {
        const last = s.children[s.children.length - 1];
        const isPureDrop =
          s.children.length > 1 &&
          last?.role === "terminal" &&
          last.children.length === 0 &&
          s.children.slice(0, -1).every((k) => k.role === "device");
        if (isPureDrop && last) {
          const devs = [...branchDevices, ...s.children.slice(0, -1).filter((k) => k.lines.length > 0)];
          const dropEdge = s.children[0]?.feed?.label ? s.children[0].feed : (last.feed?.label ? last.feed : effectiveFeed);
          addFixture(last, dropEdge, devs, nodeIsHot);
        } else {
          // Record the ACTUAL riser/header pipe size & load entering the child floor (from `s.children[0].feed`, NOT the parent trunk `s.feed`!)
          const firstKid = s.children[0]!;
          const targetBand = band(firstKid);
          if (firstKid.feed) {
            recordFloorPipe(nodeIsHot ? hwFloorInfo : cwFloorInfo, targetBand, firstKid.feed);
          }
          walkSubtree(s.children, nodeIsHot, false, branchDevices);
        }
      }
    }
  };

  if (root.service === "domestic_hot_water_return") {
    walkHwrSubtree(root.children);
  } else {
    walkSubtree(root.children, root.service === "domestic_hot_water", true);
  }
  for (const hwrRoot of extraHwrRoots) {
    if (hwrRoot.role === "source") {
      const rootDk = waterDeviceKindOf(hwrRoot);
      if (rootDk === "recirc_pump" || rootDk === "check_valve" || rootDk === "balancing_valve") {
        addHwrDevice(hwrRoot);
      }
    }
    walkHwrSubtree(hwrRoot.children);
  }

  // Organize unique fixtures by floor band and compute EXACT cumulative floor/riser WFU loads from bottom to top!
  const fixturesByBand = new Map<number, MergedFixture[]>();
  Array.from(mergedMap.values()).forEach((f) => {
    const arr = fixturesByBand.get(f.band) ?? [];
    arr.push(f);
    fixturesByBand.set(f.band, arr);
  });

  // Sort each floor: CW-only fixtures (left), CW+HW shared fixtures (right)
  Array.from(fixturesByBand.entries()).forEach(([b, list]) => {
    list.sort((a, bFix) => {
      const group = (x: MergedFixture) => (x.cw && !x.hw ? 0 : x.cw && x.hw ? 1 : 2);
      return group(a) - group(bFix) || a.order - bFix.order;
    });
    const cwSum = list.reduce((s, f) => s + (f.cw ? parseLoadNumber(f.cw.node.lines[1]?.text) : 0), 0);
    const hwSum = list.reduce((s, f) => s + (f.hw ? parseLoadNumber(f.hw.node.lines[1]?.text) : 0), 0);
    if (cwSum > 0) {
      const info = ensureFloor(cwFloorInfo, b);
      // On upper floors, always display the exact floor/riser WFU load (never leaked L1 total!)
      if (b !== rootBand) {
        info.loadNum = cwSum;
        info.load = formatWfu(cwSum);
      } else if (cwSum > info.loadNum) {
        info.loadNum = cwSum;
        info.load = formatWfu(cwSum);
      }
    }
    if (hwSum > 0) {
      const info = ensureFloor(hwFloorInfo, b);
      if (b !== rootBand) {
        info.loadNum = hwSum;
        info.load = formatWfu(hwSum);
      } else if (hwSum > info.loadNum) {
        info.loadNum = hwSum;
        info.load = formatWfu(hwSum);
      }
    }
  });

  // On rootBand, ensure the main header carries the true building CW & HW total WFU and post-entry pipe size
  const rootCwInfo = ensureFloor(cwFloorInfo, rootBand);
  if (mainSizeAfterEntry) rootCwInfo.size = mainSizeAfterEntry;
  else if (!rootCwInfo.size && serviceSize) rootCwInfo.size = serviceSize;
  if (cwTotalLoad) {
    rootCwInfo.load = cwTotalLoad;
    rootCwInfo.loadNum = cwTotalNum;
  }
  if (hasHot) {
    const rootHwInfo = ensureFloor(hwFloorInfo, rootBand);
    if (hwTotalSize) rootHwInfo.size = hwTotalSize;
    if (hwTotalLoad) {
      rootHwInfo.load = hwTotalLoad;
      rootHwInfo.loadNum = hwTotalNum;
    }
  }

  return {
    root,
    rootBand,
    entryDevices,
    entryEdge,
    serviceSize,
    mainSizeAfterEntry: mainSizeAfterEntry ?? serviceSize,
    cwTotalLoad,
    hwTotalLoad,
    hwTotalSize,
    heaters,
    auxiliaryTanks,
    fixturesByBand,
    cwFloorInfo,
    hwFloorInfo,
    hwrFloorInfo,
    hwrDevices,
    hwrMainEdge,
    hwrSize,
    hwrLoad,
    hasHot,
    hasHwr,
    usedUnknown,
  };
}

function circlePts(c: Vec2, r: number, steps = 16): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push(round({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }));
  }
  return pts;
}

/** Directional flow chevron on DHWR lines (`dir`: left, right, up, or down). */
function drawReturnChevron(items: OneLineItem[], tip: Vec2, dir: "left" | "right" | "down" | "up", nodeId: string): void {
  const len = 2.2;
  const half = 1.1;
  const pts: Vec2[] =
    dir === "left"
      ? [round({ x: tip.x + len, y: tip.y + half }), round(tip), round({ x: tip.x + len, y: tip.y - half })]
      : dir === "right"
        ? [round({ x: tip.x - len, y: tip.y + half }), round(tip), round({ x: tip.x - len, y: tip.y - half })]
        : dir === "up"
          ? [round({ x: tip.x - half, y: tip.y - len }), round(tip), round({ x: tip.x + half, y: tip.y - len })]
          : [round({ x: tip.x - half, y: tip.y + len }), round(tip), round({ x: tip.x + half, y: tip.y + len })];
  items.push({ shape: "polyline", points: pts, weight: "thin", nodeId });
}

/** Place evenly spaced return-flow chevrons along a DHWR segment, skipping any coordinate near a crossing pipe or floor datum line. */
function drawSpacedReturnChevrons(
  items: OneLineItem[],
  a: Vec2,
  b: Vec2,
  nodeId: string,
  spacingMm = 24,
  avoidCoords: readonly number[] = [],
): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 7.5) return;
  const horiz = Math.abs(dx) >= Math.abs(dy);
  const dir: "left" | "right" | "down" | "up" = horiz ? (dx < 0 ? "left" : "right") : dy < 0 ? "down" : "up";
  const count = Math.max(1, Math.min(4, Math.floor(len / spacingMm)));
  const isClear = (coord: number): boolean => avoidCoords.every((av) => Math.abs(coord - av) >= 4.2);
  for (let i = 1; i <= count; i++) {
    let t = i / (count + 1);
    let px = a.x + dx * t;
    let py = a.y + dy * t;
    const coord = horiz ? px : py;
    if (!isClear(coord)) {
      let nudged = false;
      for (const delta of [4.5, -4.5, 8.0, -8.0]) {
        const candT = t + delta / len;
        if (candT <= 0.12 || candT >= 0.88) continue;
        const cpx = a.x + dx * candT;
        const cpy = a.y + dy * candT;
        if (isClear(horiz ? cpx : cpy)) {
          t = candT;
          px = cpx;
          py = cpy;
          nudged = true;
          break;
        }
      }
      if (!nudged) continue;
    }
    drawReturnChevron(items, { x: px, y: py }, dir, nodeId);
  }
}

/** Draws crisp ASPE inline device symbols for full backflow taxonomy (RPZ/DCVA/PVB/AVB/Air Gap), PRV, Meter, Recirc Pump, Check/Balancing/Shutoff Valves. */
function drawInlineDevice(items: OneLineItem[], s: DiagramNode, c: Vec2, below = true, flowDir: 1 | -1 = 1): void {
  const dk = waterDeviceKindOf(s);
  const label = deviceLabelText(s, dk);
  if (dk === "water_meter" || dk === "gas_meter") {
    const r = 3.2;
    items.push({ shape: "polyline", points: circlePts(c, r), closed: true, weight: "medium", nodeId: s.id });
    items.push({ shape: "text", at: round({ x: c.x - 2.6, y: c.y + 1.55 }), widthMm: 5.2, lines: [{ text: "M", bold: true }], nodeId: s.id, role: "note", align: "center" });
    const h = oneLineTextHeight([{ text: label }], 18);
    items.push({ shape: "text", at: round({ x: c.x - 9, y: below ? c.y - r - 1.2 : c.y + r + 1.0 + h }), widthMm: 18, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "rpz") {
    // ASPE RPZ: twin opposing check triangles + isolation bars + bottom differential relief-valve drain port, air-gap & open drain funnel
    const hw = 4.2;
    const hh = 2.4;
    const dropBot = c.y - hh - 2.0;
    items.push(
      { shape: "polyline", points: [round({ x: c.x - hw, y: c.y + hh }), round({ x: c.x - hw, y: c.y - hh }), round({ x: c.x, y: c.y })], closed: true, weight: "medium", nodeId: s.id },
      { shape: "polyline", points: [round({ x: c.x + hw, y: c.y + hh }), round({ x: c.x + hw, y: c.y - hh }), round({ x: c.x, y: c.y })], closed: true, weight: "medium", nodeId: s.id },
      // Relief valve discharge stem + horizontal port nozzle lip
      { shape: "line", points: [round({ x: c.x, y: c.y }), round({ x: c.x, y: dropBot })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x - 1.0, y: dropBot }), round({ x: c.x + 1.0, y: dropBot })], weight: "medium", nodeId: s.id },
      // Open air-gap drain funnel beneath relief port + indirect drain tailpiece
      { shape: "polyline", points: [round({ x: c.x - 1.8, y: dropBot - 0.8 }), round({ x: c.x, y: dropBot - 2.4 }), round({ x: c.x + 1.8, y: dropBot - 0.8 })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x, y: dropBot - 2.4 }), round({ x: c.x, y: dropBot - 3.6 })], weight: "thin", nodeId: s.id },
    );
    const h = oneLineTextHeight([{ text: label }], 18);
    items.push({ shape: "text", at: round({ x: c.x - 9, y: below ? dropBot - 5.4 : c.y + hh + 1.2 + h }), widthMm: 18, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "dcva") {
    // ASPE DCVA: double check valve assembly (two check triangles + center bar, NO relief drop)
    const hw = 4.2;
    const hh = 2.2;
    items.push(
      { shape: "polyline", points: [round({ x: c.x - hw, y: c.y + hh }), round({ x: c.x - hw, y: c.y - hh }), round({ x: c.x, y: c.y })], closed: true, weight: "medium", nodeId: s.id },
      { shape: "polyline", points: [round({ x: c.x, y: c.y + hh }), round({ x: c.x, y: c.y - hh }), round({ x: c.x + hw, y: c.y })], closed: true, weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x + hw, y: c.y - hh }), round({ x: c.x + hw, y: c.y + hh })], weight: "medium", nodeId: s.id },
    );
    const h = oneLineTextHeight([{ text: label }], 18);
    items.push({ shape: "text", at: round({ x: c.x - 9, y: below ? c.y - hh - 1.6 : c.y + hh + 1.2 + h }), widthMm: 18, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "pvb") {
    // ASPE PVB: pressure vacuum breaker — inlet/outlet isolation ticks + vertical bonnet stem + domed air-inlet umbrella hood
    const hw = 3.4;
    const stemTop = c.y + 3.4;
    items.push(
      { shape: "line", points: [round({ x: c.x - hw, y: c.y }), round({ x: c.x + hw, y: c.y })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x - hw, y: c.y - 1.5 }), round({ x: c.x - hw, y: c.y + 1.5 })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x + hw, y: c.y - 1.5 }), round({ x: c.x + hw, y: c.y + 1.5 })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x, y: c.y }), round({ x: c.x, y: stemTop })], weight: "medium", nodeId: s.id },
      {
        shape: "polyline",
        points: [
          round({ x: c.x - 2.6, y: stemTop - 0.6 }),
          round({ x: c.x - 1.8, y: stemTop + 1.2 }),
          round({ x: c.x, y: stemTop + 1.8 }),
          round({ x: c.x + 1.8, y: stemTop + 1.2 }),
          round({ x: c.x + 2.6, y: stemTop - 0.6 }),
        ],
        weight: "medium",
        nodeId: s.id,
      },
      { shape: "line", points: [round({ x: c.x - 1.8, y: stemTop - 0.6 }), round({ x: c.x + 1.8, y: stemTop - 0.6 })], weight: "thin", nodeId: s.id },
    );
    const h = oneLineTextHeight([{ text: label }], 16);
    items.push({ shape: "text", at: round({ x: c.x - 8, y: below ? c.y - 2.6 : stemTop + 2.6 + h }), widthMm: 16, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "avb") {
    // ASPE AVB: atmospheric vacuum breaker — compact hood/bell cap over vertical neck
    const hw = 2.8;
    const hoodY = c.y + 2.6;
    items.push(
      { shape: "line", points: [round({ x: c.x - hw, y: c.y }), round({ x: c.x + hw, y: c.y })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x, y: c.y }), round({ x: c.x, y: hoodY })], weight: "medium", nodeId: s.id },
      {
        shape: "polyline",
        points: [round({ x: c.x - 2.2, y: hoodY - 0.5 }), round({ x: c.x, y: hoodY + 1.6 }), round({ x: c.x + 2.2, y: hoodY - 0.5 })],
        weight: "medium",
        nodeId: s.id,
      },
    );
    const h = oneLineTextHeight([{ text: label }], 16);
    items.push({ shape: "text", at: round({ x: c.x - 8, y: below ? c.y - 2.0 : hoodY + 2.2 + h }), widthMm: 16, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "air_gap") {
    // ASPE Air Gap: upper discharge nozzle ending cleanly above a visible air gap over an open receptor funnel
    const hw = 3.2;
    items.push(
      // Incoming elbow dropping to discharge nozzle
      { shape: "polyline", points: [round({ x: c.x - hw, y: c.y }), round({ x: c.x, y: c.y }), round({ x: c.x, y: c.y - 1.2 })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x - 0.9, y: c.y - 1.2 }), round({ x: c.x + 0.9, y: c.y - 1.2 })], weight: "heavy", nodeId: s.id },
      // Visible 1.8 mm vertical air gap (NO line bridging!) above open receptor cup + outgoing stub
      { shape: "polyline", points: [round({ x: c.x - 1.6, y: c.y - 3.0 }), round({ x: c.x, y: c.y - 4.4 }), round({ x: c.x + 1.6, y: c.y - 3.0 })], weight: "medium", nodeId: s.id },
      { shape: "polyline", points: [round({ x: c.x, y: c.y - 4.4 }), round({ x: c.x + hw, y: c.y - 4.4 }), round({ x: c.x + hw, y: c.y })], weight: "thin", nodeId: s.id },
    );
    const h = oneLineTextHeight([{ text: label }], 18);
    items.push({ shape: "text", at: round({ x: c.x - 9, y: below ? c.y - 5.2 : c.y + 1.6 + h }), widthMm: 18, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "prv" || dk === "gas_regulator") {
    // ASPE Pressure Reducing Valve (PRV): bowtie + vertical stem + domed spring bonnet
    const hw = 3.0;
    const hh = 1.8;
    const stemTop = c.y + 3.2;
    const domeR = 2.0;
    items.push(
      {
        shape: "polyline",
        points: [
          round({ x: c.x - hw, y: c.y + hh }),
          round({ x: c.x - hw, y: c.y - hh }),
          round({ x: c.x + hw, y: c.y + hh }),
          round({ x: c.x + hw, y: c.y - hh }),
        ],
        closed: true,
        weight: "medium",
        nodeId: s.id,
      },
      { shape: "line", points: [round({ x: c.x, y: c.y }), round({ x: c.x, y: stemTop })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x - domeR, y: stemTop }), round({ x: c.x + domeR, y: stemTop })], weight: "medium", nodeId: s.id },
      {
        shape: "polyline",
        points: [
          round({ x: c.x - domeR, y: stemTop }),
          round({ x: c.x - domeR * 0.7, y: stemTop + domeR * 0.75 }),
          round({ x: c.x, y: stemTop + domeR }),
          round({ x: c.x + domeR * 0.7, y: stemTop + domeR * 0.75 }),
          round({ x: c.x + domeR, y: stemTop }),
        ],
        weight: "medium",
        nodeId: s.id,
      },
    );
    const h = oneLineTextHeight([{ text: label }], 16);
    items.push({ shape: "text", at: round({ x: c.x - 8, y: below ? c.y - hh - 1.4 : stemTop + domeR + 1.2 + h }), widthMm: 16, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "recirc_pump") {
    // ASPE Inline Recirculation Pump: circle + inscribed directional triangle pointing in flow direction
    const r = 3.0;
    items.push(
      { shape: "polyline", points: circlePts(c, r), closed: true, weight: "medium", nodeId: s.id },
      {
        shape: "polyline",
        points: [
          round({ x: c.x + flowDir * r * 0.85, y: c.y }),
          round({ x: c.x - flowDir * r * 0.65, y: c.y + r * 0.7 }),
          round({ x: c.x - flowDir * r * 0.65, y: c.y - r * 0.7 }),
        ],
        closed: true,
        weight: "medium",
        nodeId: s.id,
      },
    );
    const h = oneLineTextHeight([{ text: label }], 16);
    items.push({ shape: "text", at: round({ x: c.x - 8, y: below ? c.y - r - 1.2 : c.y + r + 1.0 + h }), widthMm: 16, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "check_valve") {
    // ASPE Check Valve (CV): end vertical bars + diagonal swing-check slash + flow dot
    const hw = 2.6;
    const hh = 1.8;
    const tipX = c.x + flowDir * hw;
    const tailX = c.x - flowDir * hw;
    items.push(
      { shape: "line", points: [round({ x: c.x - hw, y: c.y - hh }), round({ x: c.x - hw, y: c.y + hh })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: c.x + hw, y: c.y - hh }), round({ x: c.x + hw, y: c.y + hh })], weight: "medium", nodeId: s.id },
      { shape: "line", points: [round({ x: tailX, y: c.y + hh }), round({ x: tipX, y: c.y - hh })], weight: "medium", nodeId: s.id },
      { shape: "polyline", points: [round({ x: tipX - flowDir * 1.4, y: c.y - hh + 0.9 }), round({ x: tipX, y: c.y - hh }), round({ x: tipX - flowDir * 0.6, y: c.y - hh + 1.6 })], weight: "thin", nodeId: s.id },
    );
    const h = oneLineTextHeight([{ text: label }], 14);
    items.push({ shape: "text", at: round({ x: c.x - 7, y: below ? c.y - hh - 1.2 : c.y + hh + 1.0 + h }), widthMm: 14, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  if (dk === "balancing_valve") {
    // ASPE Balancing Valve / Circuit Setter (BV): bowtie + perpendicular stem + circular dial/ring
    const hw = 2.6;
    const hh = 1.8;
    items.push(
      {
        shape: "polyline",
        points: [
          round({ x: c.x - hw, y: c.y + hh }),
          round({ x: c.x - hw, y: c.y - hh }),
          round({ x: c.x + hw, y: c.y + hh }),
          round({ x: c.x + hw, y: c.y - hh }),
        ],
        closed: true,
        weight: "medium",
        nodeId: s.id,
      },
      { shape: "line", points: [round({ x: c.x, y: c.y }), round({ x: c.x, y: c.y + hh + 2.2 })], weight: "thin", nodeId: s.id },
      { shape: "polyline", points: circlePts({ x: c.x, y: c.y + hh + 3.2 }, 1.0, 10), closed: true, weight: "thin", nodeId: s.id },
    );
    const h = oneLineTextHeight([{ text: label }], 14);
    items.push({ shape: "text", at: round({ x: c.x - 7, y: below ? c.y - hh - 1.2 : c.y + hh + 4.8 + h }), widthMm: 14, lines: [{ text: label, bold: true }], nodeId: s.id, role: "note", align: "center" });
    return;
  }
  // Standard Shutoff Valve (SOV) bowtie
  const hw = 2.6;
  const hh = 1.8;
  items.push({
    shape: "polyline",
    points: [round({ x: c.x - hw, y: c.y + hh }), round({ x: c.x - hw, y: c.y - hh }), round({ x: c.x + hw, y: c.y + hh }), round({ x: c.x + hw, y: c.y - hh })],
    closed: true,
    weight: "medium",
    nodeId: s.id,
  });
  const h = oneLineTextHeight([{ text: label }], 14);
  items.push({ shape: "text", at: round({ x: c.x - 7, y: below ? c.y - hh - 1.2 : c.y + hh + 1.0 + h }), widthMm: 14, lines: [{ text: label }], nodeId: s.id, role: "note", align: "center" });
}

/** Draws an ASPE Thermal Expansion Tank (`ET-1`): vertical domed vessel with dashed internal diaphragm/bladder line. */
function drawExpansionTank(items: OneLineItem[], n: DiagramNode, cx: number, bottomY: number): void {
  const hw = EXP_TANK_W / 2;
  const dome = 1.8;
  const topY = bottomY + EXP_TANK_H;
  const midY = bottomY + EXP_TANK_H * 0.5;
  items.push(
    {
      shape: "polyline",
      points: [
        round({ x: cx - hw, y: bottomY + dome }),
        round({ x: cx - hw * 0.55, y: bottomY }),
        round({ x: cx + hw * 0.55, y: bottomY }),
        round({ x: cx + hw, y: bottomY + dome }),
        round({ x: cx + hw, y: topY - dome }),
        round({ x: cx + hw * 0.55, y: topY }),
        round({ x: cx - hw * 0.55, y: topY }),
        round({ x: cx - hw, y: topY - dome }),
      ],
      closed: true,
      weight: "medium",
      nodeId: n.id,
    },
    // Internal pre-charge bladder/diaphragm dashed curve
    {
      shape: "polyline",
      points: [
        round({ x: cx - hw, y: midY }),
        round({ x: cx - hw * 0.4, y: midY - 0.9 }),
        round({ x: cx + hw * 0.4, y: midY - 0.9 }),
        round({ x: cx + hw, y: midY }),
      ],
      weight: "thin",
      dashed: true,
      nodeId: n.id,
    },
  );
  const mark = n.lines[0]?.text ?? n.name.toUpperCase();
  items.push({
    shape: "text",
    at: round({ x: cx - 9, y: bottomY - 1.4 }),
    widthMm: 18,
    lines: [{ text: mark, bold: true }],
    nodeId: n.id,
    role: "equipment",
    align: "center",
  });
}

/** Draws an ASPE Buffer / Hot Water Storage Tank (`BT-1`): wide insulated domed vessel with top/bottom seams & stratification ticks. */
function drawBufferTank(items: OneLineItem[], n: DiagramNode, cx: number, bottomY: number): void {
  const hw = BUF_TANK_W / 2;
  const dome = 1.8;
  const topY = bottomY + BUF_TANK_H;
  items.push(
    {
      shape: "polyline",
      points: [
        round({ x: cx - hw, y: bottomY + dome }),
        round({ x: cx - hw * 0.6, y: bottomY }),
        round({ x: cx + hw * 0.6, y: bottomY }),
        round({ x: cx + hw, y: bottomY + dome }),
        round({ x: cx + hw, y: topY - dome }),
        round({ x: cx + hw * 0.6, y: topY }),
        round({ x: cx - hw * 0.6, y: topY }),
        round({ x: cx - hw, y: topY - dome }),
      ],
      closed: true,
      weight: "medium",
      nodeId: n.id,
    },
    { shape: "line", points: [round({ x: cx - hw, y: topY - dome }), round({ x: cx + hw, y: topY - dome })], weight: "thin", nodeId: n.id },
    { shape: "line", points: [round({ x: cx - hw, y: bottomY + dome }), round({ x: cx + hw, y: bottomY + dome })], weight: "thin", nodeId: n.id },
    // Subtle internal baffle/stratification ticks
    { shape: "line", points: [round({ x: cx - hw + 1.2, y: bottomY + BUF_TANK_H * 0.35 }), round({ x: cx - hw + 3.0, y: bottomY + BUF_TANK_H * 0.35 })], weight: "thin", nodeId: n.id },
    { shape: "line", points: [round({ x: cx + hw - 3.0, y: bottomY + BUF_TANK_H * 0.65 }), round({ x: cx + hw - 1.2, y: bottomY + BUF_TANK_H * 0.65 })], weight: "thin", nodeId: n.id },
  );
  const mark = n.lines[0]?.text ?? n.name.toUpperCase();
  items.push({
    shape: "text",
    at: round({ x: cx - hw + 0.5, y: bottomY + BUF_TANK_H / 2 + 1.5 }),
    widthMm: BUF_TANK_W - 1,
    lines: [{ text: mark, bold: true }],
    nodeId: n.id,
    role: "equipment",
    align: "center",
  });
  if (n.lines.length > 1) {
    items.push({
      shape: "text",
      at: round({ x: cx - 10, y: bottomY - 1.4 }),
      widthMm: 20,
      lines: n.lines.slice(1, 2),
      nodeId: n.id,
      role: "equipment",
      align: "center",
    });
  }
}

/** Draws an unmistakable ASPE cylindrical water heater tank (`WH-1` / `GWH`) with domed top/bottom caps. */
function drawWaterHeaterTank(items: OneLineItem[], n: DiagramNode, cx: number, bottomY: number): void {
  const hw = TANK_W / 2;
  const dome = 1.8;
  const topY = bottomY + TANK_H;
  items.push(
    {
      shape: "polyline",
      points: [
        round({ x: cx - hw, y: bottomY + dome }),
        round({ x: cx - hw * 0.6, y: bottomY }),
        round({ x: cx + hw * 0.6, y: bottomY }),
        round({ x: cx + hw, y: bottomY + dome }),
        round({ x: cx + hw, y: topY - dome }),
        round({ x: cx + hw * 0.6, y: topY }),
        round({ x: cx - hw * 0.6, y: topY }),
        round({ x: cx - hw, y: topY - dome }),
      ],
      closed: true,
      weight: "medium",
      nodeId: n.id,
    },
    { shape: "line", points: [round({ x: cx - hw, y: topY - dome }), round({ x: cx + hw, y: topY - dome })], weight: "thin", nodeId: n.id },
    { shape: "line", points: [round({ x: cx - hw, y: bottomY + dome }), round({ x: cx + hw, y: bottomY + dome })], weight: "thin", nodeId: n.id },
  );
  const mark = n.lines[0]?.text ?? n.name.toUpperCase();
  items.push({
    shape: "text",
    at: round({ x: cx - hw + 0.5, y: bottomY + TANK_H / 2 + 1.5 }),
    widthMm: TANK_W - 1,
    lines: [{ text: mark, bold: true }],
    nodeId: n.id,
    role: "equipment",
    align: "center",
  });
  if (n.lines.length > 1) {
    items.push({
      shape: "text",
      at: round({ x: cx - 10, y: bottomY - 1.4 }),
      widthMm: 20,
      lines: n.lines.slice(1, 2),
      nodeId: n.id,
      role: "equipment",
      align: "center",
    });
  }
}

/** Small solid tee junction dot on a water header or equipment return tie-in. */
function teeDot(items: OneLineItem[], at: Vec2, nodeId: string): void {
  const r = 0.75;
  items.push({
    shape: "polyline",
    points: [round({ x: at.x - r, y: at.y - r }), round({ x: at.x + r, y: at.y - r }), round({ x: at.x + r, y: at.y + r }), round({ x: at.x - r, y: at.y + r })],
    closed: true,
    weight: "heavy",
    nodeId,
  });
}

interface WaterTree {
  readonly root: DiagramNode;
  readonly extraHwr: DiagramNode[];
  returnHeaterId?: ElementId;
}

/** A pump can root its own tree. Join only at a shared physical heater, never by system sort order. */
function waterTrees(roots: readonly DiagramNode[]): WaterTree[] {
  const trees: WaterTree[] = [];
  const returns: DiagramNode[] = [];
  for (const root of roots) {
    if (root.service === "domestic_hot_water_return") returns.push(root);
    else trees.push({ root, extraHwr: [] });
  }
  if (!returns.length) return trees;

  const owners = new Map<ElementId, WaterTree | null>();
  const visit = (node: DiagramNode, fn: (node: DiagramNode) => void): void => {
    fn(node);
    for (const child of node.children) visit(child, fn);
  };
  for (const tree of trees) {
    visit(tree.root, (node) => {
      if (node.role !== "terminal" || !node.elementId || !isHeaterNode(node)) return;
      if (node.children.some((child) => child.service === "domestic_hot_water_return")) tree.returnHeaterId = node.elementId;
      owners.set(node.elementId, owners.has(node.elementId) ? null : tree);
    });
  }
  const ties = new Map<WaterTree, { id: ElementId; root: DiagramNode }[]>();
  for (const root of returns) {
    const matches = new Set<ElementId>();
    visit(root, (node) => {
      if (node.role === "terminal" && node.elementId && owners.has(node.elementId)) matches.add(node.elementId);
    });
    const [id] = matches;
    const owner = id && matches.size === 1 ? owners.get(id) : undefined;
    if (!owner || !id || owner.returnHeaterId) {
      trees.push({ root, extraHwr: [] });
      continue;
    }
    const candidates = ties.get(owner) ?? [];
    candidates.push({ id, root });
    ties.set(owner, candidates);
  }
  // A network can draw only one loop. Never collapse distinct pumps or choose one by order.
  for (const [tree, candidates] of ties) {
    if (candidates.length === 1) {
      tree.returnHeaterId = candidates[0]!.id;
      tree.extraHwr.push(candidates[0]!.root);
    } else {
      for (const { root } of candidates) trees.push({ root, extraHwr: [] });
    }
  }
  return trees;
}

export function layoutWaterRiser(roots: readonly DiagramNode[], levels: readonly RiserLevel[], opts: PipingLayoutOptions = {}): PipingLayout {
  const effectiveLevels = filterRiserLevels(levels, roots);
  const items: OneLineItem[] = [];
  const pipes: Record<string, PipeRef> = {};
  const ranges: Record<string, readonly [number, number]> = {};
  const entries: Record<string, Vec2> = {};
  const nodes: Array<{ id: string; kind: DiagramNode["kind"]; name: string; center: Vec2; depth: number }> = [];
  const placedBoxes: RectBox[] = [];
  let usedUnknown = false;
  let pieceNo = 0;

  const pins = opts.pins;
  const pinOf = (n: DiagramNode, snapToHeader = false): Vec2 => {
    const p = pins?.[n.id] ?? (n.elementId ? pins?.[n.elementId] : undefined);
    if (!p) return { x: 0, y: 0 };
    const raw = { x: p.dx, y: p.dy };
    return snapToHeader ? snapHeaderPin(raw, 3.0) : raw;
  };
  const isPinned = (n: DiagramNode): boolean => {
    const p = pinOf(n);
    return Math.abs(p.x) > 0.01 || Math.abs(p.y) > 0.01;
  };

  const floorY = (b: number) => -(b + 1) * ROW;
  const cwHeaderY = (b: number) => floorY(b) + 52; // 24 mm cleanly below next floor datum line!
  const hwHeaderY = (b: number) => floorY(b) + 37; // 15 mm cleanly below CW header!
  const hwrHeaderY = (b: number) => floorY(b) + 27; // 10 mm cleanly below HW header, 7.5 mm above fixtures!
  const fixtureY = (b: number) => floorY(b) + 14;
  const datumYs = effectiveLevels.map((_, i) => floorY(i));
  const hitsDatumLine = (box: RectBox, margin = 2.5): boolean => datumYs.some((dy) => box.minY < dy + margin && box.maxY > dy - margin);

  const pipeSeg = (ownerId: string, ownerName: string, edge: DiagramEdge | undefined, a: Vec2, b: Vec2, dashed: boolean, weight: Pen = "medium", sysCode?: string): { pa: Vec2; pb: Vec2; nodeId: string } | null => {
    const pa = round(a);
    const pb = round(b);
    if (Math.abs(pa.x - pb.x) < 0.01 && Math.abs(pa.y - pb.y) < 0.01) return null;
    const id = `pipe:${ownerId}:${pieceNo++}`;
    const ids = edge?.elementIds ?? (edge?.linkId ? [edge.linkId] : []);
    const code = sysCode ?? (dashed ? "HW" : "CW");
    if (ids[0]) pipes[id] = { elementId: ids[0], elementIds: ids, name: `${edge?.label ? `${edge.label} ` : ""}${code} pipe${ownerName ? ` to ${ownerName}` : ""}` };
    items.push({ shape: "line", points: [pa, pb], weight, nodeId: id, ...(dashed ? { dashed: true } : {}) });
    return { pa, pb, nodeId: id };
  };

  const pipeOrtho = (
    ownerId: string,
    ownerName: string,
    edge: DiagramEdge | undefined,
    a: Vec2,
    b: Vec2,
    dashed: boolean,
    weight: Pen = "medium",
    sysCode?: string,
    mode: "z_horiz" | "z_vert" | "l_hv" | "l_vh" = "z_horiz",
    addChevrons = false,
    avoidCoords: readonly number[] = [],
  ): { pa: Vec2; pb: Vec2; nodeId: string } | null => {
    const segs = orthogonalSegments(a, b, mode);
    let longest: { pa: Vec2; pb: Vec2; nodeId: string } | null = null;
    let bestLen = -1;
    for (const [sa, sb] of segs) {
      const drawn = pipeSeg(ownerId, ownerName, edge, sa, sb, dashed, weight, sysCode);
      if (!drawn) continue;
      if (addChevrons) drawSpacedReturnChevrons(items, drawn.pa, drawn.pb, drawn.nodeId, 24, avoidCoords);
      const len = Math.hypot(drawn.pb.x - drawn.pa.x, drawn.pb.y - drawn.pa.y);
      if (len > bestLen) {
        bestLen = len;
        longest = drawn;
      }
    }
    return longest;
  };

  const labelAbove = (
    anchorNodeId: string,
    text: string,
    xLeft: number,
    lineY: number,
    _spanHintMm: number,
    extraGap = 1.6,
    leaderTarget?: Vec2,
    forceLeader = false,
  ) => {
    if (!text) return;
    const w = tightTextWidth([text], 12, 42);
    const lines: OneLineTextLine[] = [{ text }];
    const h = oneLineTextHeight(lines, w);
    const baseId = anchorNodeId.startsWith("pipe:") ? anchorNodeId : `pipe:${anchorNodeId}`;

    const candidates: Array<{ readonly x: number; readonly y: number; readonly displaced: boolean }> = [
      { x: xLeft, y: lineY + h + extraGap, displaced: forceLeader },
      { x: xLeft + 8, y: lineY + h + extraGap, displaced: forceLeader },
      { x: xLeft - 8, y: lineY + h + extraGap, displaced: forceLeader },
      { x: xLeft + 20, y: lineY + h + extraGap, displaced: forceLeader },
      { x: xLeft - 20, y: lineY + h + extraGap, displaced: forceLeader },
      { x: xLeft + 34, y: lineY + h + extraGap, displaced: forceLeader },
      { x: xLeft - 34, y: lineY + h + extraGap, displaced: forceLeader },
      // Stack a crowded header above the first callout before using the space
      // below the pipe, where its fixture drop and size label will be drawn.
      { x: xLeft + 8, y: lineY + 2 * h + extraGap + 1, displaced: true },
      { x: xLeft, y: lineY - 2.0, displaced: true },
      { x: xLeft + 10, y: lineY - 2.0, displaced: true },
      { x: xLeft, y: lineY + h + extraGap + 4.0, displaced: true },
    ];
    let chosen = candidates[0]!;
    let chosenBox: RectBox = { minX: chosen.x, maxX: chosen.x + w, minY: chosen.y - h, maxY: chosen.y };
    for (const c of candidates) {
      const box: RectBox = { minX: c.x, maxX: c.x + w, minY: c.y - h, maxY: c.y };
      if (!hitsDatumLine(box, 2.0) && !placedBoxes.some((b) => rectsOverlap(box, b, 0.8))) {
        chosen = c;
        chosenBox = box;
        break;
      }
    }
    items.push({ shape: "text", at: round({ x: chosen.x, y: chosen.y }), widthMm: w, lines, nodeId: `${baseId}:lbl:${pieceNo++}`, role: "device" });
    if (leaderTarget && (chosen.displaced || forceLeader)) {
      const pts = orthogonalLeaderPoints(
        { minX: chosenBox.minX, maxX: chosenBox.maxX, midY: (chosenBox.minY + chosenBox.maxY) / 2 },
        leaderTarget,
        placedBoxes,
      );
      if (pts.length >= 2) {
        items.push({ shape: "polyline", points: pts, weight: "thin", endDot: true, nodeId: `${baseId}:ldr:${pieceNo++}` });
      }
    }
    placedBoxes.push(chosenBox);
  };

  const labelSide = (anchorNodeId: string, textLines: readonly string[], xLine: number, midY: number, side: "left" | "right", maxW = 28) => {
    const clean = textLines.filter(Boolean);
    if (clean.length === 0) return;
    const w = tightTextWidth(clean, 9, Math.min(maxW, 38));
    const lines: OneLineTextLine[] = clean.map((text) => ({ text }));
    const h = oneLineTextHeight(lines, w);
    const primaryX = side === "right" ? xLine + 1.4 : xLine - w - 1.4;
    const altX = side === "right" ? xLine - w - 1.4 : xLine + 1.4;
    const candidates: Array<{ readonly x: number; readonly y: number; readonly displaced: boolean }> = [
      { x: primaryX, y: midY + h / 2, displaced: false },
      { x: altX, y: midY + h / 2, displaced: false },
      { x: primaryX, y: midY + h / 2 + 4.5, displaced: true },
      { x: primaryX, y: midY + h / 2 - 4.5, displaced: true },
    ];
    let chosen = candidates[0]!;
    let chosenBox: RectBox = { minX: chosen.x, maxX: chosen.x + w, minY: chosen.y - h, maxY: chosen.y };
    for (const c of candidates) {
      const box: RectBox = { minX: c.x, maxX: c.x + w, minY: c.y - h, maxY: c.y };
      if (!hitsDatumLine(box, 1.5) && !placedBoxes.some((b) => rectsOverlap(box, b, 0.5))) {
        chosen = c;
        chosenBox = box;
        break;
      }
    }
    const baseId = anchorNodeId.startsWith("pipe:") ? anchorNodeId : `pipe:${anchorNodeId}`;
    items.push({
      shape: "text",
      at: round({ x: chosen.x, y: chosen.y }),
      widthMm: w,
      lines,
      nodeId: `${baseId}:lbl:${pieceNo++}`,
      role: "device",
      ...(chosen.x < xLine ? { align: "center" as const } : {}),
    });
    if (chosen.displaced) {
      const pts = orthogonalLeaderPoints(
        { minX: chosenBox.minX, maxX: chosenBox.maxX, midY: (chosenBox.minY + chosenBox.maxY) / 2 },
        { x: xLine, y: midY },
        placedBoxes,
      );
      if (pts.length >= 2) {
        items.push({ shape: "polyline", points: pts, weight: "thin", endDot: true, nodeId: `${baseId}:ldr:${pieceNo++}` });
      }
    }
    placedBoxes.push(chosenBox);
  };

  const labels = opts.labels ?? ["size", "load"];
  const showSize = labels.includes("size");
  const showLoad = labels.includes("load");
  const showLength = labels.includes("length");
  const showCapacity = opts.showCapacity === true;
  const highlightCriticalPath = opts.highlightCriticalPath === true;

  // Resolve live hydraulic water report when model elements are available (for showCapacity & highlightCriticalPath)
  const waterReports: WaterReport[] = [];
  if ((showCapacity || highlightCriticalPath) && opts.elements) {
    for (const el of Object.values(opts.elements)) {
      if (el.kind === "mep_system" && (el.systemKind === "domestic_cold_water" || el.systemKind === "domestic_hot_water")) {
        const rep = waterReportOf(opts.elements, el.id);
        if (rep) waterReports.push(rep);
      }
    }
  }
  const primaryWaterReport: WaterReport | null =
    waterReports.find((r) => r.critical !== null) ?? waterReports[0] ?? null;

  const activeCurveId = primaryWaterReport?.method.demandCurve;
  const activeCurveTable = isAshraeCurveId(activeCurveId) ? ASHRAE_CURVE_POINTS[activeCurveId] : null;
  const formatWfuWithCapacity = (loadText: string | undefined, fallbackWsfu = 0): string => {
    const wsfu = parseLoadNumber(loadText) || fallbackWsfu;
    if (!(wsfu > 0)) return showLoad && loadText ? loadText : "";
    if (!showCapacity) return showLoad ? (loadText || formatWfu(wsfu)) : "";
    const gpm =
      primaryWaterReport && Math.abs(wsfu - primaryWaterReport.totalFixtureUnits) < 0.5
        ? Math.round(primaryWaterReport.peakGpm * 10) / 10
        : activeCurveTable
          ? Math.round((interpolateTable(activeCurveTable, wsfu) ?? 0) * 10) / 10
          : Math.round(hunterStyleGpm(wsfu) * 10) / 10;
    return `${Math.round(wsfu * 100) / 100} WSFU (${gpm} gpm)`;
  };

  const lengthSuffix = (edge: DiagramEdge | undefined): string => {
    if (!showLength || !edge?.lengthFt) return "";
    return edgeLengthText(edge, opts.units);
  };

  /** Draws a clean, continuous PE-grade critical-path overlay: bold heavy mitered solid line from entry through critical fixture. */
  const drawCriticalChain = (pts: readonly Vec2[], nodeId: string): void => {
    const clean: Vec2[] = [];
    for (const p of pts) {
      const rp = round(p);
      const prev = clean[clean.length - 1];
      if (!prev || Math.hypot(rp.x - prev.x, rp.y - prev.y) > 0.2) clean.push(rp);
    }
    if (clean.length < 2) return;
    items.push({ shape: "polyline", points: clean, weight: "heavy", nodeId: `${nodeId}:crit-main` });
  };

  let originX = LEFT + 6;
  let previousStart = 0;
  const sourceGap = 2.5;
  let anyHot = false;
  let anyHwr = false;

  for (const { root, extraHwr, returnHeaterId } of waterTrees(roots)) {
    const net = extractWaterNetwork(root, effectiveLevels, extraHwr);
    if (net.usedUnknown) usedUnknown = true;
    if (net.hasHot) anyHot = true;
    if (net.hasHwr) anyHwr = true;
    const rootIsHotOnly = root.service === "domestic_hot_water";
    const rootIsHwrOnly = root.service === "domestic_hot_water_return";

    const activeBands = new Set<number>([net.rootBand]);
    Array.from(net.fixturesByBand.keys()).forEach((b) => activeBands.add(b));
    for (const h of net.heaters) activeBands.add(h.band);
    for (const t of net.auxiliaryTanks) activeBands.add(t.band);
    Array.from(net.hwrFloorInfo.keys()).forEach((b) => activeBands.add(b));
    const sortedBands = Array.from(activeBands).sort((a, b) => b - a);
    const hasUpperCw = Array.from(net.fixturesByBand.entries()).some(([b, list]) => b !== net.rootBand && list.some((f) => f.cw));
    const hasUpperHw = Array.from(net.fixturesByBand.entries()).some(([b, list]) => b !== net.rootBand && list.some((f) => f.hw));
    const hasUpperHwr = net.hasHwr && (hasUpperHw || Array.from(net.hwrFloorInfo.keys()).some((b) => b !== net.rootBand));

    let maxCwOnly = 0;
    let maxHotGroup = 0;
    Array.from(net.fixturesByBand.values()).forEach((list) => {
      const cwOnly = list.filter((f) => f.cw && !f.hw).length;
      const hotGrp = list.filter((f) => f.hw).length;
      maxCwOnly = Math.max(maxCwOnly, cwOnly);
      maxHotGroup = Math.max(maxHotGroup, hotGrp);
    });

    const rootLines = root.lines.slice(0, 3);
    const rootW = tightTextWidth(
      rootLines.map((l) => l.text),
      18,
      LEFT - 4,
    );
    // A short hot-water header can put its callout beyond the last fixture.
    // Leave room for the new source caption to the left of its connection.
    // Each completed tree is measured once, including its leaders and text.
    if (items.length > 0) {
      const right = oneLineItemsExtent(items.slice(previousStart)).max.x;
      originX = Math.max(originX, right + sourceGap + rootW + 2);
    }
    previousStart = items.length;

    let cursorX = originX;
    const serviceX = cursorX;
    cursorX += 14;

    const deviceStep = opts.compact ? 16 : DEVICE_STEP;
    const heaterStep = opts.compact ? 19 : 26;
    const auxTankStep = opts.compact ? 16 : 22;

    const deviceXs: number[] = [];
    for (let i = 0; i < net.entryDevices.length; i++) {
      deviceXs.push(cursorX + 6);
      cursorX += deviceStep;
    }

    const heaterXs: number[] = [];
    for (let i = 0; i < net.heaters.length; i++) {
      heaterXs.push(cursorX + 10);
      cursorX += heaterStep;
    }

    const auxTankXs: number[] = [];
    for (let i = 0; i < net.auxiliaryTanks.length; i++) {
      auxTankXs.push(cursorX + 10);
      cursorX += auxTankStep;
    }

    const col = opts.compact ? 16 : COL;
    const shaftW = opts.compact ? 16 : SHAFT_W;

    const cwRiserX = hasUpperCw ? cursorX + 4 : null;
    if (hasUpperCw) cursorX += shaftW + 4;

    const cwOnlyStartX = cursorX + col / 2;
    cursorX += maxCwOnly * col;

    const hwRiserX = hasUpperHw ? cursorX + 4 : null;
    if (hasUpperHw) cursorX += shaftW + (opts.compact ? 4 : 6);

    const hwrRiserX = hasUpperHwr ? cursorX + 2 : null;
    if (hasUpperHwr) cursorX += opts.compact ? 14 : 18;

    const hotGroupStartX = cursorX + col / 2;
    cursorX += maxHotGroup * col;
    // Reserve room for inline HWR loop devices (RP, CV, BV) when returning on a single-floor or narrow riser
    const minHwrSpan = net.hasHwr ? Math.max(net.hwrDevices.length * (opts.compact ? 16 : 22) + (opts.compact ? 18 : 24), opts.compact ? 44 : 54) : opts.compact ? 44 : 54;
    const rightEndX = Math.max(cursorX + (opts.compact ? 8 : 12), originX + minHwrSpan);

    // 1. Source entry node & label on rootBand
    const rootBaseY = rootIsHwrOnly ? hwrHeaderY(net.rootBand) : rootIsHotOnly ? hwHeaderY(net.rootBand) : cwHeaderY(net.rootBand);
    const rootPin = pinOf(root, true);
    const rootX = serviceX + rootPin.x;
    const rootY = rootBaseY + rootPin.y;
    const rootStart = items.length;
    items.push({
      shape: "polyline",
      points: [round({ x: rootX - 1.5, y: rootY - 1.5 }), round({ x: rootX + 1.5, y: rootY - 1.5 }), round({ x: rootX + 1.5, y: rootY + 1.5 }), round({ x: rootX - 1.5, y: rootY + 1.5 })],
      closed: true,
      weight: "medium",
      nodeId: root.id,
    });
    const rootH = oneLineTextHeight(rootLines, rootW);
    items.push({
      shape: "text",
      at: round({ x: rootX - rootW - sourceGap, y: rootY + rootH / 2 }),
      widthMm: rootW,
      lines: rootLines,
      nodeId: root.id,
      role: "equipment",
    });
    placedBoxes.push({ minX: rootX - rootW - 3, maxX: rootX + 2, minY: rootY - rootH / 2 - 1, maxY: rootY + rootH / 2 + 1 });
    nodes.push({ id: root.id, kind: root.kind, name: root.name, center: round({ x: serviceX, y: rootBaseY }), depth: 0 });
    if (!isPinned(root)) ranges[root.id] = [rootStart, items.length];

    // Identify critical fixture for optional critical-path highlighting
    let criticalFixture: MergedFixture | null = null;
    if (highlightCriticalPath) {
      const reportCritId = primaryWaterReport?.critical?.elementId ?? null;
      const reportCritLabel = primaryWaterReport?.critical?.label?.toUpperCase() ?? null;
      for (const [, flist] of Array.from(net.fixturesByBand.entries())) {
        for (const f of flist) {
          const primary = (f.cw ?? f.hw)!.node;
          if ((reportCritId && primary.elementId === reportCritId) || (reportCritLabel && primary.name.toUpperCase() === reportCritLabel)) {
            criticalFixture = f;
            break;
          }
        }
        if (criticalFixture) break;
      }
      if (!criticalFixture) {
        // Fallback: pick highest (lowest band index) rightmost fixture
        for (const b of [...sortedBands].reverse()) {
          const flist = net.fixturesByBand.get(b) ?? [];
          if (flist.length > 0) {
            criticalFixture = flist[flist.length - 1]!;
            break;
          }
        }
      }
    }
    let critDropGeo: { readonly x: number; readonly hdrY: number; readonly fixTopY: number } | null = null;

    // 2. Entry pipe through inline service devices (MTR-1, RPZ-1, DCVA, PVB, AVB, Air Gap, PRV, SOV...)
    let prevPt: Vec2 = { x: rootX, y: rootY };
    let entryAnchorNodeId: string = root.id;
    const critChains: Vec2[][] = [];
    let activeCritChain: Vec2[] = [];
    const pushCritPt = (pt: Vec2): void => {
      if (!criticalFixture) return;
      const rp = round(pt);
      const last = activeCritChain[activeCritChain.length - 1];
      if (!last || Math.hypot(rp.x - last.x, rp.y - last.y) > 0.2) activeCritChain.push(rp);
    };
    const breakCritChain = (): void => {
      if (activeCritChain.length >= 2) critChains.push(activeCritChain);
      activeCritChain = [];
    };
    pushCritPt(prevPt);
    const entryCode = rootIsHwrOnly ? "HWR" : rootIsHotOnly ? "HW" : "CW";
    const entryLen = lengthSuffix(net.entryEdge);
    const entryCap = formatWfuWithCapacity(net.cwTotalLoad);
    const entryTag = [
      showSize && net.serviceSize ? `${net.serviceSize} ${entryCode}` : showSize && net.entryEdge?.label ? net.entryEdge.label : "",
      entryCap,
      entryLen,
    ]
      .filter(Boolean)
      .join(" · ");

    if (net.entryDevices.length > 0) {
      net.entryDevices.forEach((dev, i) => {
        const dx0 = deviceXs[i]!;
        const dPin = pinOf(dev, true);
        const dx = dx0 + dPin.x;
        const dy = rootBaseY + dPin.y;
        const t0 = items.length;
        entries[dev.id] = round(prevPt);
        const dk = waterDeviceKindOf(dev);
        const gap = deviceHalfSpan(dk);
        const seg = pipeOrtho(
          dev.id,
          dev.name,
          dev.feed ?? net.entryEdge,
          prevPt,
          { x: dx - gap, y: dy },
          rootIsHotOnly || rootIsHwrOnly,
          criticalFixture ? "heavy" : rootIsHwrOnly ? "thin" : "medium",
          entryCode,
        );
        if (criticalFixture && seg) {
          pushCritPt(seg.pa);
          pushCritPt(seg.pb);
          breakCritChain();
        }
        if (i === 0 && seg) entryAnchorNodeId = seg.nodeId;
        drawInlineDevice(items, dev, { x: dx, y: dy }, true, 1);
        placedBoxes.push({
          minX: dx - Math.max(gap, 8),
          maxX: dx + Math.max(gap, 8),
          minY: dy - (dk === "rpz" ? 12 : 7),
          maxY: dy + (dk === "prv" || dk === "pvb" ? 7 : 4),
        });
        if (i === 0 && entryTag) {
          const segMidX = seg ? (seg.pa.x + seg.pb.x) / 2 : (serviceX + dx - gap) / 2;
          const tagW = tightTextWidth([entryTag], 12, 42);
          labelAbove(entryAnchorNodeId, entryTag, Math.max(2, segMidX - tagW - 3.5), rootBaseY, 36, 5.2, { x: segMidX, y: rootBaseY }, true);
        }
        nodes.push({ id: dev.id, kind: dev.kind, name: dev.name, center: round({ x: dx0, y: rootBaseY }), depth: 0 });
        if (!isPinned(dev)) ranges[dev.id] = [t0, items.length];
        prevPt = { x: dx + gap, y: dy };
        pushCritPt(prevPt);
      });
    } else if (entryTag) {
      labelAbove(root.id, entryTag, serviceX + 2, rootBaseY, 36, 1.8);
    }

    // Bring main line orthogonally back onto the CW/HW/HWR header elevation if the last entry device was dragged vertically.
    if (Math.abs(prevPt.y - rootBaseY) > 0.05) {
      const rejoinX = prevPt.x + 4;
      pipeOrtho(`${root.id}:rejoin`, "Main Header", net.entryEdge, prevPt, { x: rejoinX, y: rootBaseY }, rootIsHotOnly || rootIsHwrOnly, criticalFixture ? "heavy" : rootIsHwrOnly ? "thin" : "medium", entryCode, "l_hv");
      pushCritPt({ x: rejoinX, y: prevPt.y });
      prevPt = { x: rejoinX, y: rootBaseY };
      pushCritPt(prevPt);
    }
    const postEntryPt = prevPt;
    let prevX = prevPt.x;

    // 3. Draw Water Heater(s) (WH-1 / GWH) — every attached system (CW, HW, HWR) follows WH-1 when dragged!
    let hwStartPt: Vec2 | null = null;
    let hwMainEdge: DiagramEdge | undefined;
    let heaterReturnPt: Vec2 | null = null;
    let draggedLeftCwX = Infinity;
    let heaterCwMaxX = prevX;
    const rootCwDropXs: number[] = [];
    for (let i = 0; i < net.heaters.length; i++) {
      const h = net.heaters[i]!;
      const hx0 = heaterXs[i]!;
      const hy0 = fixtureY(h.band) - 1;
      const hPin = pinOf(h.node, true);
      const hx = hx0 + hPin.x;
      const hy = hy0 + hPin.y;
      const cwY = cwHeaderY(h.band);
      const hwY = hwHeaderY(h.band);
      const t0 = items.length;
      const cwTapX = hx - 2.5;
      entries[h.node.id] = round({ x: cwTapX, y: cwY });
      if (h.band === net.rootBand) rootCwDropXs.push(cwTapX);

      if (h.band === net.rootBand) {
        if (cwTapX > prevX) {
          pipeSeg(h.node.id, h.node.name, h.cwEdge ?? net.entryEdge, { x: prevX, y: cwY }, { x: cwTapX, y: cwY }, false, criticalFixture ? "heavy" : "medium");
          prevX = cwTapX;
        } else if (cwTapX < prevX) {
          // WH-1 dragged left of upstream exit: extend header cleanly back to cover cwTapX
          pipeSeg(h.node.id, h.node.name, h.cwEdge ?? net.entryEdge, { x: cwTapX, y: cwY }, { x: prevX, y: cwY }, false, criticalFixture ? "heavy" : "medium");
          draggedLeftCwX = Math.min(draggedLeftCwX, cwTapX);
        }
        heaterCwMaxX = Math.max(heaterCwMaxX, cwTapX);
      }
      teeDot(items, { x: cwTapX, y: cwY }, h.node.id);
      const cwInTop = { x: cwTapX, y: hy + TANK_H };
      const cwDrop = pipeSeg(h.node.id, h.node.name, h.cwEdge, { x: cwTapX, y: cwY }, cwInTop, false);
      if (showSize && h.cwEdge?.label) {
        // Put CW drop label cleanly on the LEFT side of the tank drop so it NEVER touches the HW outlet line going right!
        labelSide(cwDrop?.nodeId ?? h.node.id, [`${h.cwEdge.label} CW`], cwTapX, (cwY + cwInTop.y) / 2, "left", 14);
      }
      drawWaterHeaterTank(items, h.node, hx, hy);
      placedBoxes.push({ minX: hx - TANK_W / 2 - 1, maxX: hx + TANK_W / 2 + 1, minY: hy - 4, maxY: hy + TANK_H + 1 });
      nodes.push({ id: h.node.id, kind: h.node.kind, name: h.node.name, center: round({ x: hx0, y: hy0 + TANK_H / 2 }), depth: 0 });

      if (net.hasHot) {
        const hwOutTop = { x: hx + 2.8, y: hy + TANK_H };
        const hwJoin = { x: hx + 2.8, y: hwY };
        pipeSeg(`${h.node.id}:hw`, `${h.node.name} HW`, h.hwRootEdge, hwOutTop, hwJoin, true);
        hwStartPt = hwJoin;
        hwMainEdge = h.hwRootEdge;
      }
      if (net.hasHwr && !heaterReturnPt && (!returnHeaterId || h.node.elementId === returnHeaterId)) {
        // Low-right side connection port cleanly below the centered WH-1 tank text
        heaterReturnPt = { x: hx + TANK_W / 2, y: hy + 2.4 };
      }
      if (!isPinned(h.node)) ranges[h.node.id] = [t0, items.length];
    }

    // 3b. Draw Expansion Tanks (ET-1) & Buffer Tanks (BT-1) cleanly off CW/HW headers with zero pipe gaps!
    let minAuxCwX = Math.min(prevX, draggedLeftCwX);
    let maxAuxCwX = Math.max(prevX, heaterCwMaxX);
    let minAuxHwX = hwStartPt?.x ?? prevX;
    let maxAuxHwX = hwStartPt?.x ?? prevX;
    for (let i = 0; i < net.auxiliaryTanks.length; i++) {
      const t = net.auxiliaryTanks[i]!;
      const tx0 = auxTankXs[i]!;
      const ty0 = fixtureY(t.band) - 1;
      const tPin = pinOf(t.node, true);
      const tx = tx0 + tPin.x;
      const ty = ty0 + tPin.y;
      const isHwTank = t.service === "hw";
      const headerY = isHwTank ? hwHeaderY(t.band) : cwHeaderY(t.band);
      const tankH = t.kind === "expansion_tank" ? EXP_TANK_H : BUF_TANK_H;
      const tankTopY = ty + tankH;
      const t0 = items.length;
      entries[t.node.id] = round({ x: tx, y: headerY });
      if (t.band === net.rootBand && !isHwTank) rootCwDropXs.push(tx);

      // Ensure continuous header reaches this tank on rootBand
      if (t.band === net.rootBand) {
        if (!isHwTank && tx > prevX) {
          pipeSeg(`${t.node.id}:hdr`, t.node.name, t.edge ?? net.entryEdge, { x: prevX, y: headerY }, { x: tx, y: headerY }, false);
          prevX = tx;
        } else if (!isHwTank && tx < prevX) {
          pipeSeg(`${t.node.id}:hdr`, t.node.name, t.edge ?? net.entryEdge, { x: tx, y: headerY }, { x: prevX, y: headerY }, false);
        }
        if (!isHwTank) {
          minAuxCwX = Math.min(minAuxCwX, tx);
          maxAuxCwX = Math.max(maxAuxCwX, tx);
        } else {
          minAuxHwX = Math.min(minAuxHwX, tx);
          maxAuxHwX = Math.max(maxAuxHwX, tx);
        }
      }

      teeDot(items, { x: tx, y: headerY }, t.node.id);
      let dropAnchor: string = t.node.id;
      if (t.devices.length > 0) {
        const step = (tankTopY - headerY) / (t.devices.length + 1);
        let curY = headerY;
        t.devices.forEach((d, di) => {
          const dy = headerY + step * (di + 1);
          const dk = waterDeviceKindOf(d);
          const span = Math.min(2.4, deviceHalfSpan(dk));
          const seg = pipeSeg(d.id, d.name, t.edge, { x: tx, y: curY }, { x: tx, y: dy + span }, isHwTank);
          if (seg) dropAnchor = seg.nodeId;
          drawInlineDevice(items, d, { x: tx, y: dy }, false);
          curY = dy - span;
        });
        const seg = pipeSeg(t.node.id, t.node.name, t.edge, { x: tx, y: curY }, { x: tx, y: tankTopY }, isHwTank);
        if (seg) dropAnchor = seg.nodeId;
      } else {
        const seg = pipeSeg(t.node.id, t.node.name, t.edge, { x: tx, y: headerY }, { x: tx, y: tankTopY }, isHwTank);
        if (seg) dropAnchor = seg.nodeId;
      }
      if (showSize && t.edge?.label) {
        // Keep tank CW drop label cleanly in the upper corridor above HW header!
        labelSide(dropAnchor, [t.edge.label], tx, headerY - 3.0, "right", 14);
      }

      if (t.kind === "expansion_tank") {
        drawExpansionTank(items, t.node, tx, ty);
      } else {
        drawBufferTank(items, t.node, tx, ty);
      }
      placedBoxes.push({ minX: tx - 6, maxX: tx + 6, minY: ty - 4, maxY: tankTopY + 1 });
      nodes.push({ id: t.node.id, kind: t.node.kind, name: t.node.name, center: round({ x: tx0, y: ty0 + tankH / 2 }), depth: 0 });
      if (!isPinned(t.node)) ranges[t.node.id] = [t0, items.length];
    }

    // 4. Draw each floor band's CW header, HW header (dashed), and merged unique fixtures
    // Reserve vertical riser shaft corridors in placedBoxes so floor header labels (e.g. "¾\" HW · 7.5 WFU") never get sliced by vertical CW/HW/HWR risers!
    const topBandY = cwHeaderY(0);
    const botBandY = floorY(net.rootBand);
    if (cwRiserX !== null) placedBoxes.push({ minX: cwRiserX - 1.4, maxX: cwRiserX + 1.4, minY: botBandY, maxY: topBandY });
    if (hwRiserX !== null) placedBoxes.push({ minX: hwRiserX - 1.4, maxX: hwRiserX + 1.4, minY: botBandY, maxY: topBandY });
    if (hwrRiserX !== null) placedBoxes.push({ minX: hwrRiserX - 1.4, maxX: hwrRiserX + 1.4, minY: botBandY, maxY: topBandY });
    const cwBandHeaderXs = new Map<number, { startX: number; endX: number; y: number }>();
    const hwBandHeaderXs = new Map<number, { startX: number; endX: number; y: number }>();

    for (const b of sortedBands) {
      const list = net.fixturesByBand.get(b) ?? [];
      const cwOnlyList = list.filter((f) => f.cw && !f.hw);
      const hotList = list.filter((f) => f.hw);
      const cwInfo = net.cwFloorInfo.get(b);
      const hwInfo = net.hwFloorInfo.get(b);
      const cy = cwHeaderY(b);
      const hy = hwHeaderY(b);
      const fy0 = fixtureY(b);

      const basePosOf = new Map<MergedFixture, number>();
      cwOnlyList.forEach((f, idx) => basePosOf.set(f, cwOnlyStartX + idx * col));
      hotList.forEach((f, idx) => basePosOf.set(f, hotGroupStartX + idx * col));

      // Compute live pinned coordinates per fixture BEFORE headers so headers stretch/shrink cleanly!
      const livePosOf = new Map<MergedFixture, { readonly cx: number; readonly fy: number; readonly pinned: boolean }>();
      for (const f of list) {
        const primary = (f.cw ?? f.hw)!.node;
        const p = pinOf(primary);
        const cx0 = basePosOf.get(f)!;
        livePosOf.set(f, { cx: cx0 + p.x, fy: fy0 + p.y, pinned: isPinned(primary) });
      }

      const cwFixtures = list.filter((f) => f.cw);
      const hwFixtures = list.filter((f) => f.hw);

      // CW Horizontal Header on floor `b`
      if (!rootIsHotOnly && !rootIsHwrOnly && (cwFixtures.length > 0 || (b === net.rootBand && (cwRiserX !== null || cwInfo?.hasCap || maxAuxCwX > prevX)))) {
        const liveCwDropXs = cwFixtures.map((f) => livePosOf.get(f)!.cx - (f.hw ? 2.4 : 0));
        let startX = b === net.rootBand ? Math.min(prevX, minAuxCwX) : (cwRiserX ?? cwOnlyStartX - 10);
        let endX = liveCwDropXs.length > 0 ? Math.max(...liveCwDropXs) : startX;
        if (liveCwDropXs.length > 0) startX = Math.min(startX, ...liveCwDropXs);
        if (b === net.rootBand && cwRiserX !== null) {
          startX = Math.min(startX, cwRiserX);
          endX = Math.max(endX, cwRiserX);
        }
        if (cwInfo?.hasCap) endX += 10;
        if (endX > startX) {
          const cwHdrSeg = pipeSeg(
            `cw-hdr:${b}`,
            `L${b} CW header`,
            cwInfo?.edge ?? net.entryEdge,
            { x: startX, y: cy },
            { x: endX, y: cy },
            false,
            "medium",
          );
          const hdrSize = b === net.rootBand ? net.mainSizeAfterEntry : cwInfo?.size;
          const hdrLoad = b === net.rootBand ? net.cwTotalLoad : cwInfo?.load;
          const hdrCap = formatWfuWithCapacity(hdrLoad, b === net.rootBand ? parseLoadNumber(net.cwTotalLoad) : (cwInfo?.loadNum ?? 0));
          const hdrLen = lengthSuffix(cwInfo?.edge ?? (b === net.rootBand ? net.entryEdge : undefined));
          const hdrParts = [showSize && hdrSize ? `${hdrSize} CW` : "", hdrCap, hdrLen].filter(Boolean);
          if (hdrParts.length > 0) {
            const lblX = b === net.rootBand && cwRiserX !== null ? cwRiserX + 3 : startX + 3;
            labelAbove(cwHdrSeg?.nodeId ?? `cw-hdr:${b}`, hdrParts.join(" · "), lblX, cy, showLength || showCapacity ? 48 : 42, 1.8, { x: Math.min(endX - 4, lblX + 10), y: cy });
          }
          if (cwInfo?.hasCap && cwInfo.capNode) {
            const capX = endX;
            items.push({ shape: "line", points: [round({ x: capX, y: cy - 2 }), round({ x: capX, y: cy + 2 })], weight: "heavy", nodeId: cwInfo.capNode.id });
            items.push({ shape: "text", at: round({ x: capX + 2, y: cy + 1.4 }), widthMm: 12, lines: [{ text: "CAP" }], nodeId: cwInfo.capNode.id, role: "note" });
          }
          cwBandHeaderXs.set(b, { startX, endX, y: cy });
        }
      }

      // HW Horizontal Header (DASHED!) on floor `b` — stretches/shrinks seamlessly when WH-1 or HW fixtures are dragged!
      if (hwFixtures.length > 0 || (b === net.rootBand && hwStartPt && (hwRiserX !== null || maxAuxHwX > hwStartPt.x || net.hasHwr))) {
        const liveHwDropXs = hwFixtures.map((f) => livePosOf.get(f)!.cx + (f.cw ? 2.4 : 0));
        let startX =
          b === net.rootBand
            ? (hwStartPt?.x ?? (rootIsHotOnly ? prevX : hotGroupStartX - 10))
            : (hwRiserX ?? hotGroupStartX - 10);
        let endX = liveHwDropXs.length > 0 ? Math.max(...liveHwDropXs) : startX;
        if (liveHwDropXs.length > 0) startX = Math.min(startX, ...liveHwDropXs);
        if (b === net.rootBand && hwRiserX !== null) {
          startX = Math.min(startX, hwRiserX);
          endX = Math.max(endX, hwRiserX);
        }
        if (b === net.rootBand) {
          startX = Math.min(startX, minAuxHwX);
          endX = Math.max(endX, maxAuxHwX);
          if (hwStartPt) {
            startX = Math.min(startX, hwStartPt.x);
            endX = Math.max(endX, hwStartPt.x);
          }
        }
        if (hwInfo?.hasCap) endX += 10;
        if (endX > startX) {
          const hwHdrSeg = pipeSeg(`hw-hdr:${b}`, `L${b} HW header`, hwInfo?.edge ?? hwMainEdge, { x: startX, y: hy }, { x: endX, y: hy }, true);
          const hwSz = b === net.rootBand ? (net.hwTotalSize ?? hwInfo?.size) : hwInfo?.size;
          const hwLd = b === net.rootBand ? (net.hwTotalLoad ?? hwInfo?.load) : hwInfo?.load;
          const hwCap = formatWfuWithCapacity(hwLd, hwInfo?.loadNum ?? 0);
          const hwLen = lengthSuffix(hwInfo?.edge ?? (b === net.rootBand ? hwMainEdge : undefined));
          const hwParts = [showSize && hwSz ? `${hwSz} HW` : "", hwCap, hwLen].filter(Boolean);
          if (hwParts.length > 0) {
            // Pick the widest clear horizontal bay along the HW header (between vertical CW drops & risers) so no vertical pipe crosses HW text!
            const hwText = hwParts.join(" · ");
            const hwW = tightTextWidth([hwText], 12, 42);
            const vertCuts = [
              startX + 2,
              ...cwFixtures.map((f) => livePosOf.get(f)!.cx - (f.hw ? 2.4 : 0)),
              ...(cwRiserX !== null ? [cwRiserX] : []),
              ...(hwRiserX !== null ? [hwRiserX] : []),
              ...(hwrRiserX !== null ? [hwrRiserX] : []),
              ...(b === net.rootBand ? rootCwDropXs : []),
              endX - 2,
            ]
              .filter((x) => x > startX + 2 && x < endX - 2)
              .sort((a, c) => a - c);
            const bayBounds = [startX + 2, ...vertCuts, endX - 2];
            let bestMid = (startX + endX) / 2;
            let bestSpan = -1;
            for (let bi = 0; bi < bayBounds.length - 1; bi++) {
              const span = bayBounds[bi + 1]! - bayBounds[bi]!;
              if (span > bestSpan) {
                bestSpan = span;
                bestMid = (bayBounds[bi]! + bayBounds[bi + 1]!) / 2;
              }
            }
            const lblX = Math.max(startX + 2, bestMid - hwW / 2);
            // If even the widest bay is narrower than the label, place cleanly in the right open margin off the end of the HW header with a crisp short 90° leader (zero vertical pipe crossings!)
            const needLdr = bestSpan < hwW + 4;
            const targetPt = needLdr ? { x: endX, y: hy } : { x: bestMid, y: hy };
            labelAbove(
              hwHdrSeg?.nodeId ?? `hw-hdr:${b}`,
              hwText,
              needLdr ? endX + 5.5 : lblX,
              hy,
              42,
              needLdr ? 1.8 : 1.6,
              targetPt,
              needLdr,
            );
          }
          if (hwInfo?.hasCap && hwInfo.capNode) {
            const capX = endX;
            items.push({ shape: "line", points: [round({ x: capX, y: hy - 2 }), round({ x: capX, y: hy + 2 })], weight: "heavy", nodeId: hwInfo.capNode.id });
            items.push({ shape: "text", at: round({ x: capX + 2, y: hy + 1.4 }), widthMm: 12, lines: [{ text: "CAP" }], nodeId: hwInfo.capNode.id, role: "note" });
          }
          hwBandHeaderXs.set(b, { startX, endX, y: hy });
        }
      }

      // Draw each unique physical fixture on floor `b` ONCE
      for (const f of list) {
        const cx0 = basePosOf.get(f)!;
        const { cx, fy, pinned } = livePosOf.get(f)!;
        const primary = (f.cw ?? f.hw)!.node;
        const t0 = items.length;
        entries[primary.id] = round({ x: cx, y: f.cw ? cy : hy });

        // Cold Water branch drop (SOLID)
        const isCritFix = criticalFixture !== null && f === criticalFixture;
        if (f.cw) {
          const dropX = f.hw ? cx - 2.4 : cx;
          if (b === net.rootBand) rootCwDropXs.push(dropX);
          teeDot(items, { x: dropX, y: cy }, primary.id);
          const topPt = { x: dropX, y: cy };
          const botPt = { x: dropX, y: fy + SYMBOL_H };
          const devs = f.cw.devices;
          let dropSegId: string = primary.id;
          const dropPen: Pen = isCritFix ? "heavy" : "medium";
          if (devs.length > 0) {
            const step = (botPt.y - topPt.y) / (devs.length + 1);
            let curY = topPt.y;
            devs.forEach((d, di) => {
              const dy = topPt.y + step * (di + 1);
              const seg = pipeSeg(d.id, d.name, f.cw!.edge, { x: dropX, y: curY }, { x: dropX, y: dy + 1.8 }, false, dropPen);
              if (seg) dropSegId = seg.nodeId;
              drawInlineDevice(items, d, { x: dropX, y: dy }, false);
              curY = dy - 1.8;
            });
            const seg = pipeSeg(primary.id, primary.name, f.cw.edge, { x: dropX, y: curY }, botPt, false, dropPen);
            if (seg) dropSegId = seg.nodeId;
          } else {
            const seg = pipeSeg(primary.id, primary.name, f.cw.edge, topPt, botPt, false, dropPen);
            if (seg) dropSegId = seg.nodeId;
          }
          if (isCritFix) critDropGeo = { x: dropX, hdrY: cy, fixTopY: botPt.y };
          const cwDropLbl: string[] = [];
          if (showSize && f.cw.edge?.label) cwDropLbl.push(f.cw.edge.label);
          if (showLength && f.cw.edge?.lengthFt) cwDropLbl.push(edgeLengthText(f.cw.edge, opts.units));
          if (cwDropLbl.length > 0) {
            // Keep CW drop size/length label cleanly in the upper corridor between CW and HW headers (never down on HWR!)
            const lblY = cy - 3.0;
            labelSide(dropSegId, cwDropLbl, dropX, lblY, "right", showLength ? 18 : 14);
          }
        }

        // Hot Water branch drop (DASHED) into the RIGHT side of the EXACT SAME fixture box!
        if (f.hw) {
          const dropX = f.cw ? cx + 2.4 : cx;
          teeDot(items, { x: dropX, y: hy }, f.hw.node.id);
          const topPt = { x: dropX, y: hy };
          const botPt = { x: dropX, y: fy + SYMBOL_H };
          const devs = f.hw.devices;
          let dropSegId: string = f.hw.node.id;
          if (devs.length > 0) {
            const step = (botPt.y - topPt.y) / (devs.length + 1);
            let curY = topPt.y;
            devs.forEach((d, di) => {
              const dy = topPt.y + step * (di + 1);
              const seg = pipeSeg(d.id, d.name, f.hw!.edge, { x: dropX, y: curY }, { x: dropX, y: dy + 1.8 }, true);
              if (seg) dropSegId = seg.nodeId;
              drawInlineDevice(items, d, { x: dropX, y: dy }, false);
              curY = dy - 1.8;
            });
            const seg = pipeSeg(f.hw.node.id, primary.name, f.hw.edge, { x: dropX, y: curY }, botPt, true);
            if (seg) dropSegId = seg.nodeId;
          } else {
            const seg = pipeSeg(f.hw.node.id, primary.name, f.hw.edge, topPt, botPt, true);
            if (seg) dropSegId = seg.nodeId;
          }
          const hwDropLbl: string[] = [];
          if (showSize && f.hw.edge?.label) hwDropLbl.push(f.hw.edge.label);
          if (showLength && f.hw.edge?.lengthFt) hwDropLbl.push(edgeLengthText(f.hw.edge, opts.units));
          if (hwDropLbl.length > 0) {
            // Keep HW drop size/length label cleanly in the upper corridor strictly ABOVE the HWR return line!
            labelSide(dropSegId, hwDropLbl, dropX, hy - 3.0, "right", showLength ? 18 : 14);
          }
        }

        // Single clean fixture box + bold mark + WFU cleanly below (double-bordered when highlighted as critical fixture)
        items.push({
          shape: "polyline",
          points: [
            round({ x: cx - SYMBOL_W / 2, y: fy }),
            round({ x: cx + SYMBOL_W / 2, y: fy }),
            round({ x: cx + SYMBOL_W / 2, y: fy + SYMBOL_H }),
            round({ x: cx - SYMBOL_W / 2, y: fy + SYMBOL_H }),
          ],
          closed: true,
          weight: isCritFix ? "heavy" : "medium",
          nodeId: primary.id,
        });
        if (isCritFix) {
          const dropPsi =
            primaryWaterReport && primaryWaterReport.supplyPsi !== null && primaryWaterReport.critical
              ? Math.round((primaryWaterReport.supplyPsi - primaryWaterReport.critical.pressure) * 100) / 100
              : null;
          const resPsi =
            primaryWaterReport?.critical ? Math.round(primaryWaterReport.critical.pressure * 100) / 100 : null;
          const critBanner =
            dropPsi !== null && resPsi !== null
              ? `CRITICAL PATH (${primary.name.toUpperCase()}) · ΔP ${dropPsi} PSI · RES ${resPsi} PSI`
              : `CRITICAL PATH (${primary.name.toUpperCase()})`;
          const bw = tightTextWidth([critBanner], 40, 86);
          const maxRightX = cwBandHeaderXs.get(b)?.endX ?? cx + bw / 2;
          const bannerX = Math.max(LEFT + 4, Math.min(cx - bw / 2, maxRightX - bw + 2));
          items.push({
            shape: "text",
            at: round({ x: bannerX, y: cy + 9.5 }),
            widthMm: bw,
            lines: [{ text: critBanner, bold: true }],
            nodeId: `crit:banner:${primary.id}`,
            role: "note",
            align: "center",
          });
        }
        const fixLines = primary.lines.slice(0, opts.showFixtureLoads === false ? 1 : 2);
        const fixW = tightTextWidth(
          fixLines.map((l) => l.text),
          12,
          COL - 2,
        );
        items.push({
          shape: "text",
          at: round({ x: cx - fixW / 2, y: fy - 1.4 }),
          widthMm: fixW,
          lines: fixLines,
          nodeId: primary.id,
          role: "equipment",
          align: "center",
        });
        placedBoxes.push({ minX: cx - Math.max(SYMBOL_W / 2, fixW / 2) - 1, maxX: cx + Math.max(SYMBOL_W / 2, fixW / 2) + 1, minY: fy - 7, maxY: fy + SYMBOL_H + 1 });
        nodes.push({ id: primary.id, kind: primary.kind, name: primary.name, center: round({ x: cx0, y: fy0 + SYMBOL_H / 2 }), depth: 0 });
        if (!pinned) ranges[primary.id] = [t0, items.length];
      }
    }

    // 5. Draw dedicated vertical CW Riser & HW Riser shafts cleanly between floors with exact cumulative loads!
    if (cwRiserX !== null && cwBandHeaderXs.size > 1) {
      const cwBands = Array.from(cwBandHeaderXs.keys()).sort((a, b) => b - a);
      const yBot = cwHeaderY(cwBands[0]!);
      const yTop = cwHeaderY(cwBands[cwBands.length - 1]!);
      const upperBands = cwBands.slice(1);
      const upperInfo = net.cwFloorInfo.get(upperBands[0]!);
      const riserLoadNum = upperBands.reduce((s, b) => s + (net.cwFloorInfo.get(b)?.loadNum ?? 0), 0);
      teeDot(items, { x: cwRiserX, y: yBot }, "cw-riser");
      const cwRiserSeg = pipeSeg("cw-riser", "CW Riser", upperInfo?.edge, { x: cwRiserX, y: yBot }, { x: cwRiserX, y: yTop }, false, "medium");
      for (const b of cwBands.slice(1, -1)) teeDot(items, { x: cwRiserX, y: cwHeaderY(b) }, "cw-riser");
      const riserLbl: string[] = [];
      if (showSize && upperInfo?.size) riserLbl.push(`${upperInfo.size} CW`);
      const riserCap = formatWfuWithCapacity(undefined, riserLoadNum);
      if (riserCap) riserLbl.push(riserCap);
      const riserLen = lengthSuffix(upperInfo?.edge);
      if (riserLen) riserLbl.push(riserLen);
      if (riserLbl.length > 0) {
        labelSide(cwRiserSeg?.nodeId ?? "cw-riser", riserLbl, cwRiserX, floorY(cwBands[cwBands.length - 1]!) + 26, "right", showLength || showCapacity ? 36 : 32);
      }
    }

    if (hwRiserX !== null && hwBandHeaderXs.size > 1) {
      const hwBands = Array.from(hwBandHeaderXs.keys()).sort((a, b) => b - a);
      const yBot = hwHeaderY(hwBands[0]!);
      const yTop = hwHeaderY(hwBands[hwBands.length - 1]!);
      const upperBands = hwBands.slice(1);
      const upperInfo = net.hwFloorInfo.get(upperBands[0]!);
      const riserLoadNum = upperBands.reduce((s, b) => s + (net.hwFloorInfo.get(b)?.loadNum ?? 0), 0);
      teeDot(items, { x: hwRiserX, y: yBot }, "hw-riser");
      const hwRiserSeg = pipeSeg("hw-riser", "HW Riser", upperInfo?.edge, { x: hwRiserX, y: yBot }, { x: hwRiserX, y: yTop }, true);
      for (const b of hwBands.slice(1, -1)) teeDot(items, { x: hwRiserX, y: hwHeaderY(b) }, "hw-riser");
      const riserLbl: string[] = [];
      if (showSize && upperInfo?.size) riserLbl.push(`${upperInfo.size} HW`);
      const hwRiserCap = formatWfuWithCapacity(undefined, riserLoadNum);
      if (hwRiserCap) riserLbl.push(hwRiserCap);
      const hwRiserLen = lengthSuffix(upperInfo?.edge);
      if (hwRiserLen) riserLbl.push(hwRiserLen);
      if (riserLbl.length > 0) {
        labelSide(hwRiserSeg?.nodeId ?? "hw-riser", riserLbl, hwRiserX, floorY(hwBands[hwBands.length - 1]!) + 22, "right", showLength || showCapacity ? 36 : 32);
      }
    }

    // 5b. Draw continuous mitered critical-path highlight from service entry through every inline device, main header, riser, and critical fixture drop (zero gaps, zero notched corners).
    if (criticalFixture && critDropGeo) {
      const cBand = criticalFixture.band;
      const rootHdrY = cwHeaderY(net.rootBand);
      pushCritPt(postEntryPt);
      if (cBand !== net.rootBand && cwRiserX !== null) {
        pushCritPt({ x: cwRiserX, y: rootHdrY });
        pushCritPt({ x: cwRiserX, y: critDropGeo.hdrY });
      }
      pushCritPt({ x: critDropGeo.x, y: critDropGeo.hdrY });
      pushCritPt({ x: critDropGeo.x, y: critDropGeo.fixTopY });
      breakCritChain();
      critChains.forEach((chain, ci) => {
        drawCriticalChain(chain, `crit-path:${ci}`);
      });
    }

    // 6. Draw distinct DHWR (Hot Water Return) loop: thin dashed line + solid tap dot + spaced return chevrons + RP/CV/BV symbols returning cleanly to Water Heater!
    if (net.hasHwr) {
      const hwrY = hwrHeaderY(net.rootBand);
      const hwBands = Array.from(hwBandHeaderXs.keys()).sort((a, b) => b - a);
      const topHwBand = hwBands[hwBands.length - 1] ?? net.rootBand;
      const topHwHdr = hwBandHeaderXs.get(topHwBand);
      const hwrTag = [
        showSize && net.hwrSize ? `${net.hwrSize} HWR` : "HWR",
        showLoad && net.hwrLoad ? net.hwrLoad : "",
        lengthSuffix(net.hwrMainEdge),
      ]
        .filter(Boolean)
        .join(" · ");

      const datumAndHeaderYs: number[] = [];
      for (let bi = 0; bi < effectiveLevels.length; bi++) {
        datumAndHeaderYs.push(floorY(bi), cwHeaderY(bi), hwHeaderY(bi));
      }
      // Return start point: auto-attaches to the furthest HW fixture/branch with a solid tap dot!
      let returnRightX: number;
      if (hwrRiserX !== null && hwBands.length > 1) {
        const yTopHw = hwHeaderY(topHwBand);
        const yTopHwr = hwrHeaderY(topHwBand);
        const topTapX = topHwHdr ? topHwHdr.endX : hwrRiserX + 12;
        teeDot(items, { x: topTapX, y: yTopHw }, "hwr-tap");
        teeDot(items, { x: topTapX, y: yTopHwr }, "hwr-tap-jct");
        pipeSeg("hwr-drop-top", "HWR Loop Return", net.hwrMainEdge, { x: topTapX, y: yTopHw }, { x: topTapX, y: yTopHwr }, true, "thin", "HWR");
        if (Math.abs(topTapX - hwrRiserX) > 0.1) {
          const topSeg = pipeSeg("hwr-top", "HWR Return Branch", net.hwrMainEdge, { x: topTapX, y: yTopHwr }, { x: hwrRiserX, y: yTopHwr }, true, "thin", "HWR");
          if (topSeg) drawSpacedReturnChevrons(items, topSeg.pa, topSeg.pb, topSeg.nodeId, 26, rootCwDropXs);
        }
        const hwrRiserSeg = pipeSeg("hwr-riser", "HWR Return Riser", net.hwrMainEdge, { x: hwrRiserX, y: yTopHwr }, { x: hwrRiserX, y: hwrY }, true, "thin", "HWR");
        if (hwrRiserSeg) drawSpacedReturnChevrons(items, hwrRiserSeg.pa, hwrRiserSeg.pb, hwrRiserSeg.nodeId, 32, datumAndHeaderYs);
        labelSide(hwrRiserSeg?.nodeId ?? "hwr-riser", [hwrTag], hwrRiserX, (yTopHwr + hwrY) / 2 + 4, "right", 34);
        returnRightX = hwrRiserX;
      } else if (topHwHdr) {
        const tapX = topHwHdr.endX + 4;
        // Solid tap dot where HWR taps off the furthest end of the hot water header!
        teeDot(items, { x: topHwHdr.endX, y: hwHeaderY(net.rootBand) }, "hwr-tap");
        pipeSeg("hwr-tap-h", "HWR Tap", net.hwrMainEdge, { x: topHwHdr.endX, y: hwHeaderY(net.rootBand) }, { x: tapX, y: hwHeaderY(net.rootBand) }, true, "thin", "HWR");
        const tapV = pipeSeg("hwr-tap-v", "HWR Drop", net.hwrMainEdge, { x: tapX, y: hwHeaderY(net.rootBand) }, { x: tapX, y: hwrY }, true, "thin", "HWR");
        if (tapV) drawReturnChevron(items, { x: tapX, y: (hwHeaderY(net.rootBand) + hwrY) / 2 }, "down", tapV.nodeId);
        returnRightX = tapX;
      } else {
        // Standalone HWR-only diagram
        returnRightX = Math.max(rightEndX - 10, serviceX + Math.max(net.hwrDevices.length * 22 + 24, 54));
      }

      // Target return entry on left (live moved Water Heater return connection or source entry)
      const returnLeftX = heaterReturnPt ? heaterReturnPt.x + 2.0 : prevX;
      const runRightX = Math.max(returnRightX, returnLeftX + Math.max(net.hwrDevices.length * 20 + 18, 30));

      // Place HWR inline devices (BV -> CV -> RP-1 flowing right-to-left back into the water heater!)
      // Nudge each device clear of vertical CW fixture/tank drops so RP-1 never sits on top of WC-1's CW drop!
      if (cwRiserX !== null) rootCwDropXs.push(cwRiserX);
      const clearOfDrops = (xCand: number): boolean => rootCwDropXs.every((dxDrop) => Math.abs(xCand - dxDrop) >= 6.5);
      const orderedDevs = [...net.hwrDevices];
      let curPt: Vec2 = { x: runRightX, y: hwrY };
      let hwrLabelSegId = "hwr-ret";
      const placedHwrDevXs: number[] = [];
      if (orderedDevs.length > 0) {
        const usableSpan = Math.max(16, runRightX - returnLeftX);
        const step = usableSpan / (orderedDevs.length + 1);
        orderedDevs.forEach((dev, di) => {
          let dx0 = runRightX - step * (di + 1);
          const minSlotX = returnLeftX + 10;
          const maxSlotX = Math.min(curPt.x - 8, runRightX - 8);
          if (!clearOfDrops(dx0) && maxSlotX > minSlotX) {
            // Search outward from dx0 for the closest open bay clear of all CW drops & prior HWR devices
            for (let delta = 2; delta <= usableSpan; delta += 2) {
              const candLeft = dx0 - delta;
              if (candLeft >= minSlotX && candLeft <= maxSlotX && clearOfDrops(candLeft) && placedHwrDevXs.every((px) => Math.abs(px - candLeft) >= 14)) {
                dx0 = candLeft;
                break;
              }
              const candRight = dx0 + delta;
              if (candRight >= minSlotX && candRight <= maxSlotX && clearOfDrops(candRight) && placedHwrDevXs.every((px) => Math.abs(px - candRight) >= 14)) {
                dx0 = candRight;
                break;
              }
            }
          }
          placedHwrDevXs.push(dx0);
          const dPin = pinOf(dev, true);
          const dx = dx0 + dPin.x;
          const dy = hwrY + dPin.y;
          const dk = waterDeviceKindOf(dev);
          const span = deviceHalfSpan(dk);
          const t0 = items.length;
          entries[dev.id] = round(curPt);
          const inSeg = pipeOrtho(dev.id, dev.name, dev.feed ?? net.hwrMainEdge, curPt, { x: dx + span, y: dy }, true, "thin", "HWR", "z_horiz", true, rootCwDropXs);
          if (inSeg) hwrLabelSegId = inSeg.nodeId;
          drawInlineDevice(items, dev, { x: dx, y: dy }, true, -1);
          placedBoxes.push({ minX: dx - 8.5, maxX: dx + 8.5, minY: dy - 8.5, maxY: dy + 4.5 });
          nodes.push({ id: dev.id, kind: dev.kind, name: dev.name, center: round({ x: dx0, y: hwrY }), depth: 0 });
          if (!isPinned(dev)) ranges[dev.id] = [t0, items.length];
          curPt = { x: dx - span, y: dy };
        });
      }

      // Connect last HWR device (or returnRightX) orthogonally to returnLeftX and straight into the Water Heater return inlet!
      const retSeg = pipeOrtho("hwr-ret", "HWR Return Main", net.hwrMainEdge, curPt, { x: returnLeftX, y: hwrY }, true, "thin", "HWR", "z_horiz", true, rootCwDropXs);
      if (retSeg) hwrLabelSegId = retSeg.nodeId;
      // Pick the widest clear horizontal span along the HWR return line for the HWR callout so it never crosses WH-1, ET-1, or RP-1
      const hwrMinX = Math.min(returnLeftX, runRightX);
      const hwrMaxX = Math.max(returnLeftX, runRightX);
      const cuts = [
        hwrMinX + 4,
        ...rootCwDropXs.filter((x) => x > hwrMinX + 4 && x < hwrMaxX - 4),
        ...placedHwrDevXs.filter((x) => x > hwrMinX + 4 && x < hwrMaxX - 4),
        hwrMaxX - 4,
      ].sort((a, b) => a - b);
      let bestBayMid = (hwrMinX + hwrMaxX) / 2;
      let bestBayW = -1;
      for (let ci = 0; ci < cuts.length - 1; ci++) {
        const wBay = cuts[ci + 1]! - cuts[ci]!;
        if (wBay > bestBayW) {
          bestBayW = wBay;
          bestBayMid = (cuts[ci]! + cuts[ci + 1]!) / 2;
        }
      }
      const hwrTagW = tightTextWidth([hwrTag], 12, 36);
      const hwrLabelX = Math.max(hwrMinX + 2, bestBayMid - hwrTagW / 2);
      labelAbove(hwrLabelSegId, hwrTag, hwrLabelX, hwrY, 36, 1.8, { x: bestBayMid, y: hwrY }, false);

      if (heaterReturnPt) {
        pipeOrtho("hwr-wh", "HWR to Water Heater", net.hwrMainEdge, { x: returnLeftX, y: hwrY }, heaterReturnPt, true, "thin", "HWR", "l_vh", false);
        // Solid filled connection tee dot where HWR terminates into WH-1
        teeDot(items, heaterReturnPt, "hwr-wh-dot");
      }
    }

    originX = rightEndX + COL;
  }

  const waterExtent = oneLineItemsExtent(items);
  const extentX = Math.max(originX, waterExtent.max.x + 8, LEFT + 80);

  if (anyHot || anyHwr) {
    const legW = 47;
    const legX = extentX - (legW + 18);
    // The top datum may be occupied by fixtures when there is no roof level.
    const legY = Math.max(floorY(0), waterExtent.max.y) + (anyHwr ? 22 : 16);
    items.push(
      { shape: "line", points: [round({ x: legX, y: legY }), round({ x: legX + 12, y: legY })], weight: "medium", nodeId: "legend:cw" },
      { shape: "text", at: round({ x: legX + 14, y: legY + 1.5 }), widthMm: legW, lines: [{ text: "COLD WATER (CW)" }], nodeId: "legend:cw", role: "note" },
      { shape: "line", points: [round({ x: legX, y: legY - 6 }), round({ x: legX + 12, y: legY - 6 })], weight: "medium", dashed: true, nodeId: "legend:hw" },
      { shape: "text", at: round({ x: legX + 14, y: legY - 4.5 }), widthMm: legW, lines: [{ text: "HOT WATER (HW)" }], nodeId: "legend:hw", role: "note" },
    );
    if (anyHwr) {
      items.push(
        { shape: "line", points: [round({ x: legX, y: legY - 12 }), round({ x: legX + 12, y: legY - 12 })], weight: "thin", dashed: true, nodeId: "legend:hwr" },
        { shape: "text", at: round({ x: legX + 14, y: legY - 10.5 }), widthMm: legW, lines: [{ text: "HOT WATER RETURN (HWR)" }], nodeId: "legend:hwr", role: "note" },
      );
      drawReturnChevron(items, { x: legX + 4, y: legY - 12 }, "left", "legend:hwr");
      drawReturnChevron(items, { x: legX + 9, y: legY - 12 }, "left", "legend:hwr");
    }
  }

  const rows = [...effectiveLevels.map((l) => l.name), ...(usedUnknown ? ["No level"] : [])];
  rows.forEach((name, i) => {
    const y = floorY(i);
    items.push({ shape: "line", points: [round({ x: 0, y }), round({ x: extentX, y })], weight: "thin", nodeId: "levels" });
    items.push({ shape: "text", at: round({ x: 0, y: y + oneLineTextHeight([{ text: name }], LEFT - 4) + 1 }), widthMm: LEFT - 4, lines: [{ text: name.toUpperCase(), bold: true }], nodeId: "levels", role: "note" });
  });

  const brokenItems = applyRiserCrossingBreaks(items, 2.6, ranges, 4.2);
  return { items: brokenItems, extent: oneLineItemsExtent(brokenItems), nodes, ranges, entries, pipes };
}
