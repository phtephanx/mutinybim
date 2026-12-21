// SPDX-License-Identifier: Apache-2.0
import type { BimElement } from "../types";
import type { LinkedSurfaceElement, LinkedSurfaceSource } from "./surfaces-at";

export type LinkedOpeningKind = "door" | "window" | "opening";

// These are occurrence classes. Never infer geometry from a type object or an
// arbitrary class sharing a prefix (e.g. IfcWallType, IfcSpaceHeater).
const linkedKinds = new Map([
  ["IFCWALL", "wall"], ["IFCWALLSTANDARDCASE", "wall"], ["IFCWALLELEMENTEDCASE", "wall"], ["IFCCURTAINWALL", "wall"],
  ["IFCDOOR", "door"], ["IFCDOORSTANDARDCASE", "door"],
  ["IFCWINDOW", "window"], ["IFCWINDOWSTANDARDCASE", "window"],
  ["IFCOPENINGELEMENT", "opening"], ["IFCOPENINGSTANDARDCASE", "opening"],
  ["IFCSLAB", "slab"], ["IFCSLABSTANDARDCASE", "slab"], ["IFCSLABELEMENTEDCASE", "slab"],
  ["IFCCOLUMN", "column"], ["IFCCOLUMNSTANDARDCASE", "column"],
  ["IFCBEAM", "beam"], ["IFCBEAMSTANDARDCASE", "beam"],
  ["IFCROOF", "roof"], ["IFCSPACE", "space"], ["IFCCOVERING", "covering"],
  ["IFCSTAIR", "stair"], ["IFCFURNITURE", "furniture"],
]);

/** Shared occurrence kind for fragment readers and class-only linked indexes. */
export function linkedIfcKind(ifcClass: string): string {
  return linkedKinds.get(ifcClass.toUpperCase()) ?? "other";
}

export function isLinkedWall(el: LinkedSurfaceElement, inferred = linkedIfcKind(el.ifcClass)): boolean {
  const kind = el.kind.toLowerCase();
  return kind === "wall" || kind === "curtain_wall" || inferred === "wall";
}

export function classifyLinkedOpening(el: LinkedSurfaceElement, inferred = linkedIfcKind(el.ifcClass)): LinkedOpeningKind | null {
  const kind = el.kind.toLowerCase();
  if (kind === "door" || inferred === "door") return "door";
  if (kind === "window" || inferred === "window") return "window";
  if (kind === "opening" || inferred === "opening") return "opening";
  return null;
}

export function isLinkedSpace(el: LinkedSurfaceElement, inferred = linkedIfcKind(el.ifcClass)): boolean {
  return el.kind.toLowerCase() === "space" || inferred === "space";
}

/** A linked reference visible to the caller, counted once even when also named by a level or view. */
export interface LinkedModelSummary {
  readonly id: string;
  readonly name: string;
  readonly format: "ifc" | "linked";
  readonly source: "host" | "model_reference";
  readonly revision?: string;
  readonly elementCount: number;
  readonly wallCount: number;
  readonly openingCount: number;
  readonly spaceCount: number;
  readonly levelCount: number;
}

/** Only inspect the caller's visible elements and the supplied linked sources. */
export function summarizeLinkedModels(
  sources: readonly LinkedSurfaceSource[],
  elements: Readonly<Record<string, BimElement>>,
): LinkedModelSummary[] {
  const levelsByRef = new Map<string, Set<string>>();
  const modelRefs = new Map<string, Omit<LinkedModelSummary, "id" | "source">>();
  function remember(id: string, storey?: string) {
    if (!modelRefs.has(id)) {
      modelRefs.set(id, { name: id, format: "ifc", elementCount: 0, wallCount: 0, openingCount: 0, spaceCount: 0, levelCount: 0 });
    }
    if (storey !== undefined) {
      let levels = levelsByRef.get(id);
      if (!levels) { levels = new Set(); levelsByRef.set(id, levels); }
      levels.add(storey);
    }
  }
  for (const el of Object.values(elements)) {
    if (!el) continue;
    if (el.kind === "level") {
      if (el.source?.referenceId) remember(el.source.referenceId, el.source.storeyId || el.id);
      if (el.linkedStoreys) {
        for (const [id, name] of Object.entries(el.linkedStoreys)) remember(id, name);
      }
    } else if (el.kind === "view" && el.props?.references) {
      for (const id of Object.keys(el.props.references)) remember(id);
    } else if ((el.kind as string) === "reference_model" || (el.kind as string) === "linked_model") {
      const rec = el as unknown as Record<string, unknown>;
      const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : typeof rec.label === "string" && rec.label.trim() ? rec.label.trim() : el.id;
      const fmt = typeof rec.format === "string" && rec.format.toLowerCase() === "ifc" ? "ifc" : "linked";
      const rev = typeof rec.revision === "string" ? rec.revision : typeof rec.revision === "number" ? String(rec.revision) : undefined;
      modelRefs.set(el.id, {
        name,
        format: fmt,
        ...(rev ? { revision: rev } : {}),
        elementCount: typeof rec.elementCount === "number" ? rec.elementCount : 0,
        wallCount: typeof rec.wallCount === "number" ? rec.wallCount : 0,
        openingCount: typeof rec.openingCount === "number" ? rec.openingCount : 0,
        spaceCount: typeof rec.spaceCount === "number" ? rec.spaceCount : 0,
        levelCount: typeof rec.levelCount === "number" ? rec.levelCount : 0,
      });
    }
  }
  const out: LinkedModelSummary[] = [];
  const seen = new Set<string>();
  for (const s of sources) {
    seen.add(s.modelId);
    let wallCount = 0;
    let openingCount = 0;
    let spaceCount = 0;
    let storeyCount = 0;
    let hasIfcClass = false;
    for (const el of s.elements) {
      const cls = el.ifcClass.toUpperCase();
      if (cls.startsWith("IFC")) hasIfcClass = true;
      const kind = el.kind.toLowerCase();
      const inferred = linkedKinds.get(cls) ?? "other";
      if (isLinkedWall(el, inferred)) wallCount++;
      else if (classifyLinkedOpening(el, inferred)) openingCount++;
      else if (isLinkedSpace(el, inferred)) spaceCount++;
      else if (kind === "level" || kind === "storey" || cls === "IFCBUILDINGSTOREY") storeyCount++;
    }
    const levelCount = Math.max(storeyCount, levelsByRef.get(s.modelId)?.size ?? 0);
    out.push({
      id: s.modelId,
      name: s.label || s.modelId,
      format: hasIfcClass || s.elements.length === 0 ? "ifc" : "linked",
      source: "host",
      ...(s.revision ? { revision: s.revision } : {}),
      elementCount: s.elements.length,
      wallCount,
      openingCount,
      spaceCount,
      levelCount,
    });
  }
  for (const [id, info] of modelRefs) {
    if (seen.has(id)) continue;
    out.push({
      id,
      ...info,
      source: "model_reference",
      levelCount: Math.max(info.levelCount, levelsByRef.get(id)?.size ?? 0),
    });
  }
  return out;
}
