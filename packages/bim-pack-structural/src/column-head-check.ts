// SPDX-License-Identifier: Apache-2.0
import {
  anchorOf, columnVerticalSpan, elementLevel, fineLengthText, hostedIds, isLiveElement, legacyFaceLevels, measureVerticalFaceContact,
  surfaceFaceKinds, unitSystemOf, type Beam, type Column, type FaceContactWitness, type ModelState,
} from "@permitzip/bim-kernel";
import { activePackSet, HOST_VOID_POINT, type RuleDef } from "@permitzip/bim-pack/runtime";
import { qty, to } from "@permitzip/bim-units";
import { acceptsUnderside, COLUMN_HEAD_CONTACT, readColumnHeadContact, type ColumnHeadContact } from "./column-head-contact";
import { sectionNameOf } from "./frame";
import { sectionById } from "./sections";

type Model = Pick<ModelState, "elements">;

/** The same inputs drive partial reads, scoped previews and indirect edits. */
function inputs(model: Model, contact: ColumnHeadContact): Map<string, string> {
  const ids = new Map([[contact.columnId, "column"], [contact.targetId, contact.targetKind]]);
  for (const id of [contact.columnId, contact.targetId]) {
    const member = model.elements[id];
    if (!isLiveElement(member)) continue;
    const placement = "placement" in member ? member.placement : undefined;
    const levelId = placement && "levelId" in placement ? placement.levelId :
      "levelId" in member ? member.levelId : elementLevel(model.elements, member)?.id;
    if (levelId) ids.set(levelId, "level");
    for (const level of legacyFaceLevels(model.elements, member) ?? []) ids.set(level.id, "level");
    if (placement && "topLevelId" in placement && placement.topLevelId) ids.set(placement.topLevelId, "level");
    if ("typeId" in member && member.typeId) ids.set(member.typeId, "element_type");
  }
  return ids;
}

function cutters(kind: string): string[] {
  return activePackSet().items(HOST_VOID_POINT).filter(row => row.hostKinds.includes(kind)).map(row => row.kind);
}

/** Drawing fallbacks can look flush even when the steel section is unknown. */
function hasKnownSection(model: Model, member: Beam | Column): boolean {
  if (member.kind === "beam") {
    if (member.classId === undefined || member.classId === "struct.beam") return true;
    if (member.classId !== "struct.beam_steel") return false;
  } else {
    if (member.classId === undefined || member.classId === "struct.column") return member.material === "concrete";
    if (member.classId !== "struct.column_steel") return false;
  }
  return sectionById(sectionNameOf(model.elements, member) ?? "") !== null;
}

function hasKnownHead(model: Model, column: Column): boolean {
  const p = column.placement;
  if (!p || (p.kind !== "point" && p.kind !== "line")) return false;
  const level = model.elements[p.levelId];
  if (level?.kind !== "level") return false;
  if (p.topLevelId) {
    const top = model.elements[p.topLevelId];
    const base = p.kind === "point" ? p.offsetMm : Math.min(p.startOffsetMm, p.endOffsetMm);
    return top?.kind === "level" && top.elevationMm + (p.topOffsetMm ?? 0) > level.elevationMm + base;
  }
  // An inferred next storey could be outside a partial model.
  return (column.height ?? 0) > 0 || (p.kind === "line" && p.endOffsetMm !== p.startOffsetMm);
}

export const COLUMN_HEAD_CONTACT_RULE: RuleDef = {
  id: COLUMN_HEAD_CONTACT, version: 1, title: "A column head misses its intended underside",
  pack: "struct", coordinationGroup: "junctions", severity: "warning", scope: "element", kinds: [COLUMN_HEAD_CONTACT],
  get reads() {
    const set = activePackSet();
    return set.memo("struct.columnHead.reads", () => {
      const targets = ["beam", ...surfaceFaceKinds(set).filter(acceptsUnderside)];
      return ["column", "level", "element_type", ...targets, ...targets.flatMap(cutters)] as NonNullable<RuleDef["reads"]>;
    });
  },
  dependencyIds(model, el) {
    const c = isLiveElement(el) && readColumnHeadContact(el);
    if (!c) return [];
    const ids = inputs(model, c);
    const kinds = cutters(c.targetKind);
    if (kinds.length) for (const id of hostedIds(model.elements, c.targetId)) {
      const cut = model.elements[id];
      if (cut && kinds.includes(cut.kind)) ids.set(id, cut.kind);
    }
    return [...ids.keys()];
  },
  partialReadIssue(model, el, scope) {
    const c = isLiveElement(el) && readColumnHeadContact(el);
    if (!c) return null;
    const target = model.elements[c.targetId];
    if (target && !scope.holdsAll("level") && legacyFaceLevels(model.elements, target)) {
      return "Set reads.levels to true to verify the legacy underside's storey.";
    }
    for (const [id, kind] of inputs(model, c)) {
      if (!model.elements[id] && !scope.holdsAll(kind)) return `Include "${id}" in reads.ids or read all of kind "${kind}" to check the column head.`;
    }
    if (cutters(c.targetKind).some(kind => !scope.holdsAll(kind))) return "Include the underside's hosted openings with reads.all.";
    return null;
  },
  run(ctx, el) {
    const c = readColumnHeadContact(el);
    if (!c || !isLiveElement(el)) return;
    const model = ctx.model;
    const post = model.elements[c.columnId], target = model.elements[c.targetId];
    const column = isLiveElement(post) && post.kind === "column" ? post : null;
    // The contact retains the column's storey even after the column is deleted.
    const level = ctx.levelNameOf(column ?? el);
    const ft = (mm: number) => to(qty("length", mm, "mm"), "ft");
    const emit = (issue: string, message: string, witness?: Pick<FaceContactWitness, "point" | "elevation"> | null) => {
      const point = witness?.point ?? column?.position ?? (target && anchorOf(target));
      const floor = ctx.elevationOfLevel(level) ?? 0;
      const markerZ = witness ? to(witness.elevation, "mm") :
        column && hasKnownHead(model, column) ? columnVerticalSpan(model.elements, column, floor).topZMm : floor;
      ctx.emit({
        rule: COLUMN_HEAD_CONTACT, severity: "warning", subject: `${c.id}/${issue}`,
        elementIds: [c.id, c.columnId, c.targetId], message,
        at: { level, x_ft: ft(point?.x ?? 0), y_ft: ft(point?.y ?? 0), z_ft: ft(markerZ) },
      });
    };
    if (!column || !isLiveElement(target) || target.kind !== c.targetKind) {
      emit("missing", `Cannot check this contact. Choose the missing ${column ? "upper member" : "column"} again.`);
      return;
    }
    if (!ctx.coexists(column.id, target.id)) {
      emit("phase", "Cannot verify contact. The column and upper member never stand together in the modeled phases.");
      return;
    }
    const kinds = cutters(c.targetKind);
    const hasCut = kinds.length && hostedIds(model.elements, target.id).some(id => {
      const cut = model.elements[id];
      return isLiveElement(cut) && kinds.includes(cut.kind);
    });
    const ready = acceptsUnderside(target.kind) && !hasCut && hasKnownHead(model, column) &&
      hasKnownSection(model, column) && (target.kind !== "beam" || hasKnownSection(model, target)) &&
      [...inputs(model, c)].every(([id, kind]) => isLiveElement(model.elements[id]) && model.elements[id]?.kind === kind);
    const result = ready ? measureVerticalFaceContact(model, column, target) : null;
    if (!result) {
      emit("unknown", "Cannot verify the column head. Check the levels, section, placement, underside outline and cuts.");
      return;
    }
    if (result.coverage !== "full") {
      emit("coverage", result.coverage === "none"
        ? "The named underside does not cover the column head. Check their positions."
        : "The named underside covers only part of the column head. Check the uncovered area.", result.uncoveredPoint);
    }
    const tolerance = to(qty("length", ctx.config.tolerance_in, "in"), "mm");
    const expected = c.clearanceMm ?? 0;
    const length = (mm: number) => fineLengthText(mm, unitSystemOf(model));
    const report = (w: FaceContactWitness, issue: string) => {
      const actual = to(w.distance, "mm");
      const measured = actual < 0 ? `Column head extends ${length(-actual)} above the underside (vertical overlap)`
        : `Column head has a vertical gap of ${length(actual)}`;
      emit(issue, `${measured}. Check the intended clearance of ${length(expected)} (tolerance ${length(tolerance)}).`, w);
    };
    if (result.low && to(result.low.distance, "mm") < expected - tolerance - 1e-6) report(result.low, "low");
    if (result.high && to(result.high.distance, "mm") > expected + tolerance + 1e-6) report(result.high, "high");
  },
};
