// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, asElementId, executeCommand, insertPartOnRun, withUpgradePolicy, type Command, type DiagramHints, type ModelState, type PartTypeDefinition, type RunSize, type ViewElement } from "@permitzip/bim-kernel";
import { roundDamperType } from "@permitzip/bim-library";

/**
 * A synthetic supply system shaped like the ones that print badly on the air
 * schematic: one rooftop unit, a drop into a two-outlet fitting part, a main
 * that steps down along its length with a round tap per step, a rectangular
 * sub-trunk tap, a balancing damper cut into every diffuser branch, and capped
 * trunk ends. Built through the real command path. Nothing here is a real
 * project.
 */

export const FT = 304.8;
export const IN = 25.4;
export const SUPPLY = { id: "sys-print-sa", kind: "supply_air" as const, name: "Supply Air (print)" };

const TYPES = { unit: "test.print.rooftop-unit", splitter: "test.print.two-outlet-fitting", diffuser: "test.print.diffuser" } as const;
const rect = (w: number, h: number): RunSize => ({ shape: "rect", width: w * IN, height: h * IN });
const round = (d: number): RunSize => ({ shape: "round", diameter: d * IN });

const rectPort = (id: string, label: string, position: [number, number, number], direction: [number, number, number], w: number, h: number, extra: Partial<PartTypeDefinition["connectors"][number]> = {}): PartTypeDefinition["connectors"][number] =>
  ({ id, label, domain: "duct", systemKind: "supply_air", position, direction, shape: "rect", width: w * IN, height: h * IN, ...extra });

const definition = (familyName: string, typeName: string, category: PartTypeDefinition["category"], connectors: PartTypeDefinition["connectors"], size: [number, number, number]): PartTypeDefinition => ({
  familyName,
  typeName,
  category,
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors,
  geometry: [{ kind: "box", center: [0, 0, 0], size }],
  symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "test" },
});

function commit(m: ModelState, command: Command): ModelState {
  // Every peer reads every feature: the fixture stores what a current model server stores.
  const r = withUpgradePolicy(() => true, () => executeCommand(m, command));
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return r.model;
}

const rooftopUnit = () => ({ typeId: TYPES.unit, definition: definition("Rooftop unit", "Synthetic", "mechanical_equipment", [rectPort("supply", "Supply", [0, 0, -300], [0, 0, -1], 20, 14)], [1500, 1000, 600]) });

/** A single capped stub without any terminals drawing air. */
export function cappedStub(): ModelState {
  const model: ModelState = { modelId: "capped-stub", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = commit(model, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  let m = commit(level, { type: "save_part_types", label: "Rooftop unit", types: [rooftopUnit()] });
  m = commit(m, { type: "place_part", partId: "rtu", typeId: TYPES.unit, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 14 * FT, mark: "RTU-1" });
  return commit(m, { type: "route_run", idPrefix: "stub", levelId: "lvl-1", domain: "duct", size: rect(20, 14), elevationMm: 10 * FT, system: SUPPLY, insulation: null, from: { kind: "part", partId: "rtu", connectorId: "supply" }, points: [{ x: 8 * FT, y: 0 }], capEnd: true });
}

export interface PrintSystemOptions {
  /** Steps along the main, each a smaller duct with one round tap to a diffuser. Default 4. */
  readonly steps?: number;
  /** CFM at every diffuser. Default 195. */
  readonly cfm?: number;
  /** Cut a balancing damper into every diffuser branch. Default true. */
  readonly dampers?: boolean;
  /** Close the end of the main and of the sub-trunk with caps. Default true. */
  readonly caps?: boolean;
  /** Diameter of the diffuser branches, inches. Default 8. */
  readonly branchIn?: number;
  /** Width of the west trunk, inches. Default 14; 13.875 prints a 7/8 fraction. */
  readonly westWidthIn?: number;
}

/** Ids of what the fixture built, for assertions. */
export interface PrintSystem {
  readonly model: ModelState;
  readonly unitId: string;
  readonly splitterId: string;
  readonly diffuserIds: readonly string[];
  readonly damperIds: readonly string[];
  readonly capIds: readonly string[];
}

/**
 * RTU-1 drops into Y-1 (in, east, west). East: the main, stepping down every
 * 10 ft, with a round tap, a damper and a diffuser at each step, ending in a
 * cap. West: a short trunk with a rectangular sub-trunk tap that feeds two
 * diffusers and ends in a cap.
 */
export function printSystem(opts: PrintSystemOptions = {}): PrintSystem {
  const steps = opts.steps ?? 4;
  const cfm = opts.cfm ?? 195;
  const branch = round(opts.branchIn ?? 8);
  const withDampers = opts.dampers !== false;
  const withCaps = opts.caps !== false;
  let m: ModelState = { modelId: "air-print", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const Z = 10 * FT;
  const neck = opts.branchIn ?? 8;
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = commit(m, {
    type: "save_part_types",
    label: "Air schematic print parts",
    types: [
      rooftopUnit(),
      {
        typeId: TYPES.splitter,
        definition: definition("Two-outlet fitting", "Synthetic", "duct_accessory", [
          rectPort("in", "In", [0, 0, 200], [0, 0, 1], 20, 14, { flowDirection: "in" }),
          rectPort("east", "East", [300, 0, 0], [1, 0, 0], 20, 12, { flowDirection: "out" }),
          rectPort("west", "West", [-300, 0, 0], [-1, 0, 0], 14, 10, { flowDirection: "out" }),
        ], [600, 500, 400]),
      },
      {
        typeId: TYPES.diffuser,
        definition: definition("Ceiling diffuser", "Synthetic", "air_terminal", [{ id: "neck", label: "Neck", domain: "duct", systemKind: "supply_air", position: [0, 0, 100], direction: [0, 0, 1], shape: "round", diameter: neck * IN, flow: cfm }], [600, 600, 200]),
      },
    ],
  });
  m = commit(m, { type: "place_part", partId: "rtu", typeId: TYPES.unit, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 14 * FT, mark: "RTU-1" });
  m = commit(m, { type: "place_part", partId: "split", typeId: TYPES.splitter, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: Z, mark: "Y-1" });
  m = commit(m, { type: "route_run", idPrefix: "drop", levelId: "lvl-1", domain: "duct", size: rect(20, 14), system: SUPPLY, insulation: null, points: [], from: { kind: "part", partId: "rtu", connectorId: "supply" }, to: { kind: "part", partId: "split", connectorId: "in" } });

  const diffuserIds: string[] = [];
  const damperIds: string[] = [];
  const capIds: string[] = [];
  const diffuser = (n: number, x: number, y: number): string => {
    const id = `sd-${n}`;
    m = commit(m, { type: "place_part", partId: id, typeId: TYPES.diffuser, levelId: "lvl-1", position: { x, y }, offsetMm: 8 * FT, mark: `SD-${n}` });
    diffuserIds.push(id);
    return id;
  };
  /** A round tap off `segmentId` at `x` to a new diffuser, with a damper cut into the level leg. */
  const tap = (n: number, segmentId: string, x: number, y0: number, y: number): void => {
    const sd = diffuser(n, x, y);
    const prefix = `br${n}`;
    m = commit(m, { type: "route_run", idPrefix: prefix, levelId: "lvl-1", domain: "duct", size: branch, elevationMm: Z, system: SUPPLY, insulation: null, points: [{ x, y: y0 }, { x, y }], from: { kind: "run_branch", segmentId }, to: { kind: "part", partId: sd, connectorId: "neck" } });
    if (!withDampers) return;
    const leg = Object.values(m.elements).find((e) => e.kind === "run_segment" && e.id.startsWith(`${prefix}-`) && Math.abs(e.start.z - e.end.z) < 1 && Math.abs(e.end.y - e.start.y) > 3 * FT);
    if (leg?.kind !== "run_segment") throw new Error(`branch ${n} has no level leg to take a damper`);
    const damper = roundDamperType("volume", branch.shape === "round" ? branch.diameter : 8 * IN, "supply_air", 0);
    const plan = withUpgradePolicy(() => true, () => insertPartOnRun(m, { runId: leg.id, atMm: Math.abs(leg.end.y - leg.start.y) / 2, partDefinitionId: damper.typeId, partType: damper.definition, idPrefix: `vd${n}`, mark: `VD-${n}` }));
    if ("refused" in plan) throw new Error(`damper ${n}: ${plan.refused}`);
    for (const c of plan) m = commit(m, c);
    damperIds.push(`vd${n}-part`);
  };

  // East: the main, one step every 10 ft, each smaller than the last.
  let from: Extract<Command, { type: "route_run" }>["from"] = { kind: "part", partId: "split", connectorId: "east" };
  for (let k = 1; k <= steps; k++) {
    const prefix = `main${k}`;
    const x0 = 2 * FT + (k - 1) * 10 * FT;
    const last = k === steps;
    const before = new Set(Object.keys(m.elements));
    m = commit(m, { type: "route_run", idPrefix: prefix, levelId: "lvl-1", domain: "duct", size: rect(Math.max(8, 20 - (k - 1) * 2), 12), elevationMm: Z, system: SUPPLY, insulation: null, points: k === 1 ? [{ x: x0 + 10 * FT, y: 0 }] : [{ x: x0, y: 0 }, { x: x0 + 10 * FT, y: 0 }], ...(from ? { from } : {}), ...(last && withCaps ? { capEnd: true } : {}) });
    const made = Object.values(m.elements).filter((e) => !before.has(e.id));
    const seg = made.find((e) => e.kind === "run_segment" && Math.abs(e.end.x - e.start.x) > 5 * FT);
    if (seg?.kind !== "run_segment") throw new Error(`main step ${k} has no long piece`);
    for (const e of made) if (e.kind === "run_fitting" && e.fittingType === "cap") capIds.push(e.id);
    tap(k, seg.id, x0 + 5 * FT, 0, (k % 2 === 0 ? 1 : -1) * 8 * FT);
    from = { kind: "run_end", elementId: seg.id, port: "end" };
  }

  // West: a short trunk with a rectangular sub-trunk tap feeding two diffusers.
  const beforeWest = new Set(Object.keys(m.elements));
  m = commit(m, { type: "route_run", idPrefix: "west", levelId: "lvl-1", domain: "duct", size: rect(opts.westWidthIn ?? 14, 10), elevationMm: Z, system: SUPPLY, insulation: null, points: [{ x: -14 * FT, y: 0 }], from: { kind: "part", partId: "split", connectorId: "west" }, ...(withCaps ? { capEnd: true } : {}) });
  const westMade = Object.values(m.elements).filter((e) => !beforeWest.has(e.id));
  const west = westMade.find((e) => e.kind === "run_segment" && Math.abs(e.end.x - e.start.x) > 5 * FT);
  if (west?.kind !== "run_segment") throw new Error("the west trunk has no long piece");
  for (const e of westMade) if (e.kind === "run_fitting" && e.fittingType === "cap") capIds.push(e.id);
  const beforeSub = new Set(Object.keys(m.elements));
  m = commit(m, { type: "route_run", idPrefix: "sub", levelId: "lvl-1", domain: "duct", size: rect(10, 8), elevationMm: Z, system: SUPPLY, insulation: null, points: [{ x: -8 * FT, y: 0 }, { x: -8 * FT, y: 16 * FT }], from: { kind: "run_branch", segmentId: west.id }, ...(withCaps ? { capEnd: true } : {}) });
  const subMade = Object.values(m.elements).filter((e) => !beforeSub.has(e.id));
  const sub = subMade.find((e) => e.kind === "run_segment" && Math.abs(e.end.y - e.start.y) > 5 * FT);
  if (sub?.kind !== "run_segment") throw new Error("the sub-trunk has no long piece");
  for (const e of subMade) if (e.kind === "run_fitting" && e.fittingType === "cap") capIds.push(e.id);
  for (const [i, y] of [6 * FT, 12 * FT].entries()) {
    const n = steps + 1 + i;
    const sd = diffuser(n, -14 * FT, y);
    m = commit(m, { type: "route_run", idPrefix: `subbr${n}`, levelId: "lvl-1", domain: "duct", size: branch, elevationMm: Z, system: SUPPLY, insulation: null, points: [{ x: -8 * FT, y }, { x: -14 * FT, y }], from: { kind: "run_branch", segmentId: sub.id }, to: { kind: "part", partId: sd, connectorId: "neck" } });
  }
  return { model: m, unitId: "rtu", splitterId: "split", diffuserIds, damperIds, capIds };
}

/** A live air schematic view of the fixture, held in the model as the view schema stores it. */
export function airSchematicView(id: string, hints: DiagramHints = {}): ViewElement {
  return { id: asElementId(id), kind: "view", version: 1, authoredRev: {}, name: "Air schematic", viewType: "detail", cropMin: { x: 0, y: 0 }, cropMax: { x: 1, y: 1 }, props: { discipline: "mechanical", diagram: { kind: "air_schematic", hints } } };
}

export function withView(m: ModelState, view: ViewElement): ModelState {
  return { ...m, elements: { ...m.elements, [view.id]: view } };
}
