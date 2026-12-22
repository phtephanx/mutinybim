// SPDX-License-Identifier: Apache-2.0
import { levelElevationOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import { ipcEdition } from "@permitzip/bim-calc";
import { sizePipeSystem, type PipeSizeProposal } from "@permitzip/bim-pack-plumbing";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the other plumbing demos.
const X0 = 330_000;
const Y0 = 274_000;

// Keep the original model IDs so existing links survive sheet renumbering.
export const VENT_HEADER_GROUP = "group-p109-vent-header";
export const VENT_HEADER_SYSTEM = "sys-p109-vent";
export const VENT_HEADER_DRAIN_SYSTEM = "sys-p109-san";
export const VENT_HEADER_SHEET = "sheet-p109";
export const VENT_HEADER_PLAN = "view-p109-vent-header";
export const VENT_HEADER_ELEVATION = "view-p109-vent-header-elev";
/** The three stacks: id prefix, name and plan offset (ft east of X0). B rises to the one roof terminal. */
export const VENT_HEADER_STACKS: readonly (readonly [string, string, number])[] = [
  ["p109-a", "1", 0],
  ["p109-b", "2", 8],
  ["p109-c", "3", 16],
];
/** Each floor's water closet (4 DFU) on every stack: 8 DFU at each stack's base. */
const CLOSET_DFU = 4;

const VENT = { id: VENT_HEADER_SYSTEM, kind: "vent" as const, name: "Vent header demo" };
const SAN = { id: VENT_HEADER_DRAIN_SYSTEM, kind: "sanitary" as const, name: "Vent header demo sanitary" };
const pipe = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pvc" as const });

/** `<prefix>-s<n>`: a piece of that run itself, not of a run named after it. */
const pieceOf = (prefix: string, id: string) => id.startsWith(`${prefix}-s`) && /^\d+$/.test(id.slice(prefix.length + 2));

/** The piece of a run spanning height `z` (mm, in the Level 1 frame). */
function pieceAt(model: ModelState, prefix: string, z: number): string {
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "run_segment" || !pieceOf(prefix, el.id)) continue;
    if (Math.abs(el.start.x - el.end.x) > 1 || Math.abs(el.start.y - el.end.y) > 1) continue;
    if (Math.min(el.start.z, el.end.z) < z && z < Math.max(el.start.z, el.end.z)) return el.id;
  }
  throw new Error(`showcase: no ${prefix} piece at ${Math.round(z / FT)} ft`);
}

/** The vertical piece of a run whose top is highest. */
function topPiece(model: ModelState, prefix: string): string {
  let best: { id: string; z: number } | null = null;
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "run_segment" || !pieceOf(prefix, el.id)) continue;
    if (Math.abs(el.start.x - el.end.x) > 1 || Math.abs(el.start.y - el.end.y) > 1) continue;
    const z = Math.max(el.start.z, el.end.z);
    if (!best || z > best.z) best = { id: el.id, z };
  }
  if (!best) throw new Error(`showcase: no ${prefix} riser`);
  return best.id;
}

const heights = (model: ModelState) => {
  const l2 = levelElevationOf(model.elements, "L2");
  const roof = levelElevationOf(model.elements, "ROOF");
  return { l2, roof, stackTop: roof - 3 * FT, header: roof - 1 * FT, ventTop: roof - 2 * FT, terminal: roof + 1 * FT };
};

/**
 * P-111 (#1288): three soil stacks, each with a water closet on Level 1 and
 * Level 2, whose stack vents join one vent header under the roof that runs to
 * the open air at one point. Synthetic, on its own systems, far outside the
 * campus and hidden in every other view. Each step is one command list: the
 * caller commits it before the next reads the model.
 */
export function showcaseVentHeaderDrains(model: ModelState): readonly Command[] {
  const { stackTop } = heights(model);
  const [a, b, c] = VENT_HEADER_STACKS;
  if (!a || !b || !c) return [];
  // The building drain under Level 1, falling west, turning up as stack 3 at its east end; stacks 1 and 2 drop to it.
  return [
    { type: "route_run", idPrefix: `${c[0]}`, levelId: "L1", domain: "pipe", size: pipe(4), elevationMm: -2 * FT, system: SAN, flow: "against_points", points: [pt(X0 - 6 * FT, Y0), { ...pt(X0 + c[2] * FT, Y0), elevationMm: stackTop }] },
    ...[a, b].map(([prefix, , dx]): Command => ({
      type: "route_run", idPrefix: prefix, levelId: "L1", domain: "pipe", size: pipe(4), elevationMm: stackTop, system: SAN,
      points: [pt(X0 + dx * FT, Y0 + 4 * FT), { ...pt(X0 + dx * FT, Y0 + 4 * FT), elevationMm: -2 * FT }, pt(X0 + dx * FT, Y0)],
      to: { kind: "run_branch", segmentId: `${c[0]}-s1` },
    })),
  ];
}

/** A water closet's 3" branch on each floor of each stack, with its load point. */
export function showcaseVentHeaderFixtures(model: ModelState): readonly Command[] {
  const { l2 } = heights(model);
  const out: Command[] = [];
  const points: Array<{ hostId: string; port: string; connectionType: string; values: { dfu: number }; mark: string }> = [];
  for (const [prefix, name, dx] of VENT_HEADER_STACKS) {
    const y = dx === VENT_HEADER_STACKS[2]?.[2] ? Y0 : Y0 + 4 * FT;
    for (const [f, z] of [1.5 * FT, l2 + 1.5 * FT].entries()) {
      const id = `${prefix}-wc${f + 1}`;
      out.push({ type: "route_run", idPrefix: id, levelId: "L1", domain: "pipe", size: pipe(3), elevationMm: z, system: SAN, points: [pt(X0 + dx * FT + 4 * FT, y), pt(X0 + dx * FT, y)], to: { kind: "run_branch", segmentId: pieceAt(model, prefix, z) } });
      points.push({ hostId: `${id}-s1`, port: "start", connectionType: "", values: { dfu: CLOSET_DFU }, mark: `WC-${name}0${f + 1}` });
    }
  }
  out.push({ type: "create_load_point", points });
  // IPC 708.1.3: a cleanout near the base of each stack, on the horizontal drain 2 ft past its foot.
  for (const [prefix] of VENT_HEADER_STACKS) {
    const foot = footDrain(model, prefix);
    out.push({ type: "place_run_accessory", accessoryId: `${prefix}-co`, segmentId: foot.id, atMm: foot.atMm, family: "dwv.cleanout_wye" });
  }
  return out;
}

/** The horizontal drain leaving a stack's foot, and the distance along it 2 ft from the foot. */
function footDrain(model: ModelState, prefix: string): { readonly id: string; readonly atMm: number } {
  const drains = Object.values(model.elements).filter((el) => el.kind === "run_segment" && el.systemId === VENT_HEADER_DRAIN_SYSTEM && el.id.startsWith("p109-") && !el.id.includes("-wc"));
  let lowest: { x: number; y: number; z: number } | null = null;
  for (const el of drains) {
    if (el.kind !== "run_segment" || !pieceOf(prefix, el.id) || Math.abs(el.start.x - el.end.x) > 1 || Math.abs(el.start.y - el.end.y) > 1) continue;
    for (const e of [el.start, el.end]) if (!lowest || e.z < lowest.z) lowest = e;
  }
  if (!lowest) throw new Error(`showcase: no ${prefix} stack foot`);
  for (const el of drains) {
    if (el.kind !== "run_segment" || Math.abs(el.start.z - el.end.z) > 0.25 * FT) continue;
    for (const [end, other] of [[el.start, el.end], [el.end, el.start]] as const) {
      if (Math.hypot(end.x - lowest.x, end.y - lowest.y) > 1 * FT) continue;
      const len = Math.hypot(other.x - end.x, other.y - end.y);
      const along = Math.min(2 * FT, len / 2);
      return { id: el.id, atMm: Math.round(end === el.start ? along : len - along) };
    }
  }
  throw new Error(`showcase: no drain at the foot of ${prefix}`);
}

/** Name the stacks 1, 2 and 3, as `plumbing.manageStack` does. */
export function showcaseVentHeaderNames(model: ModelState): readonly Command[] {
  return [{ type: "name_stacks", stacks: VENT_HEADER_STACKS.map(([prefix, number]) => ({ stackId: `stack-${prefix}`, pipeId: topPiece(model, prefix), number, name: `Vent header demo stack ${number}` })) } as unknown as Command];
}

/** The stack vents, drawn 1-1/2" (too small, on purpose): 1 and 3 stop under the header, 2 rises through the roof. */
export function showcaseVentHeaderStackVents(model: ModelState): readonly Command[] {
  const { ventTop, terminal } = heights(model);
  return VENT_HEADER_STACKS.map(([prefix, , dx]): Command => {
    const terminalStack = dx === VENT_HEADER_STACKS[1]?.[2];
    const y = dx === VENT_HEADER_STACKS[2]?.[2] ? Y0 : Y0 + 4 * FT;
    const top = topPiece(model, prefix);
    const seg = model.elements[top];
    const port = seg?.kind === "run_segment" && seg.end.z > seg.start.z ? "end" : "start";
    return { type: "route_run", idPrefix: `${prefix}-sv`, levelId: "L1", domain: "pipe", size: pipe(1.5), system: VENT, elevationMm: terminalStack ? terminal : ventTop, from: { kind: "run_end", elementId: top, port }, points: [pt(X0 + dx * FT, y)] };
  });
}

/** The header (904.5): from the tops of stack vents 1 and 3 across into stack vent 2. */
export function showcaseVentHeaderHeader(model: ModelState): readonly Command[] {
  const { header } = heights(model);
  const [a, b, c] = VENT_HEADER_STACKS;
  if (!a || !b || !c) return [];
  return [
    { type: "route_run", idPrefix: "p109-hdr-w", levelId: "L1", domain: "pipe", size: pipe(1.5), system: VENT, elevationMm: header, from: { kind: "run_end", elementId: `${a[0]}-sv-s1`, port: "end" }, points: [pt(X0 + b[2] * FT, Y0 + 4 * FT)], to: { kind: "run_branch", segmentId: `${b[0]}-sv-s1` } },
    { type: "route_run", idPrefix: "p109-hdr-e", levelId: "L1", domain: "pipe", size: pipe(1.5), system: VENT, elevationMm: header, from: { kind: "run_end", elementId: `${c[0]}-sv-s1`, port: "end" }, points: [pt(X0 + c[2] * FT, Y0 + 4 * FT), pt(X0 + b[2] * FT, Y0 + 4 * FT)], to: { kind: "run_branch", segmentId: `${b[0]}-sv-s1` } },
  ];
}

/** The vent proposals as the plumbing code sizes them on this model (VPC 2021). */
export function showcaseVentHeaderSizing(model: ModelState): readonly PipeSizeProposal[] {
  const r = sizePipeSystem(model, VENT_HEADER_SYSTEM, ipcEdition("2021"));
  return r.ok ? r.sizing.proposals : [];
}

/** The sizing applied, as `plumbing.sizeSystem` with `apply: true` does: the Showcase shows the vents as sized. */
export function showcaseVentHeaderSize(model: ModelState): readonly Command[] {
  const sizes = showcaseVentHeaderSizing(model).filter((p) => p.change !== "same").map((p) => ({ segmentId: p.segmentId, nominalIn: p.proposedIn }));
  return sizes.length > 0 ? [{ type: "set_pipe_sizes", idPrefix: "p109-size", systemId: VENT_HEADER_SYSTEM, label: "Size the P-111 vents", sizes } as unknown as Command] : [];
}

/**
 * The sheet, its plan, its elevation and its note, with every piece kept to
 * those views. `asDrawn` is the sizing before `showcaseVentHeaderSize`, so the
 * note says what was drawn and what the code needed.
 */
export function showcaseVentHeaderSheet(model: ModelState, asDrawn: readonly PipeSizeProposal[]): readonly Command[] {
  const groupId = VENT_HEADER_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && (el.systemId === VENT_HEADER_SYSTEM || el.systemId === VENT_HEADER_DRAIN_SYSTEM))
    .map((el) => el.id);
  const proposals = asDrawn;
  const header = proposals.find((p) => p.ventKind === "vent_header");
  const stackVent = proposals.find((p) => p.ventKind === "stack_vent");
  const fmt = (p: PipeSizeProposal | undefined) => (p ? `${p.dfu ?? "?"} DFU, ${p.developedLengthFt ?? "?"} ft developed length: ${p.proposed}" needed against ${p.current ?? "?"}" drawn (${p.governs})` : "not sized");
  const { roof } = heights(model);
  const [a, , c] = VENT_HEADER_STACKS;
  if (!a || !c) throw new Error("P-111 draws three stacks");
  return [
    { type: "create_group", groupId, name: "P-111 Vent Header", description: "Three soil stacks whose stack vents join a vent header to one roof terminal; shown only on P-111.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: VENT_HEADER_PLAN,
      name: "Vent header over three stacks",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 3 * FT, Y0 - 3 * FT), max: pt(X0 + 19 * FT, Y0 + 7 * FT) },
      props: { level: "Roof", discipline: "plumbing", scale: 24, viewBottomMm: Math.round(-4 * FT), viewDepthMm: Math.round(4 * FT), showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    {
      type: "create_view",
      viewId: VENT_HEADER_ELEVATION,
      name: "Stacks and vent header, looking north",
      viewType: "elevation",
      crop: { min: pt(0, -3 * FT), max: pt(22 * FT, roof + 3 * FT) },
      props: {
        scale: 24,
        discipline: "plumbing",
        groupDisplay: { [groupId]: "show" },
        section: { start: pt(X0 - 3 * FT, Y0 - 2 * FT), end: pt(X0 + 19 * FT, Y0 - 2 * FT), depthMm: Math.round(9 * FT), direction: 1 },
      },
    },
    { type: "create_sheet", sheetId: VENT_HEADER_SHEET, number: "P-111", name: "VENT HEADER JOINING THREE STACKS", discipline: "plumbing", group: "Plumbing", sortOrder: 611 },
    { type: "place_viewport", viewportId: "vp-p109-vent-header-elev", sheetId: VENT_HEADER_SHEET, viewId: VENT_HEADER_ELEVATION, center: { x: 240, y: 340 }, scale: 24 },
    { type: "place_viewport", viewportId: "vp-p109-vent-header", sheetId: VENT_HEADER_SHEET, viewId: VENT_HEADER_PLAN, center: { x: 600, y: 340 }, scale: 24 },
    {
      type: "create_view",
      viewId: "sched-p109-header-stacks",
      name: "Stacks Vented Through Stack 2",
      viewType: "schedule",
      props: {
        discipline: "plumbing",
        scheduleV2: {
          name: "STACKS VENTED THROUGH STACK 2",
          source: { kind: "classes", classes: ["mep.pipe"], includeSubclasses: true },
          columns: [
            { id: "number", kind: "field", path: "stack.number", heading: "STACK", widthMm: 22 },
            { id: "name", kind: "field", path: "stack.name", heading: "NAME", widthMm: 62 },
            { id: "size", kind: "field", path: "stack.size", heading: "SIZE", widthMm: 22 },
            { id: "level_range", kind: "field", path: "stack.level_range", heading: "LEVELS", widthMm: 46 },
            { id: "dfu", kind: "field", path: "stack.dfu", heading: "DFU", widthMm: 24, total: true },
            { id: "count", kind: "field", path: "count", heading: "PIPE PIECES", widthMm: 24 },
          ],
          // Two stacks picked by number with one filter (#1296): their vents join the header into stack 2's, the one terminal through the roof.
          filters: [
            { path: "group_id", op: "equals", value: groupId },
            { path: "stack.number", op: "in", value: [a[1], c[1]] },
          ],
          sort: [{ path: "stack.number", direction: "asc" }],
          groups: [{ path: "stack.number", header: false, footer: false, totals: false }],
          grandTotals: true,
          itemize: false,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.3, emptyText: "—" },
        },
      },
    },
    { type: "place_viewport", viewportId: "vp-p109-header-stacks", sheetId: VENT_HEADER_SHEET, viewId: "sched-p109-header-stacks", center: { x: 685, y: 120 } },
    {
      type: "create_text_note",
      itemId: "note-p109-vent-header",
      ownerId: VENT_HEADER_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: STACK VENTS AND A VENT HEADER SIZED ON THE WHOLE STACK (VPC 2021 906.1, 904.5)", bold: true }] },
        { runs: [{ text: `Three 4" soil stacks, each with a water closet (${CLOSET_DFU} DFU) on Level 1 and Level 2. Each stack carries on above its top as a stack vent; the vents of stacks 1 and 3 join a header under the roof that runs into stack 2's vent, the one terminal through the roof. Every vent was drawn 1-1/2"; plumbing.sizeSystem (apply: true) sized them, and the drawing shows the result.` }] },
        { runs: [{ text: "Stack vent (906.1): ", bold: true }, { text: `Table 906.1 on the DFU at the stack's base (the number the stack catalog lists), not only the fixtures above the vent connection, and the developed length from the vent connection to the open air (note a). Stack 1's: ${fmt(stackVent)}.` }] },
        { runs: [{ text: "Vent header (904.5): ", bold: true }, { text: `the sum of the DFU of every stack joined, and the longest developed length from the base of the most distant stack to the terminal, as a direct extension of one stack. ${fmt(header)}.` }] },
        { runs: [{ text: "plumbing.sizeSystem names each vent's ventKind (stack_vent, vent_stack, vent_header, or a 906.2 individual, branch or relief vent) and never offers a size below 906.1 / 906.2. The vent-header-stacks example script builds and sizes the same arrangement." }] },
      ],
    },
  ];
}
