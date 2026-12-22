import type { ConnectorDomain } from "../parts";
import { activeServiceRegistry, serviceById, serviceRoutingRules, type ServiceRegistry } from "../services/registry";
import type { Discipline } from "../types";
import { defaultPipeSpec } from "./pipe/specs";
import { pipeMaterialOf } from "./pipe/material-rows";
import { nominalText } from "./pipe/nominal-size";
import type { PipeFamilyInfo } from "./pipe/families";
import type { FittingType, RunDomain, RunSize } from "./types";

/**
 * Per-system fitting rules. Routing itself is the same for every discipline;
 * only these choices differ: which fitting a branch uses, what each fitting
 * is called, how flow is counted, and who owns the work.
 */
export interface SystemRules {
  readonly domain: RunDomain;
  readonly discipline: Discipline;
  readonly label: string;
  /** Hosted branch fitting this system uses. */
  readonly branch: Extract<FittingType, "tap" | "tee" | "wye">;
  /** Unit of the flow the loads give (shown with the number). */
  readonly flowUnit: "CFM" | "WFU" | "DFU" | "GPM" | "VA" | "MBH" | "";
  /** A branch may be as large as its trunk (pipe tees); ducts need a smaller branch. */
  readonly branchMayEqualTrunk: boolean;
}

const RULES_BY_REGISTRY = new WeakMap<ServiceRegistry, Map<string, SystemRules>>();

/** Rules for a stored kind, derived from its service row in the registry in force; one this reader doesn't know routes as Other pipe under its own words. */
export function systemRules(kind: string): SystemRules {
  const registry = activeServiceRegistry();
  let byKind = RULES_BY_REGISTRY.get(registry);
  if (!byKind) RULES_BY_REGISTRY.set(registry, (byKind = new Map<string, SystemRules>()));
  let rules = byKind.get(kind);
  if (!rules) byKind.set(kind, (rules = serviceRoutingRules(kind, registry)));
  return rules;
}

/** The part-connector domain a run domain plugs into. */
export function connectorDomainOf(domain: RunDomain): ConnectorDomain {
  return domain === "conduit" || domain === "profile" ? "electrical" : domain;
}

export function sizeFitsDomain(size: RunSize, domain: RunDomain): boolean {
  if (domain === "profile") return size.shape === "rect";
  if (size.shape === "rect" && size.openWallMm !== undefined) return false;
  switch (size.shape) {
    case "rect":
    case "round":
    case "oval":
      return domain === "duct";
    case "pipe":
      return domain === "pipe";
    case "conduit":
      return domain === "conduit";
  }
}

const DOMAIN_WORD: Readonly<Record<RunDomain, string>> = { duct: "duct", pipe: "pipe", conduit: "conduit", profile: "profile path" };

/** Whether the authored shape fits this service's registered open or enclosed profile. */
export function profileSizeIssue(systemKind: string, size: RunSize): string | null {
  const profile = serviceById(systemKind)?.routeProfile;
  if (!profile || size.shape !== "rect") return "Select a registered rectangular profile and exact dimensions";
  const wall = size.openWallMm;
  if (profile === "enclosed") return wall === undefined ? null : "An enclosed profile doesn't take an open wall thickness";
  return wall !== undefined && wall < size.height && 2 * wall < size.width
    ? null : "An open profile needs a wall thickness smaller than its height and half its width";
}

export function domainWord(domain: RunDomain): string {
  return DOMAIN_WORD[domain];
}

/** What each fitting is called on this system, in words for drawings, properties and refusals. */
export function fittingLabel(type: FittingType, rules: SystemRules, branchSize: RunSize | null, angleDeg?: number): string {
  switch (type) {
    case "elbow":
      return `${angleDeg ?? 90}° elbow`;
    case "transition":
      return rules.domain === "duct" ? "Transition" : "Reducer";
    case "cap":
      return rules.domain === "duct" ? "End cap" : "Cap";
    case "tap":
      return branchSize?.shape === "round" ? "Conical tap" : "Straight tap";
    case "tee":
      return "Tee";
    case "wye":
      return "Combination wye";
    case "offset":
      return "Offset";
    case "accessory":
      return "Accessory";
  }
}

export function sameSize(a: RunSize, b: RunSize): boolean {
  const close = (x: number, y: number) => Math.abs(x - y) < 0.5;
  switch (a.shape) {
    case "rect":
      return b.shape === "rect" && close(a.width, b.width) && close(a.height, b.height) && a.openWallMm === b.openWallMm;
    case "oval":
      return b.shape === a.shape && close(a.width, b.width) && close(a.height, b.height);
    case "round":
      return b.shape === "round" && close(a.diameter, b.diameter);
    case "pipe":
      return b.shape === "pipe" && close(a.nominalMm, b.nominalMm) && a.material === b.material && (a.spec ?? defaultPipeSpec(a.material)) === (b.spec ?? defaultPipeSpec(b.material));
    case "conduit":
      return b.shape === "conduit" && close(a.tradeSizeMm, b.tradeSizeMm) && a.conduitType === b.conduitType;
  }
}

/** Width seen in plan (what double-line duct draws, and how far a branch sits off the trunk's centreline). */
export function sizeWidth(size: RunSize): number {
  switch (size.shape) {
    case "rect":
    case "oval":
      return size.width;
    case "round":
      return size.diameter;
    case "pipe":
      return size.nominalMm;
    case "conduit":
      return size.tradeSizeMm;
  }
}

/** Height seen in section. */
export function sizeHeight(size: RunSize): number {
  return size.shape === "rect" || size.shape === "oval" ? size.height : sizeWidth(size);
}

/**
 * Whether a branch of `branch` size fits on `trunk` through `face` (`"top"`,
 * `"bottom"`, or undefined for a side takeoff).
 *
 * On a flat-sided horizontal trunk (`rect` / `oval`):
 * - a side takeoff sits on the vertical side wall, so the branch's vertical
 *   height (or diameter) must fit within the trunk's height (its width runs
 *   along the trunk's length rather than across its face);
 * - a `"top"` or `"bottom"` takeoff sits on the horizontal face, so the
 *   branch's width (or diameter) must fit within the trunk's width.
 * On symmetric trunks, every face is bounded by the trunk's cross-section.
 */
export function branchFitsTrunk(
  branch: RunSize,
  trunk: RunSize,
  face: string | undefined,
  mayEqual: boolean,
  offsetMm = 0,
): { readonly ok: boolean; readonly axis: "height" | "width"; readonly trunkSpanMm: number } {
  const flatSidedTrunk = trunk.shape === "rect" || trunk.shape === "oval";
  if (flatSidedTrunk && face !== "top" && face !== "bottom") {
    const trunkSpanMm = trunk.height;
    const branchSpanMm = sizeHeight(branch);
    const ok =
      branch.shape === "rect" || branch.shape === "oval" || mayEqual
        ? branchSpanMm <= trunkSpanMm + 0.5
        : branchSpanMm <= trunkSpanMm + 0.5 && branchSpanMm < sizeWidth(trunk) - 0.5;
    return { ok, axis: "height", trunkSpanMm };
  }
  const trunkSpanMm = sizeWidth(trunk);
  const branchSpanMm = sizeWidth(branch);
  const ok =
    mayEqual || (flatSidedTrunk && (branch.shape === "rect" || branch.shape === "oval"))
      ? branchSpanMm <= trunkSpanMm + 0.5
      : branchSpanMm < trunkSpanMm - 0.5;
  // A tap can be narrower than the trunk while its off-centre opening crosses an edge.
  const withinFace = (face !== "top" && face !== "bottom") || branchSpanMm + 2 * Math.abs(offsetMm) <= trunkSpanMm + 0.5;
  return { ok: ok && withinFace, axis: "width", trunkSpanMm };
}

/** Effective host cross-section and face when branching off a vertical flat-sided riser perpendicular to one of its faces. */
export function riserBranchFitTarget(
  hostSize: RunSize,
  branchDir: { readonly x: number; readonly y: number },
  riserWidthAxis: { readonly x: number; readonly y: number },
): { readonly trunk: RunSize; readonly face: "top" } | null {
  if (hostSize.shape !== "rect" && hostSize.shape !== "oval") return null;
  if (Math.abs(hostSize.width - hostSize.height) <= 0.5) return null;
  const leavesNarrowFace = Math.abs(branchDir.x * riserWidthAxis.x + branchDir.y * riserWidthAxis.y) > 0.5;
  const faceSpan = leavesNarrowFace ? hostSize.height : hostSize.width;
  return {
    trunk: { shape: "rect", width: faceSpan, height: Math.max(faceSpan, hostSize.width, hostSize.height) },
    face: "top",
  };
}

/** Plain-English reason when `branch` does not fit `trunk` on `face`, or `null` when it fits. */
export function branchFitMessage(
  branch: RunSize,
  trunk: RunSize,
  face: string | undefined,
  mayEqual: boolean,
  possessive: "the" | "its" = "its",
  offsetMm = 0,
): string | null {
  const fit = branchFitsTrunk(branch, trunk, face, mayEqual, offsetMm);
  if (fit.ok) return null;
  if (offsetMm !== 0 && (face === "top" || face === "bottom") && branchFitsTrunk(branch, trunk, face, mayEqual).ok) {
    return `a ${sizeLabel(branch)} branch extends beyond the ${face} face of ${possessive} ${sizeLabel(trunk)} trunk at that offset`;
  }
  if (fit.axis === "height") {
    if (sizeWidth(branch) >= sizeWidth(trunk) - 0.5 && !mayEqual) {
      return `a ${sizeLabel(branch)} branch is taller than and as wide as ${possessive} ${sizeLabel(trunk)} trunk`;
    }
    return `a ${sizeLabel(branch)} branch is taller than the side of ${possessive} ${sizeLabel(trunk)} trunk`;
  }
  return `a ${sizeLabel(branch)} branch is ${mayEqual ? "larger than" : "as wide as"} ${possessive} ${sizeLabel(trunk)} trunk`;
}

function inches(mm: number): string {
  const v = Math.round((mm / 25.4) * 8) / 8;
  const whole = Math.floor(v);
  const frac = v - whole;
  const fracText = frac === 0 ? "" : frac === 0.5 ? "½" : frac === 0.25 ? "¼" : frac === 0.75 ? "¾" : frac === 0.125 ? "⅛" : frac === 0.375 ? "⅜" : frac === 0.625 ? "⅝" : frac === 0.875 ? "⅞" : `.${String(frac).slice(2)}`;
  return whole === 0 && fracText ? `${fracText}"` : `${whole}${fracText}"`;
}

/** Millimetres as the inch size people say (`¾"`, `1½"`). */
export const inchSizeText = inches;

/** A pipe's nominal size alone, as risers and tags print it (`1½"`, or `DN40` in metric); other runs print their full size. */
export function nominalSizeText(size: RunSize, unitSystem?: "imperial" | "metric"): string {
  return size.shape === "pipe" ? nominalText(size, unitSystem, inches) : sizeLabel(size, unitSystem);
}

const MATERIAL_LABEL: Readonly<Record<string, string>> = {
  copper: "copper",
  pex: "PEX",
  cpvc: "CPVC",
  cast_iron: "cast iron",
  pvc: "PVC",
  abs: "ABS",
  steel: "steel",
  black_steel: "black steel",
  galvanized: "galvanized",
  pp_r: "PP-R",
  csst: "CSST",
  pe: "PE",
};

/** A size as people say it: 12"x8" (or 300x200 mm in metric), 10"Ø, 2" copper (DN50 copper in metric). */
export function sizeLabel(size: RunSize, unitSystem?: "imperial" | "metric"): string {
  const metric = unitSystem === "metric";
  const mmInt = (v: number) => `${Math.round(v)}`;
  switch (size.shape) {
    case "rect":
      return metric ? `${mmInt(size.width)}x${mmInt(size.height)}` : `${inches(size.width)}x${inches(size.height)}`;
    case "oval":
      return metric ? `${mmInt(size.width)}x${mmInt(size.height)} oval` : `${inches(size.width)}x${inches(size.height)} oval`;
    case "round":
      return metric ? `${mmInt(size.diameter)}Ø` : `${inches(size.diameter)}Ø`;
    case "pipe": {
      // A pack's material prints its own name (kept by id when this host lacks the pack); a built-in its usual word.
      const material = size.materialId !== undefined ? pipeMaterialOf(size).label : (MATERIAL_LABEL[size.material] ?? size.material);
      return `${nominalText(size, unitSystem, inches, true)} ${material}`;
    }
    case "conduit":
      return `${inches(size.tradeSizeMm)} ${size.conduitType.toUpperCase()}`;
  }
}

/**
 * Can one fitting change `from` into `to`? One change per fitting: any duct
 * shape to any duct shape; a pipe reducer keeps the material. A pipe changes
 * material only through a transition fitting made for that pair of materials
 * (`via`, named by the person), at one nominal size: the router never picks
 * one, so a material is never changed by default.
 */
export function transitionReason(from: RunSize, to: RunSize, via?: { readonly name: string; readonly pipe?: PipeFamilyInfo } | null): string | null {
  if (from.shape === "pipe" && to.shape === "pipe") {
    // Ordinary reducers retain the product table's fallback compatibility across nominal sizes.
    // A material-changing coupling must list the actual material IDs, not their reader fallbacks.
    if (from.material === to.material && !via?.pipe?.joinsMaterials) return null;
    const left = from.materialId ?? from.material;
    const right = to.materialId ?? to.material;
    const a = MATERIAL_LABEL[left] ?? pipeMaterialOf(from).label;
    const b = MATERIAL_LABEL[right] ?? pipeMaterialOf(to).label;
    if (left === right && via) return `${via.name} changes the material; both ends are ${a}`;
    if (!via) {
      return `A ${sizeLabel(from)} pipe can't join ${sizeLabel(to)} pipe with a reducer; changing material needs a transition fitting made for ${a} to ${b}. Name one when you resize or change the material`;
    }
    const pairs = via.pipe?.joinsMaterials ?? [];
    if (!pairs.some(([x, y]) => (x === left && y === right) || (x === right && y === left))) {
      return `${via.name} doesn't join ${a} to ${b} pipe; pick a transition fitting made for that pair`;
    }
    if (Math.abs(from.nominalMm - to.nominalMm) >= 0.5) {
      return `${via.name} changes the material at one size, but this joins ${sizeLabel(from)} to ${sizeLabel(to)}; change the size with a reducer first`;
    }
    return null;
  }
  if (from.shape === "conduit" || to.shape === "conduit") return "Conduit can't change size inside a run yet";
  return null;
}
