import { ipcTables, nominalLabel } from "@permitzip/bim-calc";
import {
  elementsOfKind,
  fittingFamily,
  highestRoofTopAt,
  lengthText,
  nominalInOf,
  placedConnectors,
  runNeighbours,
  serviceOf,
  unitSystemOf,
  worldConnector,
  type BimElement,
  type ModelState,
  type PartInstance,
  type PortRef,
  type RunFitting,
  type UnitSystem,
} from "@permitzip/bim-kernel";
import { dist, lerp, ventPipeIndex, type P3, type SegInfo, type Tap } from "./vent-pipe-index";
import { ventByTable } from "../calc/plumbing/vent-table";
import { projectPlumbingSettings } from "../routing/pipe/plumbing-catalog";
import { resolvePlumbingCodeRulesFromEntry, type ResolvedPlumbingCodeRules } from "../routing/pipe/plumbing-settings";
import {
  STACK_MIN_RISE_MM,
  fixtureDfu,
  fixtureHasOwnVent,
  isAirAdmittanceValvePart,
  isDeclaredVentThroughRoof,
  isPlumbingFixturePart,
  isVentTakeoffBelowCenterline,
  partDefOf,
  partVentMethod,
  readPartParam,
  readPartText,
  throughInlineDrainPart,
} from "./venting";

/**
 * Where vents connect and how they are laid out (#1128), read from one walk of
 * the drainage and vent piping:
 *
 *  - **Trap to vent (IPC 909.1, Table 909.1; 909.2).** The developed length of a
 *    fixture drain from its trap weir to its vent, by trap size, and its total fall
 *    against its own diameter. The self_siphoning fixture flag
 *    takes precedence over the water closet classification for the exception.
 *  - **A fixture drain that drops before it is vented (IPC 909.2, 1002.1).** A
 *    vertical leg between the trap and the vent makes an S trap.
 *  - **Horizontal wet vents (IPC 912.1, 912.2.1).** At most one wet-vented fixture
 *    drain upstream of the dry-vented fixture drain connection; each fixture drain
 *    joins the wet vent on its own; only bathroom group fixtures on that floor
 *    drain into it.
 *  - **Dry vent rise (IPC 905.4, 905.5).** A dry vent rises to 6 in. above the flood
 *    level rim of the highest fixture it serves before it turns level or joins
 *    other vent piping.
 *  - **Vent piping that cannot drain (IPC 905.2).** Vent pipe with no path down to a
 *    drain: a riser capped at the bottom, a sag, a vent joined to nothing.
 *  - **Air admittance valves (IPC 918.3.1, 918.4, 918.7).** Same floor, on a
 *    horizontal branch, high enough above the drain it vents, within the vent's
 *    length for its size, and one vent to the open air in the system.
 *  - **Vent headers (IPC 904.5, Table 906.1).** Sized on the fixture units of every
 *    stack joined to it and the longest developed length.
 *
 * Project limits come from `plumbing_settings.codeRules.venting`. The codeBasis
 * label identifies the adopted basis; changing it alone does not load amendments.
 * Check the supplied IPC 2021 Table 909.1 defaults and VPC 2021 Table 906.1
 * against the locally adopted code before relying on them. The trap of a
 * fixture is taken at its drain connector, or at the foot of the tailpiece when
 * the drain leaves straight down (IPC 1002.1 allows 24 in. from outlet to trap
 * weir). A fixture vented at its own vent connector has no trap arm drawn on its
 * drain: the level piece from that connector to where the vent turns up stands
 * for it. A long lead calls for verification of the actual weir, not an automatic resize.
 *
 * One call walks every fixture once. Costs are linear in the drainage and vent
 * piping; nothing here scans the model per fixture.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type VentLayoutRule =
  | "trap-arm-length"
  | "trap-arm-fall"
  | "fixture-drain-vertical-before-vent"
  | "wet-vent-order"
  | "wet-vent-connections"
  | "dry-vent-rise"
  | "vent-drain-back"
  | "air-admittance-valve-check"
  | "vent-roof-terminal"
  | "vent-header-sizing"
  | "common-vent";

export const VENT_LAYOUT_RULES: readonly VentLayoutRule[] = [
  "trap-arm-length",
  "trap-arm-fall",
  "fixture-drain-vertical-before-vent",
  "wet-vent-order",
  "wet-vent-connections",
  "dry-vent-rise",
  "vent-drain-back",
  "air-admittance-valve-check",
  "vent-roof-terminal",
  "vent-header-sizing",
  "common-vent",
];

export type VentLayoutCode =
  | "trap_arm_limit_unknown"
  | "trap_arm_too_long"
  | "trap_arm_fall"
  | "drain_vertical_before_vent"
  | "wet_vent_too_many_upstream"
  | "wet_vent_shared_connection"
  | "wet_vent_other_fixture"
  | "dry_vent_level_below_rim"
  | "dry_vent_joins_below_rim"
  | "vent_no_drain"
  | "vent_cannot_drain"
  | "aav_other_floor"
  | "aav_not_on_branch"
  | "aav_too_low"
  | "aav_vent_undersized"
  | "aav_open_air_unverified"
  | "aav_no_open_air_vent"
  | "vent_terminal_below_roof"
  | "vent_terminal_roof_unverified"
  | "vent_header_limit_unknown"
  | "vent_header_undersized"
  | "double_sanitary_tee_back_to_back_wc";

export interface VentLayoutFinding {
  readonly rule: VentLayoutRule;
  readonly code: VentLayoutCode;
  readonly severity: "error" | "warning";
  readonly elementIds: readonly string[];
  readonly anchorId: string;
  /** The pipe system the finding is reported under (the fixture's drain, or the vent piping). */
  readonly systemId: string | null;
  /** World millimetres. */
  readonly at: { readonly x: number; readonly y: number; readonly z: number };
  readonly message: string;
  readonly cite: string;
  readonly fixHint: string;
}

/** How one fixture's trap is vented, as the walk found it. */
export interface FixtureVenting {
  readonly fixtureId: string;
  readonly mark: string;
  readonly fixtureClass: FixtureClass;
  readonly trapIn: number;
  /** "own": at the fixture's vent connector; "dry": a vent pipe on the drain; "wet": a wet-vented branch; "stack": a stack vent; null: no vent found downstream. */
  readonly ventedBy: "own" | "dry" | "wet" | "stack" | null;
  /** Developed length from trap weir to vent, mm ("own": the level piece from the fixture's vent connector to where the vent turns up). */
  readonly trapArmMm: number;
  readonly fallMm: number;
  readonly verticalDropMm: number;
  /** The project limit for this trap size, mm. Null for self-siphoning fixtures or missing rows (reported for vented traps). */
  readonly limitMm: number | null;
  /**
   * Two fixture drains joined at one double fitting (back-to-back fixtures on a
   * double sanitary tee, double fixture fitting or double wye) may share their vent
   * at that interconnection or downstream of it (IPC 911.1 / 911.2): the
   * fitting and the other fixtures vented there. Null if no shared vent was found.
   */
  readonly commonVent: { readonly fittingId: string; readonly withFixtureIds: readonly string[] } | null;
}

export interface VentLayoutAnalysis {
  readonly findings: readonly VentLayoutFinding[];
  readonly fixtures: readonly FixtureVenting[];
  /** Findings by rule, then by the system they are reported under ("" when none). */
  readonly byRule: ReadonlyMap<VentLayoutRule, ReadonlyMap<string, readonly VentLayoutFinding[]>>;
}

export type FixtureClass = "water_closet" | "lavatory" | "bathtub" | "shower" | "bidet" | "floor_drain" | "urinal" | "sink" | "other";

/** IPC Chapter 2, "bathroom group": a water closet, lavatory, bathtub or shower, with or without a bidet or an emergency floor drain. */
const BATHROOM_GROUP: ReadonlySet<FixtureClass> = new Set<FixtureClass>(["water_closet", "lavatory", "bathtub", "shower", "bidet", "floor_drain"]);

const CLASS_WORDS: ReadonlyArray<readonly [FixtureClass, RegExp]> = [
  ["water_closet", /\b(water[- ]?closets?|toilets?|wc)\b/i],
  ["urinal", /\burinals?\b/i],
  ["bidet", /\bbidets?\b/i],
  ["lavatory", /\b(lavator\w*|lav|hand[- ]?sinks?)\b/i],
  ["bathtub", /\b(bath[- ]?tubs?|tubs?|baths?)\b/i],
  ["shower", /\bshowers?\b/i],
  ["floor_drain", /\b(floor|trench|hub)[- ]?drains?\b/i],
  ["sink", /\bsinks?\b/i],
];

const CLASS_STARTER: Readonly<Record<string, FixtureClass>> = {
  "WC-FT": "water_closet",
  "WC-FV": "water_closet",
  WC: "water_closet",
  UR: "urinal",
  LAV: "lavatory",
  HS: "lavatory",
  FD: "floor_drain",
  TD: "floor_drain",
  SH: "shower",
  BT: "bathtub",
  TUB: "bathtub",
};

const CLASS_LABEL: Readonly<Record<FixtureClass, string>> = {
  water_closet: "water closet",
  lavatory: "lavatory",
  bathtub: "bathtub",
  shower: "shower",
  bidet: "bidet",
  floor_drain: "floor drain",
  urinal: "urinal",
  sink: "sink",
  other: "fixture",
};

const MM_PER_IN = 25.4;
const MM_PER_FT = 304.8;
/** Two points this close are the same point; a pipe this far out of level is level (drawing tolerance, not a code limit). */
const TOL_MM = 25;
/** A level piece of vent this short is a fitting's own offset, not a level run (drawing tolerance, not a code limit). */
const LEVEL_JOG_MM = 150;
const LIST_CAP = 8;
const FIXTURE_CAP = 200;

interface VentPoint {
  readonly kind: "own" | "dry" | "wet" | "stack";
  readonly at: P3;
  /** The fitting, vent pipe or drain at the vent point. */
  readonly elementId: string;
  /** The first vent element, for a dry vent ("own": the node on the fixture's vent connector). */
  readonly ventStart: string | null;
  /** Wet vents: the dry-vented fixture drain connection is downstream of this fixture's own connection. */
  readonly downstream: boolean;
  /** The drain the vent point is on, and how far along it. */
  readonly hostSegId: string | null;
  readonly hostS: number;
  /** The fitting through which this fixture's drain entered that drain (null: it is the same pipe). */
  readonly entryId: string | null;
}

interface Fixture {
  readonly part: PartInstance;
  readonly name: string;
  readonly cls: FixtureClass;
  readonly selfSiphoning: boolean;
  readonly island: boolean;
  readonly drainNode: string;
  readonly drainAt: P3;
  readonly trapIn: number;
  readonly rimZ: number;
  readonly dfu: number;
  readonly systemId: string | null;
  ownVent: boolean;
  vent: VentPoint | null;
  armMm: number;
  fallMm: number;
  verticalDropMm: number;
  firstJunction: { readonly hostSegId: string; readonly vertical: boolean } | null;
  readonly armIds: string[];
  /** Vented at its own vent connector: where the vent turns up (the dry vent proper), and the level piece before it. */
  ownRise: string[];
  ownLead: string[];
  /** The double fitting the fixture drain first joins another drain through, and the plan length of drain from the fixture to it. */
  doubleEntry: { readonly fittingId: string; readonly planMm: number } | null;
  /** The other fixtures on that double fitting. */
  commonWith: Fixture[];
}

interface BranchInfo {
  /** Fixtures draining through this node (capped at FIXTURE_CAP). */
  readonly fixtures: readonly string[];
  readonly dfu: number;
  /** The one fixture, when the piping above is that fixture's own drain and nothing else joins it. */
  readonly single: string | null;
  /** A vent pipe joins that single fixture's drain. */
  readonly singleHasTakeoff: boolean;
}

const idOfNode = (node: string): string => {
  const hash = node.indexOf("#");
  return hash >= 0 ? node.slice(0, hash) : node;
};

function refNode(els: Elements, ref: PortRef | undefined): string | null {
  if (!ref) return null;
  const other = els[ref.elementId];
  if (!other) return null;
  return other.kind === "part" ? `${other.id}#${ref.port}` : other.id;
}

/** What kind of fixture a part is: by its starter connection type, else by the words in its family and type name. */
export function fixtureClassOf(els: Elements, part: PartInstance): FixtureClass {
  const def = partDefOf(els, part);
  if (!def) return "other";
  const starter = readPartParam(def, part, "default_connection_type");
  if (typeof starter === "string") {
    const byStarter = CLASS_STARTER[starter.trim().toUpperCase()];
    if (byStarter) return byStarter;
  }
  const words = `${def.familyName} ${def.typeName}`;
  for (const [cls, re] of CLASS_WORDS) if (re.test(words)) return cls;
  return "other";
}

/** The size named in a sentence: `1-1/2 in.`. */
const inchText = (inches: number): string => `${nominalLabel(inches)} in.`;

const listed = (names: readonly string[]): string => (names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`);

class Dwv {
  readonly pipes: ReturnType<typeof ventPipeIndex>;
  readonly segs: ReadonlyMap<string, SegInfo>;
  readonly parent = new Map<string, string | null>();
  readonly children = new Map<string, string[]>();
  /** Where flow leaves each drain pipe, as a distance from its start. */
  readonly exitS = new Map<string, number>();
  readonly tapsOnDrain: ReadonlyMap<string, readonly Tap[]>;
  readonly tapOfVentEnd: ReadonlyMap<string, Tap>;
  readonly fixtures: Fixture[] = [];
  readonly fixtureByDrainNode = new Map<string, Fixture>();
  readonly fixtureById = new Map<string, Fixture>();
  readonly drainComponentOf = new Map<string, number>();
  private readonly branchMemo = new Map<string, BranchInfo>();
  private readonly upstreamVentMemo = new Map<string, boolean>();
  private readonly takeoffMemo = new Map<string, string | null>();
  private readonly stackVentMemo = new Map<string, { readonly topVent: boolean; readonly takeoffZ: readonly number[] }>();

  constructor(
    readonly els: Elements,
    readonly rules: ResolvedPlumbingCodeRules,
    readonly units: UnitSystem,
  ) {
    this.pipes = ventPipeIndex(els);
    this.segs = this.pipes.segs;
    this.tapsOnDrain = this.pipes.tapsOnDrain;
    this.tapOfVentEnd = this.pipes.tapOfVentEnd;
    this.orientDrains();
    this.indexFixtures();
  }

  len(mm: number): string {
    return lengthText(mm, this.units);
  }

  atLeast(mm: number): string {
    return lengthText(mm, this.units, { round: "up" });
  }

  worldZ(levelId: string, z: number): number {
    return this.pipes.worldZ(levelId, z);
  }

  fittingAt(fit: RunFitting): P3 {
    return { x: fit.position.x, y: fit.position.y, z: this.worldZ(fit.levelId, fit.position.z) };
  }

  pointOn(info: SegInfo, s: number): P3 {
    return info.len < 1e-6 ? info.a : lerp(info.a, info.b, Math.max(0, Math.min(1, s / info.len)));
  }

  /** Every element joined to this one, read from the links themselves (a vent takeoff hosted on a drain counts). */
  neighbours(node: string): string[] {
    if (node.includes("#")) return runNeighbours(this.els, node);
    const el = this.els[node];
    const out: string[] = [];
    const push = (n: string | null) => {
      if (n && !out.includes(n)) out.push(n);
    };
    if (el?.kind === "run_segment") {
      push(refNode(this.els, el.links.start));
      push(refNode(this.els, el.links.end));
      for (const b of el.branches) if (this.els[b]) push(b);
    } else if (el?.kind === "run_fitting") {
      for (const port of el.ports) push(refNode(this.els, port.link));
      if (el.host && this.els[el.host.segmentId]) push(el.host.segmentId);
    }
    return out;
  }

  isDrainNode(node: string): boolean {
    const hash = node.indexOf("#");
    if (hash >= 0) {
      const part = this.els[node.slice(0, hash)];
      if (part?.kind !== "part") return false;
      const def = partDefOf(this.els, part);
      const c = def?.connectors.find((x) => x.id === node.slice(hash + 1));
      return c?.domain === "pipe" && (c.systemKind === "sanitary" || c.systemKind === "grease_waste");
    }
    const el = this.els[node];
    if (el?.kind === "run_segment") return this.segs.get(el.id)?.kind === "drain";
    // A hosted fitting with no ports (e.g. a P-trap) sits on the drain. It adds no
    // tributary or junction that would end the single-fixture path to a wet vent.
    if (el?.kind === "run_fitting" && el.host && el.ports.length === 0) return false;
    return el?.kind === "run_fitting" && el.domain === "pipe" && this.pipes.kindOfSystem(el.systemId) === "drain";
  }

  isVentPipe(node: string): boolean {
    const el = this.els[node];
    if (el?.kind === "run_segment") return this.segs.get(el.id)?.kind === "vent";
    return el?.kind === "run_fitting" && el.domain === "pipe" && this.pipes.kindOfSystem(el.systemId) === "vent";
  }

  /** Where `other` joins the pipe, as a distance from its start; null when it doesn't. */
  private joinS(info: SegInfo, other: string): number | null {
    if (refNode(this.els, info.seg.links.start) === other) return 0;
    if (refNode(this.els, info.seg.links.end) === other) return info.len;
    const h = info.hosted.find((x) => x.id === other);
    return h ? Math.max(0, Math.min(info.len, h.s)) : null;
  }

  /** Give every drain a downstream neighbour: the tree from each connected network's outlet (its lowest way out). */
  private orientDrains(): void {
    const seen = new Set<string>();
    let component = 0;
    for (const start of [...this.segs.keys()].sort()) {
      if (seen.has(start) || this.segs.get(start)?.kind !== "drain") continue;
      const nodes: string[] = [];
      const queue = [start];
      seen.add(start);
      while (queue.length > 0) {
        const n = queue.pop() as string;
        nodes.push(n);
        for (const m of this.neighbours(n)) {
          if (seen.has(m) || !this.isDrainNode(m)) continue;
          seen.add(m);
          queue.push(m);
        }
      }
      component += 1;
      for (const n of nodes) this.drainComponentOf.set(n, component);
      // The outlet: a part that only receives (a sewer connection, a pump, an interceptor), else the lowest open pipe end.
      let root: { node: string; z: number; pref: number; exit?: number } | null = null;
      const better = (c: { node: string; z: number; pref: number; exit?: number }) => {
        if (!root || c.z < root.z - 1 || (Math.abs(c.z - root.z) <= 1 && (c.pref < root.pref || (c.pref === root.pref && c.node < root.node)))) root = c;
      };
      for (const n of nodes) {
        const info = this.segs.get(n);
        if (info) {
          if (!info.seg.links.start) better({ node: n, z: info.a.z, pref: 1, exit: 0 });
          if (!info.seg.links.end) better({ node: n, z: info.b.z, pref: 1, exit: info.len });
          continue;
        }
        if (!n.includes("#")) continue;
        const part = this.els[idOfNode(n)];
        if (part?.kind !== "part" || isPlumbingFixturePart(this.els, part)) continue;
        if (this.neighbours(n).filter((m) => this.isDrainNode(m)).length !== 1) continue;
        const at = this.connectorAt(part, n.slice(n.indexOf("#") + 1));
        if (at) better({ node: n, z: at.z, pref: 0 });
      }
      if (!root) {
        for (const n of nodes) {
          const info = this.segs.get(n);
          if (!info) continue;
          better(info.a.z <= info.b.z ? { node: n, z: info.a.z, pref: 2, exit: 0 } : { node: n, z: info.b.z, pref: 2, exit: info.len });
        }
      }
      if (!root) continue;
      const chosen = root as { node: string; z: number; pref: number; exit?: number };
      this.parent.set(chosen.node, null);
      if (chosen.exit !== undefined) this.exitS.set(chosen.node, chosen.exit);
      const order = [chosen.node];
      for (let i = 0; i < order.length; i++) {
        const n = order[i] as string;
        for (const m of this.neighbours(n).sort()) {
          if (this.parent.has(m) || !this.isDrainNode(m)) continue;
          this.parent.set(m, n);
          const kids = this.children.get(n);
          if (kids) kids.push(m);
          else this.children.set(n, [m]);
          const info = this.segs.get(m);
          if (info) this.exitS.set(m, this.joinS(info, n) ?? 0);
          order.push(m);
        }
      }
    }
  }

  connectorAt(part: PartInstance, connectorId: string): P3 | null {
    const type = this.els[part.typeId];
    if (type?.kind !== "part_type") return null;
    const c = placedConnectors(type, part).find((x) => x.id === connectorId);
    if (!c) return null;
    const w = worldConnector(part, c);
    return { x: w.position.x, y: w.position.y, z: this.worldZ(part.levelId, w.position.z) };
  }

  private indexFixtures(): void {
    for (const part of elementsOfKind(this.els, "part")) {
      if (part.planned !== undefined || !isPlumbingFixturePart(this.els, part)) continue;
      const def = partDefOf(this.els, part);
      const type = this.els[part.typeId];
      if (!def || type?.kind !== "part_type") continue;
      for (const c of placedConnectors(type, part)) {
        if (c.domain !== "pipe" || (c.systemKind !== "sanitary" && c.systemKind !== "grease_waste")) continue;
        const node = `${part.id}#${c.id}`;
        if (!this.parent.has(node) || this.parent.get(node) === null) continue;
        const w = worldConnector(part, c);
        const drainAt: P3 = { x: w.position.x, y: w.position.y, z: this.worldZ(part.levelId, w.position.z) };
        const first = this.els[idOfNode(this.parent.get(node) as string)];
        const firstIn = first?.kind === "run_segment" ? nominalInOf(first.size) : 0;
        const connectorIn = typeof c.diameter === "number" && c.diameter > 0 ? Math.round((c.diameter / MM_PER_IN) * 1000) / 1000 : 0;
        const rim = readPartParam(def, part, "rim_height");
        const height = readPartParam(def, part, "height");
        const base = this.worldZ(part.levelId, part.offsetMm);
        const cls = fixtureClassOf(this.els, part);
        const selfSiphoning = readPartParam(def, part, "self_siphoning");
        const words = readPartText(def, part);
        const f: Fixture = {
          part,
          name: part.mark.trim() || part.id,
          cls,
          selfSiphoning: typeof selfSiphoning === "boolean" ? selfSiphoning : cls === "water_closet",
          island: partVentMethod(this.els, part) === "island" || /\bisland[- ]?(sink|fixture|vent|lav)/i.test(words),
          drainNode: node,
          drainAt,
          trapIn: connectorIn || firstIn,
          rimZ: base + (typeof rim === "number" && Number.isFinite(rim) ? rim : typeof height === "number" && Number.isFinite(height) ? height : 0),
          dfu: fixtureDfu(this.els, part),
          systemId: first?.kind === "run_segment" || first?.kind === "run_fitting" ? first.systemId : null,
          ownVent: false,
          vent: null,
          armMm: 0,
          fallMm: 0,
          verticalDropMm: 0,
          firstJunction: null,
          armIds: [],
          ownRise: [],
          ownLead: [],
          doubleEntry: null,
          commonWith: [],
        };
        this.fixtures.push(f);
        this.fixtureByDrainNode.set(node, f);
        this.fixtureById.set(part.id, f);
        break;
      }
    }
  }

  /** The first vent element joined at a fitting (a vent pipe, or a valve, reached through fittings alone), ignoring `skip`; null when there is none. */
  ventTakeoffAt(fittingId: string, skip: ReadonlySet<string>): string | null {
    const memoKey = skip.size === 0 ? fittingId : null;
    if (memoKey !== null && this.takeoffMemo.has(memoKey)) return this.takeoffMemo.get(memoKey) ?? null;
    const fit = this.els[fittingId];
    let found: string | null = null;
    if (fit?.kind === "run_fitting") {
      const seen = new Set<string>([fittingId, ...skip]);
      const queue = [fittingId];
      while (queue.length > 0 && found === null) {
        const id = queue.shift() as string;
        // Keep the physical joint for drain-back and AAV checks, but it cannot protect a trap.
        if (isVentTakeoffBelowCenterline(this.els, this.els[id])) continue;
        for (const nb of this.neighbours(id)) {
          if (seen.has(nb)) continue;
          seen.add(nb);
          if (this.segs.get(nb)?.kind === "vent") {
            found = nb;
            break;
          }
          if (nb.includes("#")) {
            if (isAirAdmittanceValvePart(this.els, this.els[idOfNode(nb)])) {
              found = nb;
              break;
            }
            continue;
          }
          const el = this.els[nb];
          // Only fittings carry the walk on; a drain's own fittings and pipes are the drain, not a vent.
          if (el?.kind === "run_fitting" && !this.parent.has(nb)) queue.push(nb);
        }
      }
    }
    if (memoKey !== null) this.takeoffMemo.set(memoKey, found);
    return found;
  }

  /** What drains through a node, from the piping above it. */
  branch(node: string): BranchInfo {
    const hit = this.branchMemo.get(node);
    if (hit) return hit;
    // Post-order without recursion: a long trunk is thousands of nodes deep.
    const stack: { node: string; visited: boolean }[] = [{ node, visited: false }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1] as { node: string; visited: boolean };
      if (this.branchMemo.has(top.node)) {
        stack.pop();
        continue;
      }
      const kids = this.children.get(top.node) ?? [];
      if (!top.visited) {
        top.visited = true;
        for (const k of kids) if (!this.branchMemo.has(k)) stack.push({ node: k, visited: false });
        continue;
      }
      stack.pop();
      const fx = this.fixtureByDrainNode.get(top.node);
      if (fx) {
        this.branchMemo.set(top.node, { fixtures: [fx.part.id], dfu: fx.dfu, single: fx.part.id, singleHasTakeoff: false });
        continue;
      }
      const fixtures: string[] = [];
      let dfu = 0;
      for (const k of kids) {
        const b = this.branchMemo.get(k) as BranchInfo;
        dfu += b.dfu;
        for (const id of b.fixtures) if (fixtures.length < FIXTURE_CAP) fixtures.push(id);
      }
      const only = kids.length === 1 ? (this.branchMemo.get(kids[0] as string) as BranchInfo) : null;
      const single = only?.single ?? null;
      let takeoff = only?.singleHasTakeoff ?? false;
      if (single && !takeoff) {
        const info = this.segs.get(top.node);
        if (info) takeoff = (this.tapsOnDrain.get(top.node)?.length ?? 0) > 0 || info.hosted.some((h) => !this.parent.has(h.id) && this.ventTakeoffAt(h.id, new Set()) !== null);
        else if (this.els[top.node]?.kind === "run_fitting") takeoff = this.ventTakeoffAt(top.node, new Set()) !== null;
      }
      this.branchMemo.set(top.node, { fixtures, dfu, single, singleHasTakeoff: single !== null && takeoff });
    }
    return this.branchMemo.get(node) as BranchInfo;
  }

  /** The joining pipe is one fixture's own drain and that fixture has a dry vent. */
  isDryVentedFixtureDrain(node: string): boolean {
    const b = this.branch(node);
    if (!b.single) return false;
    return b.singleHasTakeoff || (this.fixtureById.get(b.single)?.ownVent ?? false);
  }

  /** A vent source on a level drain at `s`: a vent pipe, or a dry-vented fixture's drain, joined there. */
  private ventSourcesOn(info: SegInfo, except: string | null): number[] {
    const out: number[] = [];
    for (const h of info.hosted) {
      if (h.id === except) continue;
      if (this.parent.get(h.id) === info.seg.id) {
        if (this.isDryVentedFixtureDrain(h.id)) out.push(h.s);
      } else if (!this.parent.has(h.id) && this.ventTakeoffAt(h.id, new Set()) !== null) {
        out.push(h.s);
      }
    }
    for (const t of this.tapsOnDrain.get(info.seg.id) ?? []) out.push(t.s);
    return out;
  }

  /** Vent air reaches the upstream end of this level drain from the level piping above it. */
  private ventFromUpstreamEnd(segId: string): boolean {
    const memo = this.upstreamVentMemo.get(segId);
    if (memo !== undefined) return memo;
    // Walk up the chain of level pipes without recursion; every pipe on the chain shares the answer of the first vent found above it.
    const chain: string[] = [];
    let answer = false;
    let at: string | null = segId;
    const guard = new Set<string>();
    while (at !== null && !guard.has(at)) {
      guard.add(at);
      const known = this.upstreamVentMemo.get(at);
      if (known !== undefined) {
        answer = known;
        break;
      }
      chain.push(at);
      const info = this.segs.get(at) as SegInfo;
      const exit = this.exitS.get(at) ?? 0;
      let next: string | null = null;
      for (const kid of this.children.get(at) ?? []) {
        const s = this.joinS(info, kid);
        // Only what joins at the far end is "above" the whole pipe; hosted joins are read by ventSourcesOn.
        if (s === null || info.hosted.some((h) => h.id === kid) || Math.abs(s - exit) < 1e-6) continue;
        const fx = this.fixtureByDrainNode.get(kid);
        if (fx) {
          if (fx.ownVent) answer = true;
          continue;
        }
        // The pipes above: through the fitting at the end, or a pipe joined end to end (a run cut at a floor).
        const above: string[] = [];
        if (this.els[kid]?.kind === "run_fitting") {
          if (this.ventTakeoffAt(kid, new Set()) !== null) {
            answer = true;
            continue;
          }
          above.push(...(this.children.get(kid) ?? []));
        } else {
          above.push(kid);
        }
        for (const g of above) {
          const gi = this.segs.get(g);
          if (gi && !gi.vertical) {
            if (this.ventSourcesOn(gi, null).length > 0) answer = true;
            else next = g;
          } else if (this.isDryVentedFixtureDrain(g)) {
            answer = true;
          }
        }
      }
      // An unlinked end with a vent pipe drawn to it.
      for (const t of this.tapsOnDrain.get(at) ?? []) if (Math.abs(t.s - exit) > 1e-6) answer = true;
      if (answer) break;
      at = next;
    }
    for (const id of chain) this.upstreamVentMemo.set(id, answer);
    return answer;
  }

  /** Vent air is at `s` on a level drain from above: a vent or a dry-vented fixture drain joined upstream of it. */
  ventedFromUpstream(info: SegInfo, s: number, except: string | null): boolean {
    const exit = this.exitS.get(info.seg.id) ?? 0;
    const upstream = (x: number) => (exit >= s ? x < s - 1e-6 : x > s + 1e-6);
    if (this.ventSourcesOn(info, except).some(upstream)) return true;
    return this.ventFromUpstreamEnd(info.seg.id);
  }

  /** The vertical drains (and the fittings between them) one stack is made of, and whether a vent goes on from its top. */
  private stackOf(segId: string): { readonly topVent: boolean; readonly takeoffZ: readonly number[] } {
    const hit = this.stackVentMemo.get(segId);
    if (hit) return hit;
    const members: SegInfo[] = [];
    const seen = new Set<string>([segId]);
    const queue = [segId];
    let topZ = -Infinity;
    const takeoffZ: number[] = [];
    let linkedTopVent = false;
    while (queue.length > 0) {
      const id = queue.shift() as string;
      const info = this.segs.get(id);
      if (info) {
        members.push(info);
        topZ = Math.max(topZ, info.a.z, info.b.z);
        for (const h of info.hosted) if (!this.parent.has(h.id) && this.ventTakeoffAt(h.id, new Set()) !== null) takeoffZ.push(this.pointOn(info, h.s).z);
        for (const t of this.tapsOnDrain.get(id) ?? []) takeoffZ.push(t.at.z);
        // A vent joined to the pipe's own end outside the drain tree: a vent pipe, a vent fitting
        // (a reducer to the vent size) or a valve on the open top. The stack goes on up as that vent (#1229).
        for (const end of ["start", "end"] as const) {
          const nb = refNode(this.els, info.seg.links[end]);
          if (!nb || this.parent.has(nb)) continue;
          const joined = nb.includes("#")
            ? isAirAdmittanceValvePart(this.els, this.els[idOfNode(nb)])
            : this.segs.get(nb)?.kind === "vent" || (this.els[nb]?.kind === "run_fitting" && this.ventTakeoffAt(nb, new Set()) !== null);
          if (joined) takeoffZ.push(end === "start" ? info.a.z : info.b.z);
        }
      } else if (this.ventTakeoffAt(id, new Set()) !== null) {
        const fit = this.els[id];
        if (fit?.kind === "run_fitting") {
          takeoffZ.push(this.fittingAt(fit).z);
          linkedTopVent = true;
        }
      }
      for (const nb of this.neighbours(id).flatMap((n) => (n.includes("#") ? throughInlineDrainPart(this.els, n) : [n]))) {
        if (seen.has(nb) || nb.includes("#")) continue;
        const ni = this.segs.get(nb);
        const el = this.els[nb];
        if ((ni?.kind === "drain" && ni.vertical) || (el?.kind === "run_fitting" && this.parent.has(nb) && !el.host)) {
          seen.add(nb);
          queue.push(nb);
        }
      }
    }
    const result = { topVent: linkedTopVent || takeoffZ.some((z) => z >= topZ - TOL_MM), takeoffZ };
    for (const m of members) this.stackVentMemo.set(m.seg.id, result);
    return result;
  }

  /** A vent leaves the stack at or above `z`: the stack is the vent for what joins it there. */
  stackVentedAbove(segId: string, z: number): boolean {
    const stack = this.stackOf(segId);
    return stack.topVent || stack.takeoffZ.some((t) => t >= z - TOL_MM);
  }
}

/**
 * A fixture vented at its own vent connector: the level piece from that connector to where the
 * vent turns up stands for the trap arm (the fixture's drain to the vent fitting in the wall), so
 * its length is the trap to vent distance. The dry vent proper starts where the pipe rises.
 */
function walkOwnVent(net: Dwv, f: Fixture): void {
  const def = partDefOf(net.els, f.part);
  for (const c of def?.connectors ?? []) {
    if (c.domain !== "pipe" || serviceOf(c.systemKind) !== "vent") continue;
    const connector = `${f.part.id}#${c.id}`;
    for (const first of net.neighbours(connector)) {
      if (first.includes("#")) continue;
      let prev = connector;
      let at: string | null = first;
      let lead = 0;
      const passed: string[] = [];
      for (let guard = 0; at !== null && guard < 1000; guard++) {
        const info = net.segs.get(at);
        if (info) {
          // The lead ends where the pipe turns up, or where anything else joins it.
          if (info.kind !== "vent" || info.vertical || info.hosted.length > 0) break;
          lead += info.len;
        } else {
          const fit = net.els[at];
          if (fit?.kind !== "run_fitting" || fit.host || net.parent.has(at)) break;
        }
        const onward: string[] = net.neighbours(at).filter((n) => n !== prev && !n.includes("#"));
        if (onward.length !== 1) break;
        passed.push(at);
        prev = at;
        at = onward[0] as string;
      }
      if (at !== null) f.ownRise.push(at);
      f.ownLead.push(...passed);
      f.armMm = Math.max(f.armMm, lead);
      for (const id of passed) if (net.segs.has(id)) f.armIds.push(id);
    }
  }
}

/** Walk one fixture's drain downstream to its first vent, measuring as it goes. */
function walkFixture(net: Dwv, f: Fixture): void {
  const els = net.els;
  const tailMax = net.rules.venting.fixtureOutletToTrapMaxIn * MM_PER_IN;
  let pos = f.drainAt;
  let trapZ = f.drainAt.z;
  let arm = 0;
  let vertical = 0;
  let inTail = true;
  let tail = 0;
  const move = (to: P3, isVerticalPipe: boolean) => {
    const d = dist(pos, to);
    if (d < 1e-6) return;
    const drop = pos.z - to.z;
    if (inTail && isVerticalPipe && drop > 0 && tail + drop <= tailMax + 1e-6) {
      // The tailpiece: from the fixture outlet straight down to the trap.
      tail += drop;
      trapZ = to.z;
      pos = to;
      return;
    }
    if (d > TOL_MM || !isVerticalPipe) inTail = false;
    arm += d;
    if (isVerticalPipe && drop > 0) vertical += drop;
    pos = to;
  };
  const done = (vent: VentPoint | null) => {
    f.vent = vent;
    f.armMm = arm;
    f.fallMm = Math.max(0, trapZ - pos.z);
    f.verticalDropMm = vertical;
  };

  let prev = f.drainNode;
  let node = net.parent.get(prev) ?? null;
  // The pipe the walk is on, and the fitting it came onto that pipe through.
  let entryId: string | null = null;
  let steps = 0;
  while (node !== null && steps++ < 100_000) {
    const info = net.segs.get(node);
    if (info) {
      const exit = net.exitS.get(node) ?? 0;
      const sIn = (() => {
        if (refNode(els, info.seg.links.start) === prev) return 0;
        if (refNode(els, info.seg.links.end) === prev) return info.len;
        const h = info.hosted.find((x) => x.id === prev);
        return h ? Math.max(0, Math.min(info.len, h.s)) : exit;
      })();
      const cameThroughHosted = info.hosted.some((x) => x.id === prev);
      if (cameThroughHosted) entryId = prev;
      move(net.pointOn(info, sIn), false);
      f.armIds.push(info.seg.id);
      if (cameThroughHosted) {
        // The fixture drain ends here: it has joined another drain.
        if (!f.firstJunction) f.firstJunction = { hostSegId: info.seg.id, vertical: info.vertical };
        const at = net.pointOn(info, sIn);
        if (info.vertical ? net.stackVentedAbove(info.seg.id, at.z) : net.ventedFromUpstream(info, sIn, prev)) {
          return done({ kind: info.vertical ? "stack" : "wet", at, elementId: prev, ventStart: null, downstream: false, hostSegId: info.seg.id, hostS: sIn, entryId: prev });
        }
      }
      // What joins this pipe between here and where flow leaves it, in flow order.
      const forward = exit >= sIn;
      const between = (s: number) => (forward ? s > sIn + 1e-6 && s < exit - 1e-6 : s < sIn - 1e-6 && s > exit + 1e-6);
      const events: { s: number; hostedId?: string; tap?: Tap }[] = [];
      for (const h of info.hosted) if (h.id !== prev && between(h.s)) events.push({ s: h.s, hostedId: h.id });
      for (const t of net.tapsOnDrain.get(info.seg.id) ?? []) if (between(t.s) || Math.abs(t.s - sIn) <= 1e-6) events.push({ s: t.s, tap: t });
      events.sort((x, y) => (forward ? x.s - y.s : y.s - x.s));
      for (const e of events) {
        const at = net.pointOn(info, e.s);
        if (e.tap) {
          move(at, info.vertical);
          return done({ kind: "dry", at, elementId: e.tap.ventSegId, ventStart: e.tap.ventSegId, downstream: false, hostSegId: info.seg.id, hostS: e.s, entryId });
        }
        const hid = e.hostedId as string;
        if (net.parent.get(hid) === info.seg.id) {
          // Another drain joins this one.
          move(at, info.vertical);
          if (!f.firstJunction) f.firstJunction = { hostSegId: info.seg.id, vertical: info.vertical };
          if (!info.vertical && net.isDryVentedFixtureDrain(hid)) {
            return done({ kind: "wet", at, elementId: hid, ventStart: null, downstream: true, hostSegId: info.seg.id, hostS: e.s, entryId });
          }
          continue;
        }
        if (net.parent.has(hid)) continue;
        const start = net.ventTakeoffAt(hid, new Set());
        if (start !== null) {
          move(at, info.vertical);
          return done({ kind: "dry", at, elementId: hid, ventStart: start, downstream: false, hostSegId: info.seg.id, hostS: e.s, entryId });
        }
      }
      move(net.pointOn(info, exit), info.vertical);
      // A vent pipe drawn to the pipe's far end.
      const endTap = (net.tapsOnDrain.get(info.seg.id) ?? []).find((t) => Math.abs(t.s - exit) <= 1e-6 && Math.abs(t.s - sIn) > 1e-6);
      if (endTap) return done({ kind: "dry", at: endTap.at, elementId: endTap.ventSegId, ventStart: endTap.ventSegId, downstream: false, hostSegId: info.seg.id, hostS: exit, entryId });
    } else if (!node.includes("#")) {
      const fit = els[node];
      if (fit?.kind === "run_fitting") {
        const at = net.fittingAt(fit);
        const start = net.ventTakeoffAt(node, new Set([prev]));
        if (!fit.host) {
          move(at, false);
          if (start !== null) return done({ kind: "dry", at, elementId: node, ventStart: start, downstream: false, hostSegId: null, hostS: 0, entryId });
          // Another drain meeting this one at the same fitting.
          const others = (net.children.get(node) ?? []).filter((k) => k !== prev);
          if (others.length > 0) {
            if (!f.firstJunction) f.firstJunction = { hostSegId: net.parent.get(node) ?? node, vertical: false };
            if (others.some((k) => net.isDryVentedFixtureDrain(k))) return done({ kind: "wet", at, elementId: node, ventStart: null, downstream: true, hostSegId: null, hostS: 0, entryId });
          }
        } else if (start !== null && net.parent.get(node) !== fit.host.segmentId) {
          move(at, false);
          return done({ kind: "dry", at, elementId: node, ventStart: start, downstream: false, hostSegId: null, hostS: 0, entryId });
        }
      }
    }
    prev = node;
    node = net.parent.get(node) ?? null;
  }
  done(null);
}

// ------------------------------------------------------------------ vent piping

interface VentComponent {
  readonly id: number;
  readonly segs: SegInfo[];
  readonly fittings: string[];
  readonly aavs: PartInstance[];
  /** Fixtures vented at their own vent connector by this piping. */
  readonly fixtureVents: string[];
  /** Where this piping joins a drain: the drain pipe, the height, and the vent node there. */
  readonly anchors: { readonly drainSegId: string | null; readonly at: P3; readonly ventNode: string }[];
  /** A potential outlet: a vent terminal part or the free top of a vertical vent pipe. */
  readonly terminals: { readonly node: string; readonly at: P3; readonly unverifiedPart?: boolean }[];
  readonly systemId: string;
}

function ventComponents(net: Dwv): { readonly list: VentComponent[]; readonly of: Map<string, VentComponent> } {
  const list: VentComponent[] = [];
  const of = new Map<string, VentComponent>();
  for (const start of [...net.segs.keys()].sort()) {
    const first = net.segs.get(start) as SegInfo;
    if (first.kind !== "vent" || of.has(start)) continue;
    const comp: VentComponent = { id: list.length + 1, segs: [], fittings: [], aavs: [], fixtureVents: [], anchors: [], terminals: [], systemId: first.seg.systemId };
    list.push(comp);
    const queue = [start];
    of.set(start, comp);
    while (queue.length > 0) {
      const id = queue.pop() as string;
      const info = net.segs.get(id);
      if (info) {
        comp.segs.push(info);
        for (const end of ["start", "end"] as const) {
          const at = end === "start" ? info.a : info.b;
          const tap = net.tapOfVentEnd.get(`${id}:${end}`);
          if (tap) comp.anchors.push({ drainSegId: tap.drainSegId, at: tap.at, ventNode: id });
          else if (!info.seg.links[end] && info.vertical && at.z >= Math.max(info.a.z, info.b.z) - 1e-6) comp.terminals.push({ node: id, at });
        }
      } else {
        comp.fittings.push(id);
      }
      for (const nb of net.neighbours(id)) {
        if (nb.includes("#")) {
          const part = net.els[idOfNode(nb)];
          if (part?.kind !== "part") continue;
          const at = net.connectorAt(part, nb.slice(nb.indexOf("#") + 1)) ?? { x: part.position.x, y: part.position.y, z: net.worldZ(part.levelId, part.offsetMm) };
          const isValve: boolean = isAirAdmittanceValvePart(net.els, part);
          if (isValve) {
            if (!comp.aavs.includes(part)) comp.aavs.push(part);
          } else if (net.fixtureById.has(part.id) || isPlumbingFixturePart(net.els, part)) {
            if (!comp.fixtureVents.includes(part.id)) comp.fixtureVents.push(part.id);
            comp.anchors.push({ drainSegId: null, at, ventNode: id });
          } else if (!partDefOf(net.els, part)?.connectors.some((c) => c.domain === "pipe" && (c.systemKind === "sanitary" || c.systemKind === "grease_waste" || c.systemKind === "storm"))) {
            comp.terminals.push({ node: nb, at, unverifiedPart: !isDeclaredVentThroughRoof(net.els, part) });
          }
          continue;
        }
        if (of.has(nb)) continue;
        const ni = net.segs.get(nb);
        const el = net.els[nb];
        if (ni?.kind === "drain" || (el?.kind === "run_fitting" && net.parent.has(nb))) {
          // The vent ends on a drain here.
          const drainSegId = ni ? nb : el?.kind === "run_fitting" && el.host ? el.host.segmentId : (net.parent.get(nb) ?? null);
          const src = net.els[id];
          const at = src?.kind === "run_fitting" ? net.fittingAt(src) : el?.kind === "run_fitting" ? net.fittingAt(el) : (info as SegInfo).a;
          comp.anchors.push({ drainSegId: drainSegId && net.segs.has(drainSegId) ? drainSegId : null, at, ventNode: id });
          continue;
        }
        if (ni?.kind === "vent" || (el?.kind === "run_fitting" && el.domain === "pipe")) {
          of.set(nb, comp);
          queue.push(nb);
        }
      }
      // A vent fitting hosted on a drain is itself the joint.
      const self = net.els[id];
      if (self?.kind === "run_fitting" && self.host && net.segs.get(self.host.segmentId)?.kind === "drain") {
        comp.anchors.push({ drainSegId: self.host.segmentId, at: net.fittingAt(self), ventNode: id });
      }
    }
  }
  return { list, of };
}

/** Where each vent node meets the pipes around it: the points water on a vent pipe can run to. */
function ventJoints(net: Dwv, info: SegInfo): { readonly s: number; readonly z: number; readonly other: string | null; readonly anchor: boolean }[] {
  const out: { s: number; z: number; other: string | null; anchor: boolean }[] = [];
  for (const end of ["start", "end"] as const) {
    const at = end === "start" ? info.a : info.b;
    const other = refNode(net.els, info.seg.links[end]);
    const tap = net.tapOfVentEnd.has(`${info.seg.id}:${end}`);
    let anchor = tap;
    if (other) {
      if (other.includes("#")) {
        const part = net.els[idOfNode(other)];
        anchor = part?.kind === "part" && (net.fixtureById.has(part.id) || isPlumbingFixturePart(net.els, part));
      } else {
        const oi = net.segs.get(other);
        const el = net.els[other];
        anchor = oi?.kind === "drain" || (el?.kind === "run_fitting" && (net.parent.has(other) || (el.host !== undefined && net.segs.get(el.host.segmentId)?.kind === "drain")));
      }
    }
    out.push({ s: end === "start" ? 0 : info.len, z: at.z, other: other && !other.includes("#") && !anchor ? other : null, anchor });
  }
  for (const h of info.hosted) out.push({ s: h.s, z: net.pointOn(info, h.s).z, other: h.id, anchor: false });
  return out;
}

function checkVentDrainBack(net: Dwv, comps: readonly VentComponent[], out: VentLayoutFinding[]): void {
  for (const comp of comps) {
    // Water can leave a point that is on a drain, or that is no lower than a neighbouring point it can leave from.
    const joints = new Map<string, ReturnType<typeof ventJoints>>();
    const fittingPipes = new Map<string, { segId: string; index: number }[]>();
    for (const info of comp.segs) {
      const list = ventJoints(net, info);
      joints.set(info.seg.id, list);
      list.forEach((j, index) => {
        if (!j.other) return;
        const at = fittingPipes.get(j.other);
        if (at) at.push({ segId: info.seg.id, index });
        else fittingPipes.set(j.other, [{ segId: info.seg.id, index }]);
      });
    }
    const drains = new Set<string>();
    const queue: { segId: string; index: number }[] = [];
    const mark = (segId: string, index: number) => {
      const key = `${segId}:${index}`;
      if (drains.has(key)) return;
      drains.add(key);
      queue.push({ segId, index });
    };
    for (const [segId, list] of joints) list.forEach((j, index) => j.anchor && mark(segId, index));
    // A vent fitting hosted on a drain, or joined to one: every vent pipe on it drains there.
    const anchorFittings = new Set(comp.anchors.map((a) => a.ventNode).filter((n) => !net.segs.has(n)));
    const fittingZ = (id: string): number => {
      const el = net.els[id];
      return el?.kind === "run_fitting" ? net.fittingAt(el).z : 0;
    };
    const fittingDone = new Set<string>();
    const spreadFromFitting = (id: string, z: number) => {
      if (fittingDone.has(id)) return;
      fittingDone.add(id);
      for (const j of fittingPipes.get(id) ?? []) mark(j.segId, j.index);
      // Fitting to fitting (an elbow straight onto a reducer).
      for (const nb of net.neighbours(id)) {
        const el = net.els[nb];
        if (el?.kind === "run_fitting" && !net.parent.has(nb) && fittingZ(nb) >= z - TOL_MM) spreadFromFitting(nb, fittingZ(nb));
      }
    };
    for (const id of anchorFittings) spreadFromFitting(id, fittingZ(id));
    while (queue.length > 0) {
      const { segId, index } = queue.shift() as { segId: string; index: number };
      const list = joints.get(segId) as ReturnType<typeof ventJoints>;
      const from = list[index] as (typeof list)[number];
      list.forEach((j, k) => {
        if (k !== index && j.z >= from.z - TOL_MM) mark(segId, k);
      });
      if (!from.other) continue;
      const pipe = joints.get(from.other);
      // A pipe joined end to end (a run cut at a floor): the same point on the other pipe.
      if (pipe) pipe.forEach((j, k) => j.other === segId && mark(from.other as string, k));
      else spreadFromFitting(from.other, from.z);
    }
    // What is left below every point water can leave from.
    const stuck: SegInfo[] = [];
    for (const info of comp.segs) {
      const list = joints.get(info.seg.id) as ReturnType<typeof ventJoints>;
      let lowestOut = Infinity;
      list.forEach((j, index) => {
        if (drains.has(`${info.seg.id}:${index}`)) lowestOut = Math.min(lowestOut, j.z);
      });
      const low = Math.min(info.a.z, info.b.z);
      if (lowestOut === Infinity || low < lowestOut - TOL_MM - 1e-6) stuck.push(info);
    }
    if (stuck.length === 0) continue;
    const noDrain = comp.anchors.length === 0;
    const lowest = stuck.reduce((m, s) => (Math.min(s.a.z, s.b.z) < Math.min(m.a.z, m.b.z) ? s : m), stuck[0] as SegInfo);
    const at = lowest.a.z <= lowest.b.z ? lowest.a : lowest.b;
    const ids = stuck.map((s) => s.seg.id).sort();
    out.push({
      rule: "vent-drain-back",
      code: noDrain ? "vent_no_drain" : "vent_cannot_drain",
      severity: noDrain ? "error" : "warning",
      elementIds: ids.slice(0, LIST_CAP),
      anchorId: lowest.seg.id,
      systemId: comp.systemId,
      at,
      message: noDrain
        ? `Vent piping (${ids.length} pipe${ids.length === 1 ? "" : "s"}, ${inchText(lowest.nominalIn)}) is joined to no drain, so it vents nothing and cannot drain (IPC 905.2)`
        : `${ids.length} vent pipe${ids.length === 1 ? "" : "s"} (${inchText(lowest.nominalIn)}) cannot drain back to a drain: the low point is closed or below every joint (IPC 905.2)`,
      cite: `${net.rules.codeBasis} / IPC 905.2`,
      fixHint: noDrain ? "join the vent to the drain or fixture it serves, or delete it" : "join the low end of the vent to a drain, or regrade it so it falls back to the drain it serves",
    });
  }
}

/** Shortest developed length through one vent component from `from` to every node. */
function ventDistances(net: Dwv, comp: VentComponent, from: string): Map<string, number> {
  const d = new Map<string, number>([[from, 0]]);
  const queue = [from];
  const member = new Set<string>([...comp.segs.map((s) => s.seg.id), ...comp.fittings]);
  // The piping is a tree in practice; a relaxed breadth-first walk is enough and stays linear.
  for (let i = 0; i < queue.length && i < 200_000; i++) {
    const n = queue[i] as string;
    const base = d.get(n) as number;
    for (const nb of net.neighbours(n)) {
      if (!member.has(nb)) continue;
      const add = net.segs.get(nb)?.len ?? 0;
      const next = base + add;
      if (next < (d.get(nb) ?? Infinity) - 1e-6) {
        d.set(nb, next);
        queue.push(nb);
      }
    }
  }
  return d;
}

const LISTED_VENT_IN: readonly number[] = ipcTables.TABLE_906_1_VENT_IN;

/** Return the valves actually flagged for an unverified outlet. Another outdoor
 * path can satisfy a drain without verifying each individual roof terminal. */
function checkAirAdmittanceValves(net: Dwv, comps: readonly VentComponent[], of: ReadonlyMap<string, VentComponent>, out: VentLayoutFinding[], roofAt: (point: P3) => number | null): ReadonlySet<PartInstance> {
  const flagged = new Set<PartInstance>();
  const vr = net.rules.venting;
  if (!comps.some((comp) => comp.aavs.length > 0)) return flagged;
  const drySide = new Map<number, Fixture[]>();
  for (const f of net.fixtures) {
    if (f.vent?.kind !== "dry" || !f.vent.ventStart) continue;
    const comp = of.get(idOfNode(f.vent.ventStart));
    if (!comp) continue;
    const list = drySide.get(comp.id);
    if (list) list.push(f);
    else drySide.set(comp.id, [f]);
  }
  const openAirDrains = new Set<number>();
  const unverifiedDrains = new Set<number>();
  const valveDrains = new Map<number, PartInstance[]>();
  const drainComponentsOf = (comp: VentComponent, served: readonly Fixture[]): Set<number> => {
    const set = new Set<number>();
    for (const f of served) {
      const c = net.drainComponentOf.get(f.drainNode);
      if (c !== undefined) set.add(c);
    }
    for (const a of comp.anchors) {
      const c = a.drainSegId ? net.drainComponentOf.get(a.drainSegId) : undefined;
      if (c !== undefined) set.add(c);
    }
    return set;
  };
  for (const comp of comps) {
    const served: Fixture[] = [...comp.fixtureVents.map((id) => net.fixtureById.get(id)).filter((f): f is Fixture => f !== undefined), ...(drySide.get(comp.id) ?? [])];
    const drains = drainComponentsOf(comp, served);
    // A terminal above a known roof is evidence of an outdoor path. A gap in
    // the roof model (including a possible sidewall termination) needs review.
    // This is a location check only, not a roof clearance calculation.
    if (vr.aavRequireOpenAirVent && comp.anchors.length > 0) {
      for (const { at, unverifiedPart } of comp.terminals) {
        const top = roofAt(at);
        if (top !== null && at.z <= top) continue;
        const target = top === null || unverifiedPart ? unverifiedDrains : openAirDrains;
        for (const c of drains) target.add(c);
        if (target === openAirDrains) break;
      }
    }
    if (comp.aavs.length === 0) continue;
    for (const c of drains) {
      const list = valveDrains.get(c);
      if (list) list.push(...comp.aavs);
      else valveDrains.set(c, [...comp.aavs]);
    }
    for (const valve of comp.aavs) {
      const def = partDefOf(net.els, valve);
      const port = def?.connectors.find((c) => c.domain === "pipe" && serviceOf(c.systemKind) === "vent")?.id;
      const valveAt = (port ? net.connectorAt(valve, port) : null) ?? { x: valve.position.x, y: valve.position.y, z: net.worldZ(valve.levelId, valve.offsetMm) };
      const name = valve.mark.trim() || valve.id;
      const base = { rule: "air-admittance-valve-check" as const, anchorId: valve.id, systemId: comp.systemId, at: valveAt };
      // A valve on the top of a stack is a stack-type valve: it is measured from the flood level rims, not the branch.
      const stackAnchor = comp.anchors.find((a) => a.drainSegId !== null && (net.segs.get(a.drainSegId) as SegInfo).vertical && Math.abs((net.segs.get(a.drainSegId) as SegInfo).a.z - (net.segs.get(a.drainSegId) as SegInfo).b.z) >= STACK_MIN_RISE_MM);
      if (stackAnchor?.drainSegId) {
        let foot = stackAnchor.drainSegId;
        for (let up = net.parent.get(foot) ?? null, guard = 0; up !== null && guard < 10_000; up = net.parent.get(up) ?? null, guard++) {
          const ui = net.segs.get(up);
          if (ui && !ui.vertical) break;
          if (ui) foot = up;
        }
        const onStack = net.branch(foot).fixtures.map((id) => net.fixtureById.get(id)).filter((f): f is Fixture => f !== undefined);
        const highest = onStack.reduce<Fixture | null>((m, f) => (!m || f.rimZ > m.rimZ ? f : m), null);
        const need = vr.aavStackMinAboveFloodRimIn * MM_PER_IN;
        if (highest && valveAt.z - highest.rimZ < need - 1) {
          out.push({
            ...base,
            code: "aav_too_low",
            severity: "error",
            elementIds: [valve.id, highest.part.id],
            message: `Stack air admittance valve ${name} is ${net.len(Math.max(0, valveAt.z - highest.rimZ))} above the flood level rim of ${highest.name}; a stack-type valve sits at least ${net.atLeast(need)} above the highest fixture it vents (IPC 918.4)`,
            cite: `${net.rules.codeBasis} / IPC 918.4`,
            fixHint: `raise the valve to at least ${net.atLeast(need)} above the flood level rim of ${highest.name}`,
          });
        }
        continue;
      }
      if (served.length === 0) continue;
      if (vr.aavRequireSameFloor) {
        const off = served.filter((f) => f.part.levelId !== valve.levelId);
        if (off.length > 0) {
          out.push({
            ...base,
            code: "aav_other_floor",
            severity: "error",
            elementIds: [valve.id, ...off.slice(0, LIST_CAP).map((f) => f.part.id)],
            message: `Air admittance valve ${name} vents ${listed(off.map((f) => f.name))} on another floor; an individual or branch valve vents only fixtures on its own floor (IPC 918.3.1)`,
            cite: `${net.rules.codeBasis} / IPC 918.3.1`,
            fixHint: "give each floor's fixtures their own valve or vent, on that floor",
          });
        }
        const onStack = served.filter((f) => f.firstJunction?.vertical === true);
        if (onStack.length > 0) {
          out.push({
            ...base,
            code: "aav_not_on_branch",
            severity: "error",
            elementIds: [valve.id, ...onStack.slice(0, LIST_CAP).map((f) => f.part.id)],
            message: `Air admittance valve ${name} vents ${listed(onStack.map((f) => f.name))}, which drain straight into a stack; an individual or branch valve vents fixtures that connect to a horizontal branch drain (IPC 918.3.1)`,
            cite: `${net.rules.codeBasis} / IPC 918.3.1`,
            fixHint: "connect the fixture to a horizontal branch drain, or vent it with a vent pipe to the open air",
          });
        }
      }
      // 918.4: at least 4 in. above the fixture drain or branch it vents.
      const drainZ = Math.max(...served.map((f) => (f.vent?.kind === "dry" ? f.vent.at.z : f.drainAt.z)));
      const need = vr.aavMinAboveDrainIn * MM_PER_IN;
      if (valveAt.z - drainZ < need - 1) {
        out.push({
          ...base,
          code: "aav_too_low",
          severity: "error",
          elementIds: [valve.id, ...served.slice(0, LIST_CAP).map((f) => f.part.id)],
          message: `Air admittance valve ${name} is ${net.len(Math.abs(valveAt.z - drainZ))} ${valveAt.z >= drainZ ? "above" : "below"} the drain it vents; it sits at least ${net.atLeast(need)} above the fixture drain or horizontal branch (IPC 918.4)`,
          cite: `${net.rules.codeBasis} / IPC 918.4`,
          fixHint: `raise the valve to at least ${net.atLeast(need)} above the drain it vents`,
        });
      }
      // 918.4 with 906.2: within the developed length its size allows (half the drain, 1-1/4 in. least; one size up over 40 ft).
      const start = net.neighbours(`${valve.id}#${port ?? ""}`).find((n) => of.get(n) === comp);
      if (start) {
        const d = ventDistances(net, comp, start);
        let longest = net.segs.get(start)?.len ?? 0;
        for (const a of comp.anchors) longest = Math.max(longest, (net.segs.get(start)?.len ?? 0) + (d.get(a.ventNode) ?? 0));
        const drainIn = Math.max(...served.map((f) => f.trapIn));
        const half = Math.max(ipcTables.VENT_MIN_IN, drainIn / 2);
        const baseIn = LISTED_VENT_IN.find((s) => s >= half - 1e-9) ?? half;
        const overLength = longest / MM_PER_FT > vr.ventUpsizeOverFt + 1e-6;
        const requiredIn = overLength ? (LISTED_VENT_IN.find((s) => s > baseIn + 1e-9) ?? baseIn) : baseIn;
        const smallest = comp.segs.reduce((m, s) => (s.nominalIn < m.nominalIn ? s : m), comp.segs[0] as SegInfo);
        if (smallest.nominalIn + 1e-6 < requiredIn) {
          out.push({
            ...base,
            code: "aav_vent_undersized",
            severity: "error",
            elementIds: [valve.id, smallest.seg.id],
            message: overLength
              ? `The ${inchText(smallest.nominalIn)} vent to air admittance valve ${name} runs ${net.len(longest)}; over ${vr.ventUpsizeOverFt} ft a vent is one size larger, ${inchText(requiredIn)} here (IPC 918.4 / 906.2)`
              : `The ${inchText(smallest.nominalIn)} vent to air admittance valve ${name} is smaller than half the ${inchText(drainIn)} drain it vents; ${inchText(requiredIn)} is the least (IPC 918.4 / 906.2)`,
            cite: `${net.rules.codeBasis} / IPC 918.4`,
            fixHint: `make the vent ${inchText(requiredIn)}${overLength ? ", or move the valve closer to the drain it vents" : ""}`,
          });
        }
      }
    }
  }
  if (!vr.aavRequireOpenAirVent) return flagged;
  for (const [drain, valves] of [...valveDrains].sort((a, b) => a[0] - b[0])) {
    if (openAirDrains.has(drain)) continue;
    const unverified = unverifiedDrains.has(drain);
    if (unverified) for (const valve of valves) flagged.add(valve);
    const distinct = [...new Map(valves.map((v) => [v.id, v])).values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    const first = distinct[0] as PartInstance;
    const comp = comps.find((c) => c.aavs.includes(first));
    out.push({
      rule: "air-admittance-valve-check",
      code: unverified ? "aav_open_air_unverified" : "aav_no_open_air_vent",
      severity: unverified ? "warning" : "error",
      elementIds: distinct.slice(0, LIST_CAP).map((v) => v.id),
      anchorId: first.id,
      systemId: comp?.systemId ?? null,
      at: { x: first.position.x, y: first.position.y, z: net.worldZ(first.levelId, first.offsetMm) },
      message: unverified
        ? "Outdoor vent unverified. Confirm that the outlet is open to the air and check its location relative to the roof (IPC 918.7)"
        : `The drainage system serving ${listed(distinct.map((v) => v.mark.trim() || v.id))} lacks an outdoor vent. At least one stack vent or vent stack must extend to the open air (IPC 918.7)`,
      cite: `${net.rules.codeBasis} / IPC 918.7`,
      fixHint: unverified
        ? "check the outlet in section and document its outdoor path or model the roof at that point"
        : "extend one stack vent or vent stack through the roof to the open air",
    });
  }
  return flagged;
}

function checkDryVentRise(net: Dwv, of: ReadonlyMap<string, VentComponent>, out: VentLayoutFinding[]): void {
  const need = net.rules.venting.dryVentMinRiseAboveFloodRimIn * MM_PER_IN;
  for (const f of net.fixtures) {
    if (f.island) continue;
    // Where this fixture's dry vent starts: off its drain, or where the pipe on its own vent connector turns up.
    const starts: string[] = [];
    if (f.vent?.kind === "dry" && f.vent.ventStart) starts.push(f.vent.ventStart);
    if (f.ownVent) starts.push(...f.ownRise);
    if (starts.length === 0) continue;
    const limitZ = f.rimZ + need;
    const comp = of.get(idOfNode(starts[0] as string));
    if (comp?.aavs.length) continue; // An air admittance valve's own height rule applies (918.4).
    // Everything reached from the fixture without first climbing to the required height.
    const seen = new Set<string>([...starts, ...f.ownLead]);
    const queue = [...starts];
    let level: SegInfo | null = null;
    let joint: { id: string; at: P3 } | null = null;
    while (queue.length > 0 && !joint) {
      const id = queue.shift() as string;
      const info = net.segs.get(id);
      if (info) {
        if (info.kind !== "vent") continue;
        const top = Math.max(info.a.z, info.b.z);
        const low = Math.min(info.a.z, info.b.z);
        if (!info.vertical && low < limitZ - 1 && info.len > LEVEL_JOG_MM && !level) level = info;
        // Another vent pipe joined to this one below the height.
        for (const h of info.hosted) {
          const at = net.pointOn(info, h.s);
          if (at.z < limitZ - 1 && !seen.has(h.id) && net.isVentPipe(h.id) && !joint) joint = { id: h.id, at };
        }
        if (low >= limitZ - 1) continue;
        for (const end of ["start", "end"] as const) {
          const at = end === "start" ? info.a : info.b;
          if (at.z >= limitZ - 1 && top >= limitZ - 1 && info.vertical) continue; // It has risen far enough at this end.
          const nb = refNode(net.els, info.seg.links[end]);
          if (!nb || nb.includes("#") || seen.has(nb)) continue;
          seen.add(nb);
          queue.push(nb);
        }
      } else {
        const fit = net.els[id];
        if (fit?.kind !== "run_fitting" || net.parent.has(id)) continue;
        const at = net.fittingAt(fit);
        if (fit.host && net.segs.get(fit.host.segmentId)?.kind === "vent" && !seen.has(fit.host.segmentId)) {
          // This fixture's vent joins another vent pipe here.
          if (at.z < limitZ - 1) joint = { id: fit.host.segmentId, at };
          continue;
        }
        if (at.z >= limitZ - 1) continue;
        for (const nb of net.neighbours(id)) {
          if (nb.includes("#") || seen.has(nb)) continue;
          seen.add(nb);
          queue.push(nb);
        }
      }
    }
    if (joint) {
      out.push({
        rule: "dry-vent-rise",
        code: "dry_vent_joins_below_rim",
        severity: "error",
        elementIds: [f.part.id, joint.id],
        anchorId: f.part.id,
        systemId: comp?.systemId ?? f.systemId,
        at: joint.at,
        message: `${f.name}'s vent joins other vent piping ${net.len(Math.abs(joint.at.z - f.rimZ))} ${joint.at.z >= f.rimZ ? "above" : "below"} its flood level rim; the joint is at least ${net.atLeast(need)} above the rim of the highest fixture served (IPC 905.5)`,
        cite: `${net.rules.codeBasis} / IPC 905.5`,
        fixHint: `raise the vent to at least ${net.atLeast(need)} above the flood level rim before it joins the vent stack or branch vent`,
      });
    } else if (level) {
      const low = Math.min(level.a.z, level.b.z);
      out.push({
        rule: "dry-vent-rise",
        code: "dry_vent_level_below_rim",
        severity: "error",
        elementIds: [f.part.id, level.seg.id],
        anchorId: f.part.id,
        systemId: comp?.systemId ?? f.systemId,
        at: level.a.z <= level.b.z ? level.a : level.b,
        message: `${f.name}'s dry vent runs level ${net.len(Math.abs(low - f.rimZ))} ${low >= f.rimZ ? "above" : "below"} its flood level rim; a dry vent rises to at least ${net.atLeast(need)} above the rim before it turns level (IPC 905.4)`,
        cite: `${net.rules.codeBasis} / IPC 905.4`,
        fixHint: `carry the vent up to at least ${net.atLeast(need)} above the flood level rim before the level run`,
      });
    }
  }
}

/**
 * A vent outlet the placed part declares as through the roof (`default_connection_type` VTR) must stand
 * above the roof modeled over it, whether or not the system has an air admittance valve. The roof is the
 * highest modeled roof top at the outlet's plan point, so a stepped or sloped roof is read where the
 * outlet is. At or below that top, the vent does not clear the roof. With no roof modeled there the
 * outlet is unverified, and a sidewall termination may be intended: that is a warning, once per vent
 * system however many outlets it has. A vent whose air admittance valves already ask for that review under
 * `aavRequireOpenAirVent` is not asked twice. This is a location check only: it applies no height above
 * the roof and no distance from openings, which depend on the adopted code and the project.
 */
function checkVentRoofTerminals(net: Dwv, comps: readonly VentComponent[], out: VentLayoutFinding[], roofAt: (point: P3) => number | null, flagged: ReadonlySet<PartInstance>): void {
  const unverified = new Map<string | null, { readonly part: PartInstance; readonly at: P3 }[]>();
  for (const comp of comps) {
    const seen = new Set<string>();
    // A system whose valves already ask for review of the same outlets is not asked twice.
    const askedByValves = comp.aavs.some((valve) => flagged.has(valve));
    for (const t of comp.terminals) {
      if (t.unverifiedPart !== false) continue;
      const part = net.els[idOfNode(t.node)];
      if (part?.kind !== "part" || seen.has(part.id)) continue;
      seen.add(part.id);
      const top = roofAt(t.at);
      if (top === null) {
        if (askedByValves) continue;
        const list = unverified.get(comp.systemId);
        if (list) list.push({ part, at: t.at });
        else unverified.set(comp.systemId, [{ part, at: t.at }]);
        continue;
      }
      if (t.at.z > top) continue;
      const below = top - t.at.z;
      out.push({
        rule: "vent-roof-terminal",
        code: "vent_terminal_below_roof",
        severity: "error",
        elementIds: [part.id],
        anchorId: part.id,
        systemId: comp.systemId,
        at: t.at,
        message: `The vent outlet ${part.mark.trim() || part.id} is ${below > 1 ? `${net.len(below)} below` : "level with"} the top of the roof modeled over it, so the vent does not clear the roof`,
        cite: `${net.rules.codeBasis} / modeled roof top (height above the roof is not checked)`,
        fixHint: "extend the vent up through the roof so its outlet is above the roof top, or correct the roof modeled over it",
      });
    }
  }
  for (const [systemId, list] of unverified) {
    list.sort((a, c) => (a.part.id < c.part.id ? -1 : 1));
    const first = list[0] as { readonly part: PartInstance; readonly at: P3 };
    const names = list.slice(0, LIST_CAP).map((u) => u.part.mark.trim() || u.part.id);
    out.push({
      rule: "vent-roof-terminal",
      code: "vent_terminal_roof_unverified",
      severity: "warning",
      elementIds: list.slice(0, LIST_CAP).map((u) => u.part.id),
      anchorId: first.part.id,
      systemId,
      at: first.at,
      message: `No roof is modeled over the vent outlet${names.length === 1 ? "" : "s"} ${names.join(", ")}${list.length > LIST_CAP ? " and others" : ""}, so whether ${names.length === 1 ? "it clears" : "they clear"} the roof is not checked`,
      cite: `${net.rules.codeBasis} / modeled roof top (height above the roof is not checked)`,
      fixHint: "model the roof over the outlet, or confirm the termination in section (a sidewall termination may be intended)",
    });
  }
}

function checkVentHeaders(net: Dwv, comps: readonly VentComponent[], out: VentLayoutFinding[]): void {
  for (const comp of comps) {
    if (comp.terminals.length !== 1 || comp.anchors.length < 2) continue;
    const terminal = comp.terminals[0] as VentComponent["terminals"][number];
    const root = terminal.node.includes("#") ? net.neighbours(terminal.node).find((n) => comp.segs.some((s) => s.seg.id === n) || comp.fittings.includes(n)) : terminal.node;
    if (!root) continue;
    const member = new Set<string>([...comp.segs.map((s) => s.seg.id), ...comp.fittings]);
    const parent = new Map<string, string | null>([[root, null]]);
    const order = [root];
    for (let i = 0; i < order.length; i++) {
      for (const nb of net.neighbours(order[i] as string).sort()) {
        if (!member.has(nb) || parent.has(nb)) continue;
        parent.set(nb, order[i] as string);
        order.push(nb);
      }
    }
    // The stacks: a drainage stack whose top this piping joins (a stack vent), or a vent riser a storey high that starts on a drain (a vent stack).
    interface Stack {
      readonly node: string;
      readonly fixtures: readonly string[];
      readonly dfu: number;
      readonly stackIn: number;
      readonly baseMm: number;
    }
    const stacks: Stack[] = [];
    const stackKeys = new Set<string>();
    for (const a of comp.anchors) {
      if (!a.drainSegId) continue;
      const di = net.segs.get(a.drainSegId) as SegInfo;
      const vi = net.segs.get(a.ventNode);
      const ventRiser = vi?.vertical && Math.abs(vi.a.z - vi.b.z) >= STACK_MIN_RISE_MM;
      if (!di.vertical && !ventRiser) continue;
      // The foot of the drainage stack: down the vertical drains from the joint.
      let foot = a.drainSegId;
      let footInfo = di;
      let height = 0;
      if (di.vertical) {
        for (let up = net.parent.get(foot) ?? null, guard = 0; up !== null && guard < 10_000; up = net.parent.get(up) ?? null, guard++) {
          const ui = net.segs.get(up);
          if (ui && !ui.vertical) break;
          if (ui) {
            foot = up;
            footInfo = ui;
          }
        }
        height = Math.max(0, a.at.z - Math.min(footInfo.a.z, footInfo.b.z));
        if (height < STACK_MIN_RISE_MM) continue;
      }
      if (stackKeys.has(foot)) continue;
      stackKeys.add(foot);
      const b = net.branch(foot);
      stacks.push({ node: a.ventNode, fixtures: b.fixtures, dfu: b.dfu, stackIn: footInfo.nominalIn, baseMm: height });
    }
    if (stacks.length < 2) continue;
    // How many stacks each vent pipe carries, counted up from the stacks toward the terminal.
    const carried = new Map<string, Set<number>>();
    stacks.forEach((s, index) => {
      for (let n: string | null = s.node; n !== null; n = parent.get(n) ?? null) {
        const set = carried.get(n);
        if (set) set.add(index);
        else carried.set(n, new Set([index]));
      }
    });
    const d = ventDistances(net, comp, root);
    const rootLen = net.segs.get(root)?.len ?? 0;
    const headers = comp.segs.filter((s) => (carried.get(s.seg.id)?.size ?? 0) >= 2);
    if (headers.length === 0) continue;
    const fixtures = new Set<string>();
    let dfu = 0;
    for (const s of stacks) {
      for (const id of s.fixtures) {
        if (fixtures.has(id)) continue;
        fixtures.add(id);
        dfu += net.fixtureById.get(id)?.dfu ?? 0;
      }
    }
    // Fixture units the stacks' own counts hold beyond the listed fixtures (a capped list on a very large stack).
    dfu = Math.max(dfu, stacks.reduce((sum, s) => sum + s.dfu, 0) > dfu && fixtures.size >= FIXTURE_CAP ? stacks.reduce((sum, s) => sum + s.dfu, 0) : dfu);
    const developedFt = Math.max(...stacks.map((s) => rootLen + (d.get(s.node) ?? 0) + s.baseMm)) / MM_PER_FT;
    const stackIn = Math.max(...stacks.map((s) => s.stackIn));
    const table = ventByTable(stackIn, dfu, developedFt);
    if ("reason" in table) {
      const first = headers[0] as SegInfo;
      out.push({
        rule: "vent-header-sizing",
        code: "vent_header_limit_unknown",
        severity: "warning",
        elementIds: headers.slice(0, LIST_CAP).map((s) => s.seg.id),
        anchorId: first.seg.id,
        systemId: comp.systemId,
        at: first.a,
        message: `Review header sizing: ${table.reason} (VPC 2021 Table 906.1)`,
        cite: `${net.rules.codeBasis} / reference: VPC 2021 Table 906.1`,
        fixHint: "verify stack size, connected fixture units and developed length against the adopted vent sizing provisions",
      });
      continue;
    }
    const requiredIn = Math.max(table.inches, ipcTables.VENT_MIN_IN, LISTED_VENT_IN.find((s) => s >= stackIn / 2 - 1e-9) ?? stackIn / 2);
    const small = headers.filter((h) => h.nominalIn + 1e-6 < requiredIn).sort((a, b) => (a.seg.id < b.seg.id ? -1 : 1));
    if (small.length === 0) continue;
    const first = small[0] as SegInfo;
    out.push({
      rule: "vent-header-sizing",
      code: "vent_header_undersized",
      severity: "error",
      elementIds: small.slice(0, LIST_CAP).map((s) => s.seg.id),
      anchorId: first.seg.id,
      systemId: comp.systemId,
      at: first.a,
      message: `Vent header (${inchText(first.nominalIn)}) joins ${stacks.length} stacks carrying ${Math.round(dfu * 10) / 10} DFU over ${Math.round(developedFt * 10) / 10} ft of developed length; it needs ${inchText(requiredIn)} (IPC 904.5 / Table 906.1)`,
      cite: `${net.rules.codeBasis} / IPC 904.5 / reference: VPC 2021 Table 906.1`,
      fixHint: `make the header and its extension to the open air ${inchText(requiredIn)}`,
    });
  }
}

/** A replacement table lists the project's own sizes. Do not infer a limit
 * from an adjacent row, or report a different limit in the fixture summary. */
function trapLimits(rules: ResolvedPlumbingCodeRules): ReadonlyMap<number, number> {
  const limits = new Map<number, number>();
  for (const [size, ft] of Object.entries(rules.venting.trapToVentMaxFtByTrapIn)) {
    const inches = Number(size);
    if (Number.isFinite(inches) && inches > 0 && Number.isFinite(ft) && ft > 0) limits.set(inches, ft);
  }
  return limits;
}

function checkTrapArms(net: Dwv, limits: ReadonlyMap<number, number>, out: VentLayoutFinding[]): void {
  const vr = net.rules.venting;
  for (const f of net.fixtures) {
    if (f.selfSiphoning || !f.vent) continue;
    const own = f.vent.kind === "own";
    const at = f.vent.at;
    const base = { anchorId: f.part.id, systemId: f.systemId, at };
    const what = `${f.name} (${CLASS_LABEL[f.cls]}, ${inchText(f.trapIn)} trap)`;
    if (!own && f.verticalDropMm > TOL_MM) {
      out.push({
        ...base,
        rule: "fixture-drain-vertical-before-vent",
        code: "drain_vertical_before_vent",
        severity: "error",
        elementIds: [f.part.id, ...f.armIds.slice(0, LIST_CAP)],
        message: `${what} drain drops ${net.len(f.verticalDropMm)} before any vent, so the trap can siphon; vent it above the trap weir (IPC 909.2 / 1002.1)`,
        cite: `${net.rules.codeBasis} / IPC 909.2`,
        fixHint: "vent the fixture drain before it turns down (a vent off the trap arm, above the trap weir)",
      });
      continue;
    }
    const maxFt = limits.get(f.trapIn);
    if (maxFt === undefined) {
      out.push({
        ...base,
        rule: "trap-arm-length",
        code: "trap_arm_limit_unknown",
        severity: "warning",
        elementIds: [f.part.id, ...f.armIds.slice(0, LIST_CAP)],
        message: `Review trap arm length. No ${inchText(f.trapIn)} row in the project trap-to-vent table for ${f.name}.`,
        cite: `${net.rules.codeBasis} / project trap-to-vent table`,
        fixHint: "verify the trap size and add the adopted limit to the project table, keeping its other rows",
      });
    } else if (f.armMm > maxFt * MM_PER_FT + 1) {
      const standard = net.rules.codeBasis === "IPC 2021" && ipcTables.TABLE_909_1.some((row) => row.trapIn === f.trapIn && row.maxFt === maxFt);
      const source = standard ? "IPC Table 909.1" : "project trap-to-vent table";
      out.push({
        ...base,
        rule: "trap-arm-length",
        code: "trap_arm_too_long",
        severity: own ? "warning" : "error",
        elementIds: [f.part.id, ...f.armIds.slice(0, LIST_CAP)],
        message: own
          ? `Estimated trap arm from the vent connector is ${net.len(f.armMm)} at ${f.name}, above ${maxFt} ft. Verify the trap weir location (${source})`
          : `${what} is ${net.len(f.armMm)} from its ${f.commonWith.length > 0 ? `common vent with ${f.commonWith.map((o) => o.name).join(", ")}` : "vent"}; a ${inchText(f.trapIn)} trap allows ${maxFt} ft (${source})`,
        cite: `${net.rules.codeBasis} / ${source}`,
        fixHint: own ? "verify the developed length from the trap weir to the vent fitting" : `move the vent within ${maxFt} ft of the trap`,
      });
    }
    const allowed = f.trapIn * MM_PER_IN * vr.trapArmMaxFallDiameters;
    if (!own && f.trapIn > 0 && f.fallMm > allowed + 2) {
      const source = net.rules.codeBasis === "IPC 2021" && vr.trapArmMaxFallDiameters === 1 ? "IPC 909.2" : "project fall limit";
      out.push({
        ...base,
        rule: "trap-arm-fall",
        code: "trap_arm_fall",
        severity: "error",
        elementIds: [f.part.id, ...f.armIds.slice(0, LIST_CAP)],
        message: `${what} drain falls ${net.len(f.fallMm)} from trap to vent, above ${vr.trapArmMaxFallDiameters} times its diameter (${source})`,
        cite: `${net.rules.codeBasis} / ${source}`,
        fixHint: "bring the vent closer to the trap, or flatten the fixture drain to its minimum slope",
      });
    }
  }
}

function checkWetVents(net: Dwv, out: VentLayoutFinding[]): void {
  const vr = net.rules.venting;
  // 912.2.1: wet-vented fixture drains upstream of the dry-vented fixture drain connection.
  const upstreamOf = new Map<string, Fixture[]>();
  // 912.1: fixture drains that reach the wet vent through the same joint.
  const through = new Map<string, Fixture[]>();
  // 912.1: how far down each drain its wet vent runs.
  const extent = new Map<string, { s: number; fixtures: Fixture[] }>();
  for (const f of net.fixtures) {
    const v = f.vent;
    if (v?.kind !== "wet") continue;
    if (v.downstream) {
      const list = upstreamOf.get(v.elementId);
      if (list) list.push(f);
      else upstreamOf.set(v.elementId, [f]);
    } else if (v.entryId) {
      const list = through.get(v.entryId);
      if (list) list.push(f);
      else through.set(v.entryId, [f]);
    }
    if (!v.hostSegId) continue;
    const exit = net.exitS.get(v.hostSegId) ?? 0;
    const e = extent.get(v.hostSegId);
    if (!e) extent.set(v.hostSegId, { s: v.hostS, fixtures: [f] });
    else {
      e.fixtures.push(f);
      if (Math.abs(exit - v.hostS) < Math.abs(exit - e.s)) e.s = v.hostS;
    }
  }
  for (const [jointId, fixtures] of [...upstreamOf].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (fixtures.length <= vr.wetVentMaxUpstreamFixtures) continue;
    const first = fixtures[0] as Fixture;
    const dry = net.branch(jointId).single;
    const dryName = dry ? (net.fixtureById.get(dry)?.name ?? dry) : "the dry-vented fixture";
    out.push({
      rule: "wet-vent-order",
      code: "wet_vent_too_many_upstream",
      severity: "error",
      elementIds: [...fixtures.slice(0, LIST_CAP).map((f) => f.part.id), ...(dry ? [dry] : [])],
      anchorId: first.part.id,
      systemId: first.systemId,
      at: (first.vent as VentPoint).at,
      message: `${fixtures.length} wet-vented fixture drains (${listed(fixtures.map((f) => f.name))}) join upstream of ${dryName}'s dry-vented connection; a horizontal wet vent allows ${vr.wetVentMaxUpstreamFixtures} (IPC 912.2.1)`,
      cite: `${net.rules.codeBasis} / IPC 912.2.1`,
      fixHint: `move the dry-vented fixture's connection upstream so that no more than ${vr.wetVentMaxUpstreamFixtures} wet-vented fixture drain joins above it, or give the upstream fixtures their own vents`,
    });
  }
  for (const [jointId, fixtures] of [...through].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (fixtures.length < 2) continue;
    const first = fixtures[0] as Fixture;
    out.push({
      rule: "wet-vent-connections",
      code: "wet_vent_shared_connection",
      severity: "error",
      elementIds: [...fixtures.slice(0, LIST_CAP).map((f) => f.part.id), jointId],
      anchorId: first.part.id,
      systemId: first.systemId,
      at: (first.vent as VentPoint).at,
      message: `${listed(fixtures.map((f) => f.name))} share one drain into the horizontal wet vent; each wet-vented fixture drain connects to the wet vent on its own (IPC 912.1)`,
      cite: `${net.rules.codeBasis} / IPC 912.1`,
      fixHint: "run each fixture drain to the wet-vented branch separately, or give the shared drain its own vent",
    });
  }
  const reported = new Set<string>();
  for (const [segId, e] of [...extent].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const info = net.segs.get(segId) as SegInfo;
    if (info.vertical) continue;
    const exit = net.exitS.get(segId) ?? 0;
    const upstream = (s: number) => (exit >= e.s ? s <= e.s + 1e-6 : s >= e.s - 1e-6);
    // Everything that drains into the pipe at or above the last wet-vented connection.
    const into = new Set<string>();
    for (const kid of net.children.get(segId) ?? []) {
      const hosted = info.hosted.find((h) => h.id === kid);
      if (hosted && !upstream(hosted.s)) continue;
      for (const id of net.branch(kid).fixtures) into.add(id);
    }
    const level = (e.fixtures[0] as Fixture).part.levelId;
    const wetNames = listed(e.fixtures.map((f) => f.name));
    for (const id of [...into].sort()) {
      const other = net.fixtureById.get(id);
      if (!other || reported.has(id)) continue;
      const wrongClass = !BATHROOM_GROUP.has(other.cls);
      const wrongFloor = other.part.levelId !== level;
      if (!wrongClass && !wrongFloor) continue;
      reported.add(id);
      out.push({
        rule: "wet-vent-connections",
        code: "wet_vent_other_fixture",
        severity: "error",
        elementIds: [other.part.id, segId, ...e.fixtures.slice(0, 3).map((f) => f.part.id)],
        anchorId: other.part.id,
        systemId: other.systemId,
        at: other.drainAt,
        message: wrongClass
          ? `${other.name} (${CLASS_LABEL[other.cls]}) drains into the horizontal wet vent serving ${wetNames}; only bathroom group fixtures connect to a wet-vented branch, and any other fixture discharges downstream of it (IPC 912.1)`
          : `${other.name} on another floor drains into the horizontal wet vent serving ${wetNames}; a horizontal wet vent serves bathroom groups on one floor (IPC 912.1)`,
        cite: `${net.rules.codeBasis} / IPC 912.1`,
        fixHint: "connect it to the drain downstream of the last wet-vented fixture, or give the wet-vented fixtures their own dry vents",
      });
    }
  }
}

/** The longest a finding's sentence is shown at (the lint engine clips there). */
const MESSAGE_MAX = 160;

/** A sentence too long to show whole loses words from its middle, never the code clause it ends with. */
function keepClause(message: string): string {
  if (message.length <= MESSAGE_MAX) return message;
  const m = /^(.*) (\((?:project|[A-Z])[^()]*\))$/.exec(message);
  if (!m) return message;
  const clause = m[2] as string;
  return `${(m[1] as string).slice(0, MESSAGE_MAX - clause.length - 2).trimEnd()}… ${clause}`;
}

// ------------------------------------------------------------------ common vents (#1176)

/** The hosted double fitting (two branches from opposite sides) a fixture drain first joins another drain through, if any. */
function doubleEntryOf(net: Dwv, f: Fixture): { readonly fittingId: string; readonly planMm: number } | null {
  let planMm = 0;
  let node = net.parent.get(f.drainNode) ?? null;
  for (let steps = 0; node !== null && steps < 10_000; steps++) {
    const info = net.segs.get(node);
    if (info) planMm += Math.hypot(info.b.x - info.a.x, info.b.y - info.a.y);
    else if (!node.includes("#")) {
      const el = net.els[node];
      if (el?.kind === "run_fitting" && el.host) return el.ports.length === 2 && el.ports.some((p) => p.id === "branch_2") ? { fittingId: el.id, planMm } : null;
    }
    node = net.parent.get(node) ?? null;
  }
  return null;
}

/**
 * Back-to-back fixtures on one double fitting (IPC 911.1 / 911.2): both fixture
 * drains join at the same level, so they may share a vent at that interconnection
 * or downstream of it, and each trap is measured to it (Table 909.1). A
 * short-pattern double sanitary tee may not take back-to-back water closets
 * unless each is at least 18 in. (horizontal developed length) away (IPC 706.3).
 */
function checkCommonVents(net: Dwv, out: VentLayoutFinding[]): void {
  const byFitting = new Map<string, Fixture[]>();
  for (const f of net.fixtures) {
    f.doubleEntry = doubleEntryOf(net, f);
    if (!f.doubleEntry) continue;
    const list = byFitting.get(f.doubleEntry.fittingId);
    if (list) list.push(f);
    else byFitting.set(f.doubleEntry.fittingId, [f]);
  }
  for (const [fittingId, group] of byFitting) {
    if (group.length < 2) continue;
    // Sharing a drain is not evidence of sharing a vent. Both walks must
    // reach the same vent point. Fitting restrictions apply independently.
    for (const f of group) {
      const v = f.vent;
      if (!v || v.kind === "own") continue;
      f.commonWith = group.filter((o) => o !== f && o.vent?.kind === v.kind &&
        o.vent.elementId === v.elementId && o.vent.ventStart === v.ventStart);
    }
    const fit = net.els[fittingId];
    if (fit?.kind !== "run_fitting") continue;
    const family = fit.family ? fittingFamily(fit.family) : null;
    const shortSanitaryTee = family?.pipe?.doubleOf === "dwv.sanitary_tee" && family.pipe.branch?.longTurn !== true;
    const closets = group.filter((f) => f.cls === "water_closet");
    // IPC 706.3 exception: closets each this far (horizontal developed length) from the fitting may share it (project setting; 0: no exception).
    const minMm = net.rules.venting.backToBackWcMinIn * MM_PER_IN;
    const near = minMm <= 0 ? closets : closets.filter((f) => (f.doubleEntry?.planMm ?? 0) < minMm - 1e-6);
    if (shortSanitaryTee && closets.length >= 2 && near.length > 0) {
      const distances = near.map((f) => {
        const length = net.len(f.doubleEntry?.planMm ?? 0);
        // A short arm can round up to the minimum in drawing units.
        const shown = minMm > 0 && length === net.len(minMm) ? `under ${net.rules.venting.backToBackWcMinIn} in.` : length;
        return `${f.name} ${shown} from it`;
      });
      out.push({
        rule: "common-vent",
        code: "double_sanitary_tee_back_to_back_wc",
        severity: "error",
        elementIds: [fittingId, ...closets.map((f) => f.part.id)],
        anchorId: fittingId,
        systemId: fit.systemId,
        at: net.fittingAt(fit),
        message: `Water closets ${closets.map((f) => f.name).join(" and ")} join back to back at the ${family?.name.toLowerCase() ?? "double sanitary tee"}, ${distances.join(", ")} (IPC 706.3)`,
        cite: `${net.rules.codeBasis} / IPC 706.3`,
        fixHint: minMm > 0 ? `use a double fixture fitting (long-turn), or give each water closet at least ${net.rules.venting.backToBackWcMinIn} in. of horizontal drain to the double sanitary tee` : "use a double fixture fitting (long-turn)",
      });
    }
  }
}

/** Every venting layout check, from one walk of the model's drainage and vent piping. */
export function analyzeVentLayout(model: Pick<ModelState, "elements"> & { readonly settings?: ModelState["settings"] }, rulesOverride?: ResolvedPlumbingCodeRules): VentLayoutAnalysis {
  const els = model.elements;
  const rules = rulesOverride ?? resolvePlumbingCodeRulesFromEntry(projectPlumbingSettings(els));
  const net = new Dwv(els, rules, unitSystemOf(model));
  const findings: VentLayoutFinding[] = [];

  // A fixture vented at its own vent connector first: a wet vent starts at such a fixture's drain.
  for (const f of net.fixtures) f.ownVent = fixtureHasOwnVent(els, f.part, true);
  for (const f of net.fixtures) {
    if (f.ownVent) {
      f.vent = { kind: "own", at: f.drainAt, elementId: f.part.id, ventStart: null, downstream: false, hostSegId: null, hostS: 0, entryId: null };
      const first = net.parent.get(f.drainNode) ?? null;
      const host = first && net.els[first]?.kind === "run_fitting" ? (net.els[first] as RunFitting).host?.segmentId : undefined;
      const hostInfo = host ? net.segs.get(host) : undefined;
      if (hostInfo) f.firstJunction = { hostSegId: hostInfo.seg.id, vertical: hostInfo.vertical };
      walkOwnVent(net, f);
      continue;
    }
    walkFixture(net, f);
  }

  const { list: comps, of } = ventComponents(net);
  const limits = trapLimits(rules);
  checkCommonVents(net, findings);
  checkTrapArms(net, limits, findings);
  checkWetVents(net, findings);
  checkDryVentRise(net, of, findings);
  checkVentDrainBack(net, comps, findings);
  // Both checks visit the same terminal points. Read each roof once per model evaluation.
  const roofTops = new Map<P3, number | null>();
  const roofAt = (point: P3): number | null => {
    const cached = roofTops.get(point);
    if (cached !== undefined) return cached;
    const top = highestRoofTopAt({ elements: net.els }, point);
    roofTops.set(point, top);
    return top;
  };
  const flagged = checkAirAdmittanceValves(net, comps, of, findings, roofAt);
  checkVentRoofTerminals(net, comps, findings, roofAt, flagged);
  checkVentHeaders(net, comps, findings);

  const fixtures: FixtureVenting[] = net.fixtures.map((f) => {
    const maxFt = limits.get(f.trapIn);
    return {
      fixtureId: f.part.id,
      mark: f.name,
      fixtureClass: f.cls,
      trapIn: f.trapIn,
      ventedBy: f.vent?.kind ?? null,
      trapArmMm: Math.round(f.armMm),
      fallMm: Math.round(f.fallMm),
      verticalDropMm: Math.round(f.verticalDropMm),
      limitMm: f.selfSiphoning || maxFt === undefined ? null : Math.round(maxFt * MM_PER_FT),
      commonVent: f.doubleEntry && f.commonWith.length > 0 ? { fittingId: f.doubleEntry.fittingId, withFixtureIds: f.commonWith.map((o) => o.part.id) } : null,
    };
  });

  const byRule = new Map<VentLayoutRule, Map<string, VentLayoutFinding[]>>();
  for (let i = 0; i < findings.length; i++) findings[i] = { ...(findings[i] as VentLayoutFinding), message: keepClause((findings[i] as VentLayoutFinding).message) };
  for (const f of findings) {
    let bySystem = byRule.get(f.rule);
    if (!bySystem) byRule.set(f.rule, (bySystem = new Map()));
    const key = f.systemId ?? "";
    const list = bySystem.get(key);
    if (list) list.push(f);
    else bySystem.set(key, [f]);
  }
  return { findings, fixtures, byRule };
}

/** The venting layout findings alone (see `analyzeVentLayout`). */
export function checkVentLayout(model: Pick<ModelState, "elements"> & { readonly settings?: ModelState["settings"] }, rulesOverride?: ResolvedPlumbingCodeRules): readonly VentLayoutFinding[] {
  return analyzeVentLayout(model, rulesOverride).findings;
}
