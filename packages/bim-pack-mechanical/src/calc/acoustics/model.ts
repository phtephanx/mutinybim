// SPDX-License-Identifier: Apache-2.0
/**
 * Duct sound: a piece of a path read from the model by element id. A duct run
 * gives its clear size, length, liner and air speed; a duct elbow gives its
 * clear dimension in the plane of the turn, its liner and whether it has
 * vanes; a part with two duct connections square to each other is a
 * shop-built elbow.
 */
import {
  ductAirway,
  elbowFrame,
  paramNamed,
  paramValue,
  parameterUnitForKind,
  resolveConnectors,
  resolveFitting,
  runLabel,
  straightPiece,
  unitSystemOf,
  type UnitSystem,
  type BimElement,
  type ElementId,
  type ModelState,
  type PartInstance,
  type RunFitting,
  type RunSegment,
  type RunSize,
} from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { ductPerformance } from "../../routing/pressure";
import { partPressureLabel } from "../../routing/part-pressure";
import { sizeChangeText, type ClearSize, type PathPiece } from "./engine";

const MM_PER_IN = 25.4;
const MM_PER_FT = 304.8;
/** The element kinds `pieceFromModel` reads. */
export const SOUND_MODEL_KINDS = ["run_segment", "run_fitting", "mep_system", "part", "part_type"] as const;
/** The part parameter that says how thick its liner is. */
export const LINER_THICKNESS_PARAM = "liner_thickness";

type Elements = Readonly<Record<ElementId, BimElement>>;

export interface ModelPieceItem {
  readonly elementId: string;
  readonly label?: string;
  /** Parts: the liner's thickness, when the part doesn't carry it. */
  readonly linerIn?: number;
  /** Parts: the clear dimension in the plane of the turn, when the part isn't square or round. */
  readonly turnIn?: number;
  readonly vanes?: boolean;
  readonly ductLinedBothSides?: boolean;
}

function clear(size: RunSize): ClearSize | null {
  if (size.shape === "rect") return { widthIn: size.width / MM_PER_IN, heightIn: size.height / MM_PER_IN };
  if (size.shape === "round") return { diameterIn: size.diameter / MM_PER_IN };
  return null;
}
const linerOf = (e: Pick<RunSegment | RunFitting, "insulation">) => (e.insulation?.kind === "liner" ? e.insulation.thicknessMm / MM_PER_IN : 0);

function velocityOf(elements: Elements, seg: RunSegment): { readonly velocityFpm?: number } {
  if (!(seg.flow > 0)) return {};
  const system = elements[seg.systemId];
  const p = ductPerformance(seg.flow, seg.size, seg.insulation, system?.kind === "mep_system" ? system.design : undefined);
  return p ? { velocityFpm: p.velocityFpm } : {};
}

export function pieceFromModel(model: ModelState, item: ModelPieceItem): PathPiece {
  const elements = model.elements;
  const el = elements[item.elementId];
  const base = { elementId: item.elementId };
  const unread = (why: string): PathPiece => ({ kind: "unread", label: item.label ?? item.elementId, ...base, why });
  if (!el) return unread(`No element ${item.elementId} in the model, or this read doesn't include it.`);
  if (el.kind === "run_segment") {
    if (el.domain !== "duct") return unread("This run is pipe, not duct.");
    const label = item.label ?? runLabel(elements, el);
    const size = clear(ductAirway(el.size, el.insulation));
    if (!size) return { kind: "unread", label, ...base, why: "Flat oval duct has no published value here. Give the manufacturer's insertion loss." };
    return {
      kind: "duct", label, ...base, size,
      lengthFt: straightPiece(elements, el).lengthMm / MM_PER_FT,
      linerIn: linerOf(el),
      ...velocityOf(elements, el),
      ...(el.flex ? { flex: true } : {}),
      // UFC Table C-33 doubles natural loss for external glass fiber only.
      ...(el.insulation?.kind === "wrap" && /^(?:fiber[ -]?glass|glass[ -]?fi(?:ber|bre))(?: blanket)?$/i.test(el.insulation.material?.trim() ?? "") ? { wrapped: true } : {}),
    };
  }
  if (el.kind === "run_fitting") return elbowFromRun(elements, el, item, unitSystemOf(model));
  if (el.kind === "part") return elbowFromPart(elements, el, item, unitSystemOf(model));
  return unread("Sound is read from duct runs, duct elbows and elbow parts. Enter this piece's size or its insertion loss instead.");
}

function elbowFromRun(elements: Elements, fitting: RunFitting, item: ModelPieceItem, units: UnitSystem): PathPiece {
  const label = item.label ?? runLabel(elements, fitting);
  const base = { label, elementId: fitting.id };
  if (fitting.domain !== "duct") return { kind: "unread", ...base, why: "This fitting is pipe, not duct." };
  if (fitting.fittingType !== "elbow") {
    return { kind: "unread", ...base, why: `A ${fitting.fittingType} isn't read from the model. Enter a branch with its area and the total area leaving the split, or the piece's insertion loss.` };
  }
  const frame = elbowFrame(fitting, elements);
  const size = fitting.ports[0]?.size;
  const system = elements[fitting.systemId];
  const resolved = resolveFitting(system?.kind === "mep_system" ? system : null, fitting);
  if (!frame || !size || !clear(size)) return { kind: "unread", ...base, why: "This elbow's shape can't be read. Enter it by size." };
  const linerIn = linerOf(fitting);
  const legs = fitting.ports.map((p) => (p.link ? elements[p.link.elementId] : undefined)).filter((e): e is RunSegment => e?.kind === "run_segment");
  const leaving = fitting.ports[1]?.size;
  const from = clear(ductAirway(size, fitting.insulation));
  const to = leaving ? clear(ductAirway(leaving, fitting.insulation)) : null;
  const sizeChange = from && to ? sizeChangeText(from, to, units) : undefined;
  const speeds = legs.flatMap((s) => velocityOf(elements, s).velocityFpm ?? []);
  return {
    kind: "elbow", ...base,
    shape: size.shape === "round" ? "round" : "rect",
    turnIn: frame.planeDim / MM_PER_IN - 2 * linerIn,
    angleDeg: frame.turnDeg,
    linerIn,
    vanes: resolved?.family.loss === "vaned_elbow",
    ...(sizeChange !== undefined ? { sizeChange } : {}),
    ...(speeds.length > 0 ? { velocityFpm: Math.max(...speeds) } : {}),
    ...(legs.length === 2 || item.ductLinedBothSides !== undefined ? {
      ductLinedBothSides: item.ductLinedBothSides !== false && legs.every((s) => !s.flex && Math.abs(linerOf(s) - linerIn) < 0.05),
    } : {}),
    ...(legs.length ? { linedBesideFt: Math.min(...legs.map((s) => straightPiece(elements, s).lengthMm / MM_PER_FT)) } : {}),
  };
}

function elbowFromPart(elements: Elements, part: PartInstance, item: ModelPieceItem, units: UnitSystem): PathPiece {
  const label = item.label ?? partPressureLabel(elements, part);
  const base = { label, elementId: part.id };
  const unread = (why: string): PathPiece => ({ kind: "unread", ...base, why });
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return unread("This part's type isn't in the model.");
  const def = type.definition;
  const ducts = resolveConnectors(def, part.values).filter((c) => c.domain === "duct");
  const [a, b] = ducts;
  if (!a || !b || ducts.length !== 2) return unread("Only a part with two duct connections is read as an elbow. Enter this part's insertion loss from its manufacturer.");
  const across = Math.abs(a.direction[0] * b.direction[0] + a.direction[1] * b.direction[1] + a.direction[2] * b.direction[2]);
  if (across > 0.05) return unread("This part's duct connections aren't square to each other, so it isn't read as a 90° elbow. Enter its insertion loss from its manufacturer.");
  const linerIn = item.linerIn ?? partLinerIn(part, def);
  if (linerIn === null) return unread(`This part doesn't say whether it is lined. Give its liner thickness here, or add a "${LINER_THICKNESS_PARAM}" length to the part.`);
  // Connector sizes are the sheet metal; round and square ones turn the same either way.
  const metal = a.shape === "round" ? a.diameter : a.width !== undefined && a.width === a.height ? a.width : undefined;
  const inside = (c: typeof a): ClearSize | null => {
    if (c.shape === "round") return c.diameter === undefined ? null : { diameterIn: c.diameter / MM_PER_IN - 2 * linerIn };
    return c.width === undefined || c.height === undefined ? null : { widthIn: c.width / MM_PER_IN - 2 * linerIn, heightIn: c.height / MM_PER_IN - 2 * linerIn };
  };
  const from = inside(a);
  const to = inside(b);
  const sizeChange = from && to ? sizeChangeText(from, to, units) : undefined;
  return {
    kind: "elbow", ...base,
    ...(sizeChange !== undefined ? { sizeChange } : {}),
    shape: a.shape === "round" ? "round" : "rect",
    turnIn: item.turnIn ?? (metal === undefined ? null : metal / MM_PER_IN - 2 * linerIn),
    angleDeg: 90,
    linerIn,
    vanes: item.vanes ?? false,
    ...(item.ductLinedBothSides !== undefined ? { ductLinedBothSides: item.ductLinedBothSides } : {}),
  };
}

function partLinerIn(part: PartInstance, def: Parameters<typeof paramNamed>[0]): number | null {
  const param = paramNamed(def, LINER_THICKNESS_PARAM);
  if (!param) return null;
  let value: unknown;
  try {
    value = paramValue(def, part.values, LINER_THICKNESS_PARAM);
  } catch {
    return null; // A formula that can't be worked out yet says nothing.
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const unit = parameterUnitForKind(param, "length");
  // Lengths are stored in millimeters.
  return param.kind === "length" ? value / MM_PER_IN : unit ? convert(value, unit, "in") : null;
}
