import { z } from "zod";
import {
  appendDiagramTitleAndNotes,
  resolveField, type BimElement, type PartInstance,
  detailComponent,
  diagramContinuationText,
  diagramSheetCount,
  diagramSheetIndex,
  diagramSheetLabel,
  diagramSheetNotes,
  diagramSheetTitle,
  diagramWantsSheets,
  ONE_LINE_TEXT_MM,
  measureOneLineText,
  oneLineItemsExtent,
  oneLineTextHeight,
  oneLineTextWidth,
  partitionBalanced,
  type DiagramLayoutResult,
  type DiagramLayoutRow,
  type OneLineItem,
  type OneLineLayoutOptions,
  type OneLineTextLine,
  type OneLineTextRole,
  type Pen,
  type Vec2,
} from "@permitzip/bim-kernel";

/**
 * A radial power one-line (single-line) diagram laid out from a structured
 * description (moved from the kernel in round 12; same description, same
 * bytes): sources at the top, power flowing down through meters, cabinets,
 * switchboards, transformers, panels and loads. Bus equipment draws a heavy
 * bus with each feeder dropping from it through its overcurrent device; each
 * conductor carries its tag (sets, conductors, conduit, length) beside it;
 * each piece of equipment its name and ratings to the right of its symbol. An
 * automatic transfer switch takes a second (emergency) source in the column
 * beside it.
 *
 * It draws into the kernel's generic diagram items (`OneLineItem`) through
 * `DIAGRAM_LAYOUT_POINT` (kind `one_line`). Positions depend only on the
 * description. Coordinates are drawing mm, y up, for a drafting view at
 * SCALE: NONE (1 drawing mm prints as 1 paper mm).
 */

export const ONE_LINE_KINDS = [
  "utility",
  "meter",
  "ct_cabinet",
  "tap_box",
  "switchboard",
  "panelboard",
  "mcc",
  "transformer",
  "generator",
  "ats",
  "disconnect",
  "fused_disconnect",
  "breaker_disconnect",
  "vfd",
  "ups",
  "motor",
  "equipment",
] as const;
export type OneLineEquipmentKind = (typeof ONE_LINE_KINDS)[number];

/** Keep symbol overrides consistent in live trees and diagrams built from names. */
export function explicitOneLineKind(elements: Readonly<Record<string, BimElement>>, part: PartInstance, role?: string): OneLineEquipmentKind | undefined {
  const explicit = resolveField(elements, part.id, "param.one_line_kind").value;
  if (typeof explicit !== "string") return;
  const k = explicit.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (k === "meter_stack" || k === "meter_center") return "switchboard";
  // A generic equipment box cannot carry children. Keep the tap role so its leads stay connected.
  if (k === "wireway" || (k === "equipment" && role === "tap_box")) return "tap_box";
  return ONE_LINE_KINDS.find(x => x === k);
}

export const ONE_LINE_DEVICES = ["breaker", "drawout_breaker", "fuse", "fused_switch", "switch", "none"] as const;
export type OneLineProtectiveDevice = (typeof ONE_LINE_DEVICES)[number];

const BUS_KINDS: ReadonlySet<string> = new Set<OneLineEquipmentKind>(["switchboard", "panelboard", "mcc"]);
const SOURCE_KINDS: ReadonlySet<string> = new Set<OneLineEquipmentKind>(["utility", "generator"]);
const LOAD_KINDS: ReadonlySet<string> = new Set<OneLineEquipmentKind>(["motor", "equipment"]);

const KIND_SYMBOL: Readonly<Record<OneLineEquipmentKind, string>> = {
  utility: "elec_utility_source",
  meter: "elec_meter",
  ct_cabinet: "elec_ct_cabinet",
  tap_box: "elec_equipment",
  switchboard: "elec_bus",
  panelboard: "elec_bus",
  mcc: "elec_bus",
  transformer: "elec_transformer",
  generator: "elec_generator",
  ats: "elec_ats",
  disconnect: "elec_disconnect",
  fused_disconnect: "elec_disconnect_fused",
  breaker_disconnect: "elec_breaker",
  vfd: "elec_vfd",
  ups: "elec_ups",
  motor: "elec_motor",
  equipment: "elec_equipment",
};

const DEVICE_SYMBOL: Readonly<Record<Exclude<OneLineProtectiveDevice, "none">, string>> = {
  breaker: "elec_breaker",
  drawout_breaker: "elec_breaker_drawout",
  fuse: "elec_fuse",
  fused_switch: "elec_disconnect_fused",
  switch: "elec_disconnect",
};

const text = z.string().trim().min(1).max(120);

export const oneLineFeederSchema = z
  .object({
    device: z.enum(ONE_LINE_DEVICES).optional().describe("Overcurrent device ahead of this equipment (default: breaker when fed from a bus, none otherwise)."),
    device_label: text.optional().describe("As it prints beside the device, e.g. 400AF/400AT 3P."),
    sets: z.number().int().min(1).max(20).optional().describe("Parallel sets of conductors."),
    conductors: text.optional().describe("e.g. 4#500 KCMIL CU, 1#3/0 CU G."),
    conduit: text.optional().describe('e.g. 3" C.'),
    length_ft: z.number().positive().max(10000).optional(),
    type_mark: z.string().trim().min(1).max(12).optional().describe("Feeder type mark drawn in an oval on the conductor, e.g. F225."),
    load: text.optional().describe("Calculated connected/demand load carried on this feeder when showLoads is enabled."),
  })
  .strict();
export type OneLineFeeder = z.infer<typeof oneLineFeederSchema>;

const mainSchema = z.object({ device: z.enum(ONE_LINE_DEVICES), label: text.optional() }).strict();

export interface ElectricalOneLineNode {
  readonly id: string;
  readonly kind: OneLineEquipmentKind;
  readonly name: string;
  readonly ratings?: readonly string[];
  readonly main?: z.infer<typeof mainSchema>;
  readonly feeder?: OneLineFeeder;
  readonly spd?: boolean;
  readonly ground?: boolean;
  readonly emergency?: ElectricalOneLineNode;
  readonly children?: readonly ElectricalOneLineNode[];
  /** A space for future equipment: drawn dashed. */
  readonly placeholder?: boolean;
}

export const oneLineNodeSchema: z.ZodType<ElectricalOneLineNode> = z.lazy(() =>
  z
    .object({
      id: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/, "letters, digits, _ . - only"),
      kind: z.enum(ONE_LINE_KINDS),
      name: text,
      ratings: z.array(text).max(6).optional(),
      main: mainSchema.optional(),
      feeder: oneLineFeederSchema.optional(),
      spd: z.boolean().optional(),
      ground: z.boolean().optional(),
      placeholder: z.boolean().optional(),
      emergency: oneLineNodeSchema.optional(),
      children: z.array(oneLineNodeSchema).max(80).optional(),
    })
    .strict(),
);

export const oneLineSpecSchema = z
  .object({
    title: text.optional(),
    demolition: z.boolean().optional(),
    roots: z.array(oneLineNodeSchema).min(1).max(8),
    notes: z.array(z.string().trim().min(1).max(200)).max(12).optional(),
  })
  .strict();
export type ElectricalOneLineSpec = z.infer<typeof oneLineSpecSchema>;

/** Conservative average glyph advance, so a label's height covers its wrapping (the kernel's text metric). */
const CHAR_MM = ONE_LINE_TEXT_MM * 0.8;
/** add_drawing_item refuses a line shorter than this ("too small to see"), which would refuse the whole diagram. */
const MIN_LINE_MM = 0.5;
const MAX_ONE_LINE_NODES = 400;

const textHeight = oneLineTextHeight;

/**
 * Immutable layout metrics for one radial one-line pass. A horizontal one-line
 * is laid out top-down and turned a quarter turn, so along the flow a label
 * takes its width, not its height. Compact mode tightens columns, labels and
 * vertical zones for dense multifamily / multi-meter services.
 */
interface LayoutMetrics {
  readonly horizontal: boolean;
  readonly compact: boolean;
  readonly column: number;
  readonly columnHorizontal: number;
  readonly labelWidth: number;
  readonly accessory: number;
  readonly gap: number;
  readonly minConductor: number;
}

const STANDARD_SPACING = {
  column: 76,
  columnHorizontal: 40,
  labelWidth: 52,
  accessory: 18,
  gap: 3,
  minConductor: 10,
} as const;

const COMPACT_SPACING = {
  column: 48,
  columnHorizontal: 28,
  labelWidth: 36,
  accessory: 12,
  gap: 2,
  minConductor: 7,
} as const;

function metricsFor(horizontal: boolean, compact: boolean): LayoutMetrics {
  return { horizontal, compact, ...(compact ? COMPACT_SPACING : STANDARD_SPACING) };
}

function sym(id: string): { w: number; h: number; terminals: Readonly<Record<string, readonly [number, number]>> } {
  const s = detailComponent(id);
  if (!s) throw new Error(`One-line symbol ${id} is missing from the component library`);
  return { w: s.widthMm, h: s.heightMm, terminals: s.terminals ?? {} };
}

function feederDevice(node: ElectricalOneLineNode, parentIsBus: boolean): OneLineProtectiveDevice {
  return node.feeder?.device ?? (parentIsBus ? "breaker" : "none");
}

function feederTag(f: OneLineFeeder | undefined): OneLineTextLine[] {
  if (!f) return [];
  const cond = [f.sets && f.sets > 1 ? `(${f.sets}) SETS` : "", f.conductors ?? ""].filter((s) => s.length > 0).join(" ");
  return [cond, f.conduit ?? "", f.length_ft !== undefined ? `L = ${Math.round(f.length_ft)}'` : "", f.load ?? ""].filter((l) => l.length > 0).map((l) => ({ text: l.toUpperCase() }));
}

/** A rating line starting "! " is a warning about the equipment: it prints bold. */
function labelLines(node: ElectricalOneLineNode, width: number): OneLineTextLine[] {
  const lines = [
    { text: node.name.toUpperCase(), bold: true },
    ...(node.ratings ?? []).map((r) => ({ text: r.toUpperCase(), ...(r.startsWith("! ") ? { bold: true } : {}) })),
  ];
  return node.kind === "transformer" ? measureOneLineText(lines, width) : lines;
}

/** How much room a label takes along the flow of power. */
function along(lines: readonly OneLineTextLine[], metrics: LayoutMetrics, width = metrics.labelWidth): number {
  if (!metrics.horizontal) return textHeight(lines, width);
  return lines.length === 0 ? 0 : oneLineTextWidth(lines, width) + 2;
}

function columnWidth(metrics: LayoutMetrics): number {
  return metrics.horizontal ? metrics.columnHorizontal : metrics.column;
}

function continuationDirection(node: ElectricalOneLineNode): "from" | "on" | null {
  if (!node.placeholder) return null;
  if (/^CONT\.\s+FROM\s+SHEET\b/i.test(node.name)) return "from";
  if (/^CONT\.\s+ON\s+SHEET\b/i.test(node.name)) return "on";
  return null;
}

/** Every node, depth-first. */
function allNodes(spec: ElectricalOneLineSpec): ElectricalOneLineNode[] {
  const out: ElectricalOneLineNode[] = [];
  const walk = (n: ElectricalOneLineNode, depth: number) => {
    if (depth > 14) throw new Error(`The one-line is more than 14 levels deep at ${n.name}`);
    out.push(n);
    if (n.emergency) walk(n.emergency, depth + 1);
    for (const c of n.children ?? []) walk(c, depth + 1);
  };
  for (const r of spec.roots) walk(r, 0);
  return out;
}

/** A plain-words problem with the description, or null when it can be drawn. */
export function checkOneLineSpec(spec: ElectricalOneLineSpec): string | null {
  let nodes: ElectricalOneLineNode[];
  try {
    nodes = allNodes(spec);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  if (nodes.length > MAX_ONE_LINE_NODES) return `The one-line has ${nodes.length} pieces of equipment; ${MAX_ONE_LINE_NODES} is the most one drawing takes. Split it.`;
  const seen = new Set<string>();
  for (const n of nodes) {
    if (seen.has(n.id)) return `Two pieces of equipment have the id "${n.id}"; every id must be different.`;
    seen.add(n.id);
    if (n.emergency && n.kind !== "ats") return `${n.name} has an emergency source, but only an automatic transfer switch (kind "ats") takes one.`;
    if (n.emergency && !SOURCE_KINDS.has(n.emergency.kind)) return `The emergency source of ${n.name} must be a generator or a utility source, not ${n.emergency.kind}.`;
    if (n.emergency?.children?.length) return `${n.emergency.name} is the emergency source of ${n.name}; draw its loads under the transfer switch, not under the source.`;
    if (n.main && !BUS_KINDS.has(n.kind)) return `${n.name} has a main device, but only a switchboard, panelboard or MCC does; put the device in the next feeder instead.`;
    if (LOAD_KINDS.has(n.kind) && (n.children ?? []).length > 0) return `${n.name} is a load (${n.kind}); it can't feed anything.`;
  }
  return null;
}

interface Measured {
  readonly node: ElectricalOneLineNode;
  /** Whole width, accessories, continuation arrows and emergency column included. */
  readonly width: number;
  readonly children: readonly Measured[];
  readonly emergency: Measured | null;
  readonly accessories: number;
  readonly contFrom: ElectricalOneLineNode | null;
  readonly contTo: ElectricalOneLineNode | null;
  readonly contPadLeft: number;
  readonly contPadRight: number;
}

function measure(node: ElectricalOneLineNode, metrics: LayoutMetrics): Measured {
  const isBus = BUS_KINDS.has(node.kind);
  let contFrom: ElectricalOneLineNode | null = null;
  let contTo: ElectricalOneLineNode | null = null;
  const realChildren: ElectricalOneLineNode[] = [];
  for (const c of node.children ?? []) {
    const dir = isBus ? continuationDirection(c) : null;
    if (dir === "from" && contFrom === null) contFrom = c;
    else if (dir === "on" && contTo === null) contTo = c;
    else realChildren.push(c);
  }
  const children = realChildren.map((c) => measure(c, metrics));
  const emergency = node.emergency ? measure(node.emergency, metrics) : null;
  const accessories = (node.spd ? 1 : 0) + (node.ground && node.kind !== "transformer" ? 1 : 0);
  const contPad = metrics.compact ? 28 : 36;
  const leftStub = metrics.horizontal ? contTo : contFrom;
  const rightStub = metrics.horizontal ? contFrom : contTo;
  const contPadLeft = leftStub ? contPad : 0;
  const contPadRight = rightStub ? contPad : 0;
  const kids = children.reduce((s, c) => s + c.width, 0);
  let column = columnWidth(metrics);
  if (metrics.horizontal && !isBus) {
    // After the quarter turn the label sits above the symbol. Tall notes need room before the next bus.
    const top = sym(KIND_SYMBOL[node.kind]).w / 2 + 3 + textHeight(labelLines(node, metrics.labelWidth), metrics.labelWidth);
    if (top > column / 2) column = 2 * (top + metrics.gap);
  }
  return {
    node,
    width: Math.max(column, kids) + accessories * metrics.accessory + contPadLeft + contPadRight + (emergency ? emergency.width : 0),
    children,
    emergency,
    accessories,
    contFrom,
    contTo,
    contPadLeft,
    contPadRight,
  };
}

/** The node's own column (between its accessories/continuation stub and its right stub/emergency column) and its centre. */
function span(m: Measured, left: number, metrics: LayoutMetrics): { left: number; width: number; center: number } {
  const l = left + m.accessories * metrics.accessory + m.contPadLeft;
  const w = m.width - m.accessories * metrics.accessory - m.contPadLeft - m.contPadRight - (m.emergency?.width ?? 0);
  return { left: l, width: w, center: l + w / 2 };
}

/** Where a node's vertical line runs: a chain of single loads stays on one line, so it sits over its only child. */
function anchorX(m: Measured, left: number, metrics: LayoutMetrics): number {
  const s = span(m, left, metrics);
  const only = m.children.length === 1 ? m.children[0] : undefined;
  if (BUS_KINDS.has(m.node.kind) || !only) return s.center;
  return anchorX(only, s.left + (s.width - only.width) / 2, metrics);
}

function deviceZone(node: ElectricalOneLineNode, parentIsBus: boolean, metrics: LayoutMetrics): number {
  const dev = feederDevice(node, parentIsBus);
  if (dev === "none") return 0;
  const label = node.feeder?.device_label ? along([{ text: node.feeder.device_label }], metrics) : 0;
  return Math.max(sym(DEVICE_SYMBOL[dev]).h, label) + metrics.gap * 2;
}

const OVAL_H = 5;

function ovalWidth(mark: string): number {
  return Math.max(12, mark.length * CHAR_MM + 5);
}

function conductorZone(node: ElectricalOneLineNode, metrics: LayoutMetrics): number {
  const oval = node.feeder?.type_mark ? (metrics.horizontal ? ovalWidth(node.feeder.type_mark) : OVAL_H) + metrics.gap * 2 : 0;
  return Math.max(metrics.minConductor, along(feederTag(node.feeder), metrics) + metrics.gap * 2, oval);
}

/** Height of a node's own zone (symbol or main + bus) below its feed. */
function bodyHeight(node: ElectricalOneLineNode, metrics: LayoutMetrics): number {
  const label = along(labelLines(node, metrics.labelWidth), metrics);
  if (BUS_KINDS.has(node.kind)) {
    const main = node.main && node.main.device !== "none" ? sym(DEVICE_SYMBOL[node.main.device]).h + metrics.gap : 0;
    return Math.max(main, label) + metrics.gap * 2;
  }
  return Math.max(sym(KIND_SYMBOL[node.kind]).h, label) + metrics.gap;
}

/** A source block's height: symbol, its own device and conductor. */
function sourceHeight(node: ElectricalOneLineNode, metrics: LayoutMetrics): number {
  return bodyHeight(node, metrics) + deviceZone(node, false, metrics) + conductorZone(node, metrics);
}

class Builder {
  readonly items: OneLineItem[] = [];
  readonly nodes: Array<{ id: string; kind: OneLineEquipmentKind; name: string; center: Vec2; depth: number }> = [];
  readonly ranges: Record<string, readonly [number, number]> = {};
  readonly entries: Record<string, Vec2> = {};
  constructor(
    private readonly dashed: ReadonlySet<string>,
    readonly metrics: LayoutMetrics,
  ) {}
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;

  private grow(p: Vec2): void {
    this.minX = Math.min(this.minX, p.x);
    this.minY = Math.min(this.minY, p.y);
    this.maxX = Math.max(this.maxX, p.x);
    this.maxY = Math.max(this.maxY, p.y);
  }

  /** Future work keeps its own pattern even on a removal drawing. */
  private stroke(nodeId: string) {
    return this.dashed.has(nodeId) ? { dashed: true } : {};
  }

  line(a: Vec2, b: Vec2, nodeId: string, weight: Pen = "medium"): void {
    const ra = round(a);
    const rb = round(b);
    if (Math.hypot(rb.x - ra.x, rb.y - ra.y) < MIN_LINE_MM) return;
    this.items.push({ shape: "line", points: [ra, rb], weight, nodeId, ...this.stroke(nodeId) });
    this.grow(a);
    this.grow(b);
  }

  polyline(points: Vec2[], nodeId: string, weight: Pen = "medium"): void {
    this.items.push({ shape: "polyline", points: points.map(round), weight, nodeId, ...this.stroke(nodeId) });
    for (const p of points) this.grow(p);
  }

  oval(center: Vec2, mark: string, nodeId: string): void {
    const w = ovalWidth(mark);
    const c = round(center);
    this.items.push({ shape: "oval", center: c, text: mark.toUpperCase(), widthMm: w, heightMm: OVAL_H, nodeId, ...this.stroke(nodeId) });
    this.grow({ x: c.x - w / 2, y: c.y - OVAL_H / 2 });
    this.grow({ x: c.x + w / 2, y: c.y + OVAL_H / 2 });
  }

  /** A symbol placed so its `terminal` (unit box) lands on `at`; returns where its terminals landed. */
  component(symbolId: string, terminal: string, at: Vec2, nodeId: string): Record<string, Vec2> {
    const s = sym(symbolId);
    const t = terminal === "top" ? ([0.5, 1] as const) : (s.terminals[terminal] ?? ([0.5, 1] as const));
    const origin = round({ x: at.x - t[0] * s.w, y: at.y - t[1] * s.h });
    this.items.push({ shape: "component", symbolId, at: origin, widthMm: s.w, heightMm: s.h, nodeId, ...this.stroke(nodeId) });
    this.grow(origin);
    this.grow({ x: origin.x + s.w, y: origin.y + s.h });
    const out: Record<string, Vec2> = {
      top: round({ x: origin.x + 0.5 * s.w, y: origin.y + s.h }),
      bottom: round({ x: origin.x + 0.5 * s.w, y: origin.y }),
      left: round({ x: origin.x, y: origin.y + s.h / 2 }),
    };
    for (const [k, [u, v]] of Object.entries(s.terminals)) out[k] = round({ x: origin.x + u * s.w, y: origin.y + v * s.h });
    return out;
  }

  label(at: Vec2, lines: readonly OneLineTextLine[], nodeId: string, width = this.metrics.labelWidth, role: OneLineTextRole = "note", ref?: number): void {
    if (lines.length === 0) return;
    this.items.push({ shape: "text", at: round(at), widthMm: width, lines, nodeId, role, ...(ref !== undefined ? { ref: Math.round(ref * 100) / 100 } : {}) });
    this.grow(at);
    this.grow({ x: at.x + width, y: at.y - textHeight(lines, width) });
  }

  extent() {
    return { min: round({ x: this.minX, y: this.minY }), max: round({ x: this.maxX, y: this.maxY }) };
  }
}

function round(p: Vec2): Vec2 {
  return { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
}

/** Surge device and ground hung from `from`: from a bus's left end stepping right, or beside an inline symbol stepping left. */
function accessories(b: Builder, node: ElectricalOneLineNode, from: Vec2, start: number, step: number): void {
  let x = start;
  for (const kind of ["spd", "ground"] as const) {
    if (!node[kind] || (kind === "ground" && node.kind === "transformer")) continue;
    b.polyline([from, { x, y: from.y }, { x, y: from.y - 6 }], node.id, "thin");
    b.component(kind === "spd" ? "elec_surge_protector" : "elec_ground", "line", { x, y: from.y - 6 }, node.id);
    x += step;
  }
}

/** Draw a dashed bus continuation extension, directional arrowhead and bold continuation label off either end of a bus. */
function drawContinuationStub(b: Builder, stub: ElectricalOneLineNode, side: "left" | "right", dir: "from" | "on", busEdgeX: number, busY: number, depth: number): void {
  const m = b.metrics;
  const startIdx = b.items.length;
  const arrowLen = m.compact ? 10 : 14;
  const labelW = m.compact ? 26 : 34;
  const tipX = side === "left" ? busEdgeX - arrowLen : busEdgeX + arrowLen;
  b.entries[stub.id] = round({ x: busEdgeX, y: busY });
  b.line({ x: busEdgeX, y: busY }, { x: tipX, y: busY }, stub.id, "heavy");
  // Arrow points into the bus for CONT. FROM, and outward from the bus for CONT. ON.
  const pointIntoBus = dir === "from";
  const headX = pointIntoBus ? busEdgeX : tipX;
  const backSign = (side === "left") === pointIntoBus ? -1 : 1;
  b.polyline(
    [
      { x: headX + backSign * 3.2, y: busY + 2 },
      { x: headX, y: busY },
      { x: headX + backSign * 3.2, y: busY - 2 },
    ],
    stub.id,
    "medium",
  );
  const lines: readonly OneLineTextLine[] = [{ text: stub.name.toUpperCase(), bold: true }];
  const labelH = textHeight(lines, labelW);
  const labelX = side === "left" ? Math.min(tipX, busEdgeX - labelW) : busEdgeX + 2;
  b.label({ x: labelX, y: busY + labelH + 1.5 }, lines, stub.id, labelW, "note", tipX);
  b.nodes.push({ id: stub.id, kind: stub.kind, name: stub.name, center: round({ x: tipX, y: busY }), depth });
  b.ranges[stub.id] = [startIdx, b.items.length];
}

/** The feed ahead of a node: device with its label, conductor with its tag. Returns the y where its body starts. */
function drawFeed(b: Builder, node: ElectricalOneLineNode, x: number, y: number, parentIsBus: boolean, devZone: number, condZone: number): number {
  const m = b.metrics;
  const dev = feederDevice(node, parentIsBus);
  if (dev !== "none") {
    b.line({ x, y }, { x, y: y - m.gap }, node.id);
    const t = b.component(DEVICE_SYMBOL[dev], "line", { x, y: y - m.gap }, node.id);
    if (node.feeder?.device_label) b.label({ x: x + 4, y: y - m.gap }, [{ text: node.feeder.device_label.toUpperCase() }], node.id, m.labelWidth, "device", x);
    const load = t.load ?? t.bottom;
    if (load) b.line(load, { x, y: y - devZone }, node.id);
  } else if (devZone > 0) {
    b.line({ x, y }, { x, y: y - devZone }, node.id);
  }
  const top = y - devZone;
  b.line({ x, y: top }, { x, y: top - condZone }, node.id);
  const tag = feederTag(node.feeder);
  if (tag.length > 0) b.label({ x: x + 2.5, y: top - m.gap }, tag, node.id, m.labelWidth, "conductor", x);
  const mark = node.feeder?.type_mark;
  if (mark) {
    // On the conductor, on the side away from its tag; horizontal layouts turn, so it sits mid-conductor below the line.
    const w = ovalWidth(mark);
    b.oval(m.horizontal ? { x: x - OVAL_H / 2 - 2, y: top - condZone / 2 } : { x: x - w / 2 - 2, y: top - condZone / 2 }, mark, node.id);
  }
  return top - condZone;
}

/** Children under a point: from a bus (each through its own device) or a tap off an inline piece. */
function drawChildren(b: Builder, kids: readonly Measured[], parent: Measured, left: number, from: Vec2, fromBus: boolean, depth: number, tapBottom?: Vec2): void {
  if (kids.length === 0) return;
  const metrics = b.metrics;
  const s = span(parent, left, metrics);
  let cursor = s.left + (s.width - kids.reduce((sum, k) => sum + k.width, 0)) / 2;
  const sibDevice = fromBus ? Math.max(0, ...kids.map((k) => deviceZone(k.node, true, metrics))) : 0;
  let y = from.y;
  if (!fromBus && kids.length > 1) {
    let cxCursor = cursor;
    const centers = kids.map((k) => {
      const cx = anchorX(k, cxCursor, metrics);
      cxCursor += k.width;
      return cx;
    });
    if (tapBottom) {
      // Each conductor leaves its own point on the enclosure. Bend the outer runs first.
      const pitch = sym(KIND_SYMBOL.tap_box).w / (kids.length + 1);
      const outlet = (i: number) => tapBottom.x + (i - (kids.length - 1) / 2) * pitch;
      const split = centers.filter((cx, i) => cx < outlet(i)).length;
      y = from.y - metrics.gap * Math.max(split, kids.length - split);
      centers.forEach((cx, i) => {
        const x = outlet(i);
        const bend = from.y - metrics.gap * (i < split ? i : kids.length - 1 - i);
        b.polyline([{ x, y: tapBottom.y }, { x, y: bend }, { x: cx, y: bend }, { x: cx, y }], parent.node.id, "thin");
      });
    } else {
      y = from.y - metrics.gap * 2;
      b.line(from, { x: from.x, y }, parent.node.id);
      b.line({ x: Math.min(...centers, from.x), y }, { x: Math.max(...centers, from.x), y }, parent.node.id, "wide");
    }
  }
  for (const k of kids) {
    place(b, k, cursor, { x: kids.length === 1 && !fromBus ? from.x : anchorX(k, cursor, metrics), y }, fromBus, depth, sibDevice);
    cursor += k.width;
  }
}

/** One node whose feed starts at `entry` (on the parent's bus, or under its load terminal). */
function place(b: Builder, m: Measured, left: number, entry: Vec2, parentIsBus: boolean, depth: number, siblingDeviceZone: number): void {
  const start = b.items.length;
  b.entries[m.node.id] = round(entry);
  placeBody(b, m, left, entry, parentIsBus, depth, siblingDeviceZone);
  b.ranges[m.node.id] = [start, b.items.length];
}

function placeBody(b: Builder, m: Measured, left: number, entry: Vec2, parentIsBus: boolean, depth: number, siblingDeviceZone: number): void {
  const metrics = b.metrics;
  const node = m.node;
  const s = span(m, left, metrics);
  const x = anchorX(m, left, metrics);
  if (Math.abs(entry.x - x) > 0.01) b.line(entry, { x, y: entry.y }, node.id);
  const devZone = Math.max(deviceZone(node, parentIsBus, metrics), siblingDeviceZone);
  // A transfer switch's emergency source sits beside it, below the parent's bus: the feed is long enough for it.
  const condZone = m.emergency
    ? Math.max(conductorZone(node, metrics), metrics.gap * 2 + sourceHeight(m.emergency.node, metrics) + 4 - devZone)
    : conductorZone(node, metrics);
  const y = drawFeed(b, node, x, entry.y, parentIsBus, devZone, condZone);
  const body = bodyHeight(node, metrics);
  const label = labelLines(node, metrics.labelWidth);

  if (BUS_KINDS.has(node.kind)) {
    let yy = y;
    const mainLabelW = metrics.compact ? 24 : 30;
    if (node.main && node.main.device !== "none") {
      b.line({ x, y }, { x, y: y - metrics.gap }, node.id);
      const t = b.component(DEVICE_SYMBOL[node.main.device], "line", { x, y: y - metrics.gap }, node.id);
      if (node.main.label) b.label({ x: x - 4 - mainLabelW, y: y - metrics.gap }, [{ text: node.main.label.toUpperCase() }], node.id, mainLabelW, "device", x);
      yy = (t.load ?? t.bottom ?? { x, y: y - metrics.gap }).y;
    }
    const busY = y - body;
    b.line({ x, y: yy }, { x, y: busY }, node.id);
    const centers = (() => {
      let c = s.left + (s.width - m.children.reduce((sum, k) => sum + k.width, 0)) / 2;
      return m.children.map((k) => {
        const cx = anchorX(k, c, metrics);
        c += k.width;
        return cx;
      });
    })();
    const minHalfBus = metrics.compact ? 12 : 18;
    const childPad = metrics.compact ? 6 : 8;
    const busLeft = Math.min(x - minHalfBus, ...centers.map((c) => c - childPad)) - m.accessories * metrics.accessory;
    const busRight = Math.max(x + minHalfBus, ...centers.map((c) => c + childPad));
    b.line({ x: busLeft, y: busY }, { x: busRight, y: busY }, node.id, "heavy");
    b.label({ x: x + (metrics.compact ? 5 : 7), y }, label, node.id, metrics.labelWidth, "equipment", x);
    b.nodes.push({ id: node.id, kind: node.kind, name: node.name, center: { x, y: busY }, depth });
    if (m.accessories > 0) accessories(b, node, { x: busLeft, y: busY }, busLeft + metrics.accessory / 2, metrics.accessory);
    if (m.contFrom) {
      drawContinuationStub(b, m.contFrom, metrics.horizontal ? "right" : "left", "from", metrics.horizontal ? busRight : busLeft, busY, depth + 1);
    }
    if (m.contTo) {
      drawContinuationStub(b, m.contTo, metrics.horizontal ? "left" : "right", "on", metrics.horizontal ? busLeft : busRight, busY, depth + 1);
    }
    drawChildren(b, m.children, m, left, { x, y: busY }, true, depth + 1);
    return;
  }

  // Inline equipment on the line, label to its right.
  // Use the visible tree so hiding or restoring the last load also updates the switch.
  const symbolId = node.kind === "fused_disconnect" && m.children.length === 0 ? "elec_disconnect_fused_end" : KIND_SYMBOL[node.kind];
  const shape = sym(symbolId);
  let terms: Record<string, Vec2>;
  if (node.kind === "ats") {
    const lineX = x + ((shape.terminals.line ?? [0.5, 1])[0] - 0.5) * shape.w;
    b.polyline([{ x, y }, { x, y: y - metrics.gap }, { x: lineX, y: y - metrics.gap }, { x: lineX, y: y - metrics.gap * 2 }], node.id);
    terms = b.component(symbolId, "line", { x: lineX, y: y - metrics.gap * 2 }, node.id);
  } else {
    terms = b.component(symbolId, shape.terminals.line ? "line" : "top", { x, y }, node.id);
  }
  const symBottom = (terms.bottom ?? { x, y: y - shape.h }).y;
  b.label({ x: x + shape.w / 2 + 3, y }, label, node.id, metrics.labelWidth, "equipment", x);
  b.nodes.push({ id: node.id, kind: node.kind, name: node.name, center: { x, y: (y + symBottom) / 2 }, depth });
  // Keep the branch inside the symbol footprint so turning it on never shifts a feeder.
  if (node.ground && terms.secondary) {
    const { x: sx, y: sy } = terms.secondary;
    b.polyline([terms.secondary, { x: sx - 2.6, y: sy - 2.6 }, { x: sx - 4, y: sy - 2.6 }], node.id, "medium");
    for (let i = 0; i < 3; i++) {
      const x = sx - 4 - i;
      const half = 1.8 - 0.6 * i;
      b.line({ x, y: sy - 2.6 + half }, { x, y: sy - 2.6 - half }, node.id, "medium");
    }
  }
  if (m.accessories > 0 && terms.left) accessories(b, node, terms.left, terms.left.x - 8, -metrics.accessory);

  if (m.emergency && node.kind === "ats") {
    const emT = terms.emergency;
    if (!emT) throw new Error("The transfer switch symbol has no emergency terminal");
    const emX = s.left + s.width + m.contPadRight + m.emergency.width / 2;
    // Run across just under the feeder tag, above this switch's label.
    const runY = y + metrics.gap / 2;
    const emTop = runY + metrics.gap + sourceHeight(m.emergency.node, metrics);
    const emBottom = placeSource(b, m.emergency, emX, emTop, depth);
    b.polyline([{ x: emX, y: emBottom }, { x: emX, y: runY }, { x: emT.x, y: runY }, { x: emT.x, y: emT.y }], m.emergency.node.id);
  }

  const kids = m.children;
  if (kids.length === 0) return;
  const exit = terms.load ?? terms.bottom;
  if (!exit) return;
  const bottom = y - body;
  const taps = node.kind === "tap_box" && kids.length > 1;
  if (!taps && exit.y > bottom) b.line(exit, { x: exit.x, y: bottom }, node.id);
  drawChildren(b, kids, m, left, { x: exit.x, y: bottom }, false, depth + 1, taps ? exit : undefined);
}

/** A source drawn from `topY` down: symbol, its own device and conductor. Returns the y its conductor ends at. */
function placeSource(b: Builder, m: Measured, x: number, topY: number, depth: number): number {
  const metrics = b.metrics;
  const node = m.node;
  const shape = sym(KIND_SYMBOL[node.kind]);
  const terms = b.component(KIND_SYMBOL[node.kind], "top", { x, y: topY }, node.id);
  b.label({ x: x + shape.w / 2 + 3, y: topY }, labelLines(node, metrics.labelWidth), node.id, metrics.labelWidth, "equipment", x);
  b.nodes.push({ id: node.id, kind: node.kind, name: node.name, center: { x, y: topY - shape.h / 2 }, depth });
  if (m.accessories > 0 && terms.left) accessories(b, node, terms.left, terms.left.x - 8, -metrics.accessory);
  const bodyBottom = topY - bodyHeight(node, metrics);
  const out = terms.load ?? terms.bottom;
  if (out && out.y > bodyBottom) b.line(out, { x, y: bodyBottom }, node.id);
  return drawFeed(b, node, x, bodyBottom, false, deviceZone(node, false, metrics), conductorZone(node, metrics));
}

/** Children in reverse, all the way down: a horizontal layout turns a quarter turn, so the first child ends up on top. */
function reversed(n: ElectricalOneLineNode): ElectricalOneLineNode {
  return { ...n, ...(n.children ? { children: [...n.children].reverse().map(reversed) } : {}) };
}

/** A quarter turn counter-clockwise: power flowing down the sheet flows left to right. */
function turn(p: Vec2): Vec2 {
  return round({ x: -p.y, y: p.x });
}

/** A vertical layout's items turned to flow left to right; text stays upright beside the line it labels. */
function turnItems(items: readonly OneLineItem[]): OneLineItem[] {
  return items.map((item): OneLineItem => {
    switch (item.shape) {
      case "component":
        return { ...item, at: turn(item.at), rotationDeg: 90 };
      case "line":
        return { ...item, points: [turn(item.points[0]), turn(item.points[1])] };
      case "polyline":
        return { ...item, points: item.points.map(turn) };
      case "oval":
        return { ...item, center: turn(item.center) };
      case "circle":
        return { ...item, center: turn(item.center) };
      case "arc":
        return { ...item, center: turn(item.center), startDeg: item.startDeg + 90 };
      case "text": {
        if (item.ref === undefined) return { ...item, at: turn(item.at) };
        // Along the flow from where the label started; beside the line on the side it was on.
        // Keep the label's gap from the line (it clears the symbol), now above or below it.
        const h = textHeight(item.lines, item.widthMm);
        const right = item.at.x >= item.ref;
        const gap = right ? item.at.x - item.ref : item.ref - (item.at.x + item.widthMm);
        return { ...item, at: round({ x: -item.at.y, y: right ? item.ref + gap + h : item.ref - Math.max(2, gap) }) };
      }
    }
  });
}

function placeholders(spec: ElectricalOneLineSpec): Set<string> {
  const out = new Set<string>();
  const walk = (n: ElectricalOneLineNode) => {
    if (n.placeholder) out.add(n.id);
    if (n.emergency) walk(n.emergency);
    for (const c of n.children ?? []) walk(c);
  };
  for (const r of spec.roots) walk(r);
  return out;
}

/** Options controlling deterministic multi-sheet partitioning of a wide one-line spec. */
export interface SplitOneLineOptions {
  /** Explicit total sheet count (1..20). When omitted, derived from `maxWidthMm` (defaults to 1). */
  readonly sheetCount?: number;
  /** Target maximum diagram width on paper (mm) when inferring `sheetCount`. */
  readonly maxWidthMm?: number;
  /** Use compact spacing metrics when measuring widths against `maxWidthMm`. */
  readonly compact?: boolean;
  /** Orientation used when estimating widths against `maxWidthMm`. */
  readonly orientation?: OneLineLayoutOptions["orientation"];
  /** Optional 1-based sheet labels (e.g. `["E-601", "E-602"]`) used on continuation callouts. */
  readonly sheetNumbers?: readonly string[];
}

/** One sheet produced by `splitOneLineSpec`. */
export interface SplitOneLineSheet {
  /** 1-based sheet index (`1..sheetCount`). */
  readonly sheetIndex: number;
  /** Total number of sheets produced. */
  readonly sheetCount: number;
  /** Sheet display label used in continuation stubs (from `sheetNumbers` or `"1"`, `"2"`, …). */
  readonly sheetLabel: string;
  /** Partitioned spec ready for `layoutRadialOneLine` (always passes `checkOneLineSpec`). */
  readonly spec: ElectricalOneLineSpec;
  /** Id of the wide bus whose children were partitioned, or null if unsplit / split at roots. */
  readonly splitBusId: string | null;
  /** Sheet label this sheet continues from (present on sheets `2..sheetCount`). */
  readonly continuedFrom?: string;
  /** Sheet label this sheet continues onto (present on sheets `1..sheetCount - 1`). */
  readonly continuedOn?: string;
}

function uniqueStubId(base: string, used: Set<string>): string {
  let candidate = base.slice(0, 40);
  let n = 1;
  while (used.has(candidate)) {
    const suffix = `_${n++}`;
    candidate = `${base.slice(0, 40 - suffix.length)}${suffix}`;
  }
  used.add(candidate);
  return candidate;
}

function replaceBusChildren(node: ElectricalOneLineNode, targetBusId: string, nextChildren: readonly ElectricalOneLineNode[]): ElectricalOneLineNode {
  if (node.id === targetBusId) return { ...node, children: nextChildren };
  if (!node.children || node.children.length === 0) return node;
  let changed = false;
  const mapped = node.children.map((c) => {
    const next = replaceBusChildren(c, targetBusId, nextChildren);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...node, children: mapped } : node;
}

/**
 * Partition a wide one-line spec deterministically across multiple sheets in O(N):
 * locates the widest multi-child bus (e.g. a multifamily main distribution board or
 * meter stack) and splits its children into balanced contiguous slices with
 * `CONT. ON SHEET <N>` / `CONT. FROM SHEET <N>` continuation stubs.
 */
export function splitOneLineSpec(spec: ElectricalOneLineSpec, opts: SplitOneLineOptions = {}): readonly SplitOneLineSheet[] {
  const metrics = metricsFor(opts.orientation === "horizontal", opts.compact === true);
  const measuredRoots = spec.roots.map((r) => measure(r, metrics));
  const totalWidth = measuredRoots.reduce((sum, r) => sum + r.width, 0);

  const desiredSheets = diagramSheetCount(totalWidth, opts);

  const singleSheet = (): readonly SplitOneLineSheet[] => [
    {
      sheetIndex: 1,
      sheetCount: 1,
      sheetLabel: diagramSheetLabel(1, opts.sheetNumbers),
      spec,
      splitBusId: null,
    },
  ];
  if (desiredSheets <= 1) return singleSheet();

  // Single O(N) pass to find the widest bus with >= 2 real children.
  let bestBus: { readonly measured: Measured; readonly kidsWidth: number; readonly depth: number } | null = null;
  const scan = (m: Measured, depth: number) => {
    if (BUS_KINDS.has(m.node.kind) && m.children.length >= 2) {
      const kidsWidth = m.children.reduce((s, c) => s + c.width, 0);
      if (
        !bestBus ||
        kidsWidth > bestBus.kidsWidth ||
        (kidsWidth === bestBus.kidsWidth && m.children.length > bestBus.measured.children.length) ||
        (kidsWidth === bestBus.kidsWidth && m.children.length === bestBus.measured.children.length && depth < bestBus.depth)
      ) {
        bestBus = { measured: m, kidsWidth, depth };
      }
    }
    for (const c of m.children) scan(c, depth + 1);
  };
  for (const r of measuredRoots) scan(r, 0);

  if (bestBus !== null) {
    const chosen: Measured = (bestBus as { readonly measured: Measured }).measured;
    const busNode = chosen.node;
    const realKids = chosen.children.map((c) => c.node);
    const kidWidths = chosen.children.map((c) => c.width);
    const slices = partitionBalanced(realKids, kidWidths, desiredSheets);
    const count = slices.length;
    if (count <= 1) return singleSheet();

    const usedIds = new Set(allNodes(spec).map((n) => n.id));
    return slices.map((slice, idx): SplitOneLineSheet => {
      const sheetIndex = idx + 1;
      const sheetLabel = diagramSheetLabel(sheetIndex, opts.sheetNumbers);
      const continuedFrom = sheetIndex > 1 ? diagramSheetLabel(sheetIndex - 1, opts.sheetNumbers) : undefined;
      const continuedOn = sheetIndex < count ? diagramSheetLabel(sheetIndex + 1, opts.sheetNumbers) : undefined;
      const contFromStub: ElectricalOneLineNode | null = continuedFrom
        ? {
            id: uniqueStubId(`cont_from_s${sheetIndex}`, usedIds),
            kind: "equipment",
            name: diagramContinuationText("from", continuedFrom),
            feeder: { device: "none" },
            placeholder: true,
          }
        : null;
      const contToStub: ElectricalOneLineNode | null = continuedOn
        ? {
            id: uniqueStubId(`cont_to_s${sheetIndex}`, usedIds),
            kind: "equipment",
            name: diagramContinuationText("on", continuedOn),
            feeder: { device: "none" },
            placeholder: true,
          }
        : null;
      const busChildren: ElectricalOneLineNode[] = [...(contFromStub ? [contFromStub] : []), ...slice, ...(contToStub ? [contToStub] : [])];
      const title = diagramSheetTitle(spec.title, sheetIndex, count);
      const sheetRoots: readonly ElectricalOneLineNode[] =
        sheetIndex === 1
          ? spec.roots.map((r) => replaceBusChildren(r, busNode.id, busChildren))
          : [
              {
                id: busNode.id,
                kind: busNode.kind,
                name: busNode.name,
                ...(busNode.ratings ? { ratings: busNode.ratings } : {}),
                children: busChildren,
              },
            ];
      const sheetSpec: ElectricalOneLineSpec = {
        ...(title ? { title } : {}),
        ...(spec.demolition ? { demolition: true } : {}),
        roots: [...sheetRoots],
        ...(diagramSheetNotes(spec.notes, sheetIndex, count) ? { notes: spec.notes } : {}),
      };
      return {
        sheetIndex,
        sheetCount: count,
        sheetLabel,
        spec: sheetSpec,
        splitBusId: busNode.id,
        ...(continuedFrom ? { continuedFrom } : {}),
        ...(continuedOn ? { continuedOn } : {}),
      };
    });
  }

  // Fallback when no single bus has >= 2 children: partition multiple roots across sheets.
  if (spec.roots.length >= 2) {
    const slices = partitionBalanced(spec.roots, measuredRoots.map((r) => r.width), desiredSheets);
    const count = slices.length;
    if (count <= 1) return singleSheet();
    return slices.map((slice, idx): SplitOneLineSheet => {
      const sheetIndex = idx + 1;
      const sheetLabel = diagramSheetLabel(sheetIndex, opts.sheetNumbers);
      const continuedFrom = sheetIndex > 1 ? diagramSheetLabel(sheetIndex - 1, opts.sheetNumbers) : undefined;
      const continuedOn = sheetIndex < count ? diagramSheetLabel(sheetIndex + 1, opts.sheetNumbers) : undefined;
      const title = diagramSheetTitle(spec.title, sheetIndex, count);
      return {
        sheetIndex,
        sheetCount: count,
        sheetLabel,
        spec: {
          ...(title ? { title } : {}),
          ...(spec.demolition ? { demolition: true } : {}),
          roots: slice,
          ...(diagramSheetNotes(spec.notes, sheetIndex, count) ? { notes: spec.notes } : {}),
        },
        splitBusId: null,
        ...(continuedFrom ? { continuedFrom } : {}),
        ...(continuedOn ? { continuedOn } : {}),
      };
    });
  }

  return singleSheet();
}

/** The radial layout as the kernel's diagram result (with where each node's feed leaves its parent). */
export interface RadialOneLineLayout extends DiagramLayoutResult {
  readonly nodes: ReadonlyArray<{ readonly id: string; readonly kind: OneLineEquipmentKind; readonly name: string; readonly center: Vec2; readonly depth: number }>;
}

function runRadialLayout(spec: ElectricalOneLineSpec, metrics: LayoutMetrics): RadialOneLineLayout {
  const turned = metrics.horizontal;
  const b = new Builder(placeholders(spec), metrics);
  let left = 0;
  for (const root of (turned ? [...spec.roots].reverse().map(reversed) : spec.roots).map((r) => measure(r, metrics))) {
    const x = anchorX(root, left, metrics);
    if (SOURCE_KINDS.has(root.node.kind)) {
      // A source's own feeder (if any) is its service conductor to what it feeds.
      const start = b.items.length;
      b.entries[root.node.id] = round({ x, y: 0 });
      const bottom = placeSource(b, root, x, 0, 0);
      drawChildren(b, root.children, root, left, { x, y: bottom }, false, 1);
      b.ranges[root.node.id] = [start, b.items.length];
    } else {
      place(b, root, left, { x, y: 0 }, false, 0, 0);
    }
    left += root.width;
  }
  const items: OneLineItem[] = turned ? turnItems(b.items) : [...b.items];
  const nodes = turned ? b.nodes.map((n) => ({ ...n, center: turn(n.center) })) : b.nodes;
  const entries = turned ? Object.fromEntries(Object.entries(b.entries).map(([k, v]) => [k, turn(v)])) : b.entries;
  // The title and the numbered notes print where every diagram's do (the kernel's shared blocks).
  appendDiagramTitleAndNotes(items, { ...(spec.title ? { title: spec.title } : {}), ...(spec.notes ? { notes: spec.notes } : {}) });
  return { items, ...(spec.demolition === true ? { pattern: "dotted" } : {}), extent: oneLineItemsExtent(items), nodes, ranges: b.ranges, entries };
}

/** Lay out the whole diagram; throws the plain reason when the description can't be drawn. */
export function layoutRadialOneLine(spec: ElectricalOneLineSpec, options: Omit<OneLineLayoutOptions, "model"> = {}): RadialOneLineLayout {
  const problem = checkOneLineSpec(spec);
  if (problem) throw new Error(problem);
  const turned = options.orientation === "horizontal";

  let activeSpec = spec;
  if (diagramWantsSheets(options)) {
    const sheets = splitOneLineSpec(spec, {
      ...(options.sheetCount !== undefined ? { sheetCount: options.sheetCount } : {}),
      ...(options.maxWidthMm !== undefined ? { maxWidthMm: options.maxWidthMm } : {}),
      ...(options.compact !== undefined ? { compact: options.compact } : {}),
      ...(options.orientation !== undefined ? { orientation: options.orientation } : {}),
      ...(options.sheetNumbers !== undefined ? { sheetNumbers: options.sheetNumbers } : {}),
    });
    activeSpec = sheets[diagramSheetIndex(options.sheetIndex, sheets.length) - 1]?.spec ?? spec;
  }

  let compact = options.compact === true;
  if (options.compact === undefined && options.maxWidthMm !== undefined && Number.isFinite(options.maxWidthMm) && options.maxWidthMm > 0) {
    if (!turned) {
      const stdMetrics = metricsFor(false, false);
      const naturalWidth = activeSpec.roots.reduce((sum, r) => sum + measure(r, stdMetrics).width, 0);
      if (naturalWidth > options.maxWidthMm) compact = true;
    } else {
      const stdLayout = runRadialLayout(activeSpec, metricsFor(true, false));
      if (stdLayout.extent.max.x - stdLayout.extent.min.x > options.maxWidthMm) {
        return runRadialLayout(activeSpec, metricsFor(true, true));
      }
      return stdLayout;
    }
  }

  return runRadialLayout(activeSpec, metricsFor(turned, compact));
}

/** A stored one-line spec this row can read: an object with a list of roots (the strict schema runs where a person writes one). */
function isOneLineSpec(stored: unknown): stored is ElectricalOneLineSpec {
  return typeof stored === "object" && stored !== null && "roots" in stored && Array.isArray(stored.roots);
}

const NO_ROOTS = "This one-line has no equipment to draw";

function readLayoutOptions(raw: Readonly<Record<string, unknown>> | undefined): Omit<OneLineLayoutOptions, "model" | "orientation"> {
  if (!raw) return {};
  const compact = typeof raw["compact"] === "boolean" ? raw["compact"] : undefined;
  const maxWidthMm = typeof raw["maxWidthMm"] === "number" && Number.isFinite(raw["maxWidthMm"]) ? raw["maxWidthMm"] : undefined;
  const sheetIndex = typeof raw["sheetIndex"] === "number" && Number.isFinite(raw["sheetIndex"]) ? raw["sheetIndex"] : undefined;
  const sheetCount = typeof raw["sheetCount"] === "number" && Number.isFinite(raw["sheetCount"]) ? raw["sheetCount"] : undefined;
  const rawNums = raw["sheetNumbers"];
  const sheetNumbers = Array.isArray(rawNums) && rawNums.every((s): s is string => typeof s === "string") ? rawNums : undefined;
  return {
    ...(compact !== undefined ? { compact } : {}),
    ...(maxWidthMm !== undefined ? { maxWidthMm } : {}),
    ...(sheetIndex !== undefined ? { sheetIndex } : {}),
    ...(sheetCount !== undefined ? { sheetCount } : {}),
    ...(sheetNumbers !== undefined ? { sheetNumbers } : {}),
  };
}

/** The radial one-line through the kernel's diagram layout point (kind `one_line`, frozen). */
export const ONE_LINE_LAYOUT_ROW: DiagramLayoutRow = {
  kind: "one_line",
  label: "One-line diagram",
  check: (stored) => (isOneLineSpec(stored) ? checkOneLineSpec(stored) : NO_ROOTS),
  layout: (stored, ctx) => {
    if (!isOneLineSpec(stored)) return { refused: NO_ROOTS };
    const problem = checkOneLineSpec(stored);
    if (problem) return { refused: problem };
    return layoutRadialOneLine(stored, {
      ...(ctx.orientation ? { orientation: ctx.orientation } : {}),
      ...readLayoutOptions(ctx.options),
    });
  },
};
