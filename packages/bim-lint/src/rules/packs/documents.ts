import {
  annotation3dState,
  buildSheetSceneFor,
  documentIndex,
  evaluateSchedule,
  linkedDetailStaleness,
  normalizeLevelName,
  planHasModelLinework,
  scheduleEmptyRow,
  sheetPaper,
  sheetProof,
  view3dShows,
  viewLevelNames,
  type BimElement,
  type ModelState,
  type Sheet,
  type ViewElement,
  type Viewport,
} from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { p3 } from "../../geometry/convex";
import { clip } from "../format";
import { emitNotChecked } from "../not-checked";
import { elementName } from "../../shapes";
import type { RuleDef } from "../registry";

/**
 * Drawing and sheet checks: what prints must be the project's real data and
 * show something (bug log #1, #6, #7, #10), viewports stay on the paper, and
 * an agent doesn't quietly change a person's own working view.
 */

const SAME_FLOOR_MM = 5;
const VIEW_HEIGHT_MM = 4000;
const MM_PER_FT = 304.8;

const noAt = (level = "") => ({ level, x_ft: 0, y_ft: 0, z_ft: 0 });

function isPlan(v: ViewElement): boolean {
  return v.viewType === "floor_plan" || v.viewType === "ceiling_plan";
}

/** Linked storeys named like the view's level (exact, normalised) or at its elevation. */
function storeyMatches(storeys: ReadonlyArray<{ name: string; elevationMm: number }>, level: string, elevationMm: number | undefined): boolean {
  const want = normalizeLevelName(level);
  return storeys.some((s) => s.name === level || normalizeLevelName(s.name) === want || (elevationMm !== undefined && Math.abs(s.elevationMm - elevationMm) < SAME_FLOOR_MM));
}

function sheetTexts(model: ModelState, sheet: Sheet, projectName: string): string[] {
  // The title block alone: a model holding only the sheet draws its border, title block and nothing else.
  const scene = buildSheetSceneFor({ ...model, elements: { [sheet.id]: sheet } }, sheet.id, { projectName });
  const printed = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text.toUpperCase().trim()] : []));
  // A value wrapped onto two lines still prints whole; one cut short with "…" does not (Print Proof names it).
  for (const fit of scene.titleBlockFits ?? []) if (fit.fits && fit.lines.length > 1) printed.push(fit.text.toUpperCase().trim());
  return printed;
}

export const documentRules: readonly RuleDef[] = [
  {
    id: "level-name-mismatch",
    version: 1,
    pack: "documents",
    severity: "warning",
    title: "A plan's level matches no level in a linked model it shows",
    scope: "document",
    kinds: ["view"],
    available: (ctx) => (ctx.linked.some((m) => m.storeys.length > 0) ? null : "No linked model with levels"),
    run: (ctx, el) => {
      if (el.kind !== "view" || el.deleted || !isPlan(el)) return;
      const level = el.props?.level;
      if (!level) return;
      for (const m of ctx.linked) {
        if (m.storeys.length === 0 || storeyMatches(m.storeys, level, el.props?.levelElevationMm)) continue;
        const near = m.storeys.map((s) => s.name).slice(0, 6).join(", ");
        ctx.emit({
          rule: "level-name-mismatch",
          severity: "warning",
          elementIds: [el.id],
          linked: [{ modelId: m.modelId, globalId: `storeys:${m.modelId}`, name: m.label, ifcClass: "IFCBUILDINGSTOREY" }],
          at: noAt(level),
          message: clip(`View ${el.name}'s level ${level} matches no level in ${m.label} (it has ${near || "none"}), so it shows none of it`),
          fix: { tool: "bim_sync_linked_levels", hint: `rename the level to match ${m.label}, or sync levels` },
        });
      }
    },
  },
  {
    id: "view-shows-nothing",
    version: 2,
    pack: "documents",
    severity: "warning",
    title: "A plan whose crop holds no model or linked content",
    scope: "document",
    kinds: ["view"],
    run: (ctx, el) => {
      if (el.kind !== "view" || el.deleted || !isPlan(el) || el.props?.cropView === false) return;
      const level = el.props?.level;
      const names = level ? viewLevelNames(ctx.model, level, el.props?.levelElevationMm) : null;
      const wanted = names ? new Set([...names].map(normalizeLevelName)) : null;
      const floor = level ? (ctx.elevationOfLevel(level) ?? el.props?.levelElevationMm ?? null) : null;
      const box = {
        min: p3(el.cropMin.x, el.cropMin.y, floor === null ? -1e9 : floor - 1000),
        max: p3(el.cropMax.x, el.cropMax.y, floor === null ? 1e9 : floor + VIEW_HEIGHT_MM),
      };
      const any = ctx.bodiesNear(box).some((b) => {
        if (b.elementId) {
          const e = ctx.model.elements[b.elementId];
          return !wanted || (e !== undefined && wanted.has(normalizeLevelName(ctx.levelNameOf(e))));
        }
        return ctx.config.include_linked;
      });
      // Keep the spatial query as the fast path. Members without clash bodies can still print.
      if (any || planHasModelLinework(ctx.model, el, (e) => !ctx.body(e.id))) return;
      ctx.emit({
        rule: "view-shows-nothing",
        severity: "warning",
        elementIds: [el.id],
        at: { level: level ?? "", x_ft: Math.round(((el.cropMin.x + el.cropMax.x) / 2 / MM_PER_FT) * 10) / 10, y_ft: Math.round(((el.cropMin.y + el.cropMax.y) / 2 / MM_PER_FT) * 10) / 10, z_ft: 0 },
        message: clip(`View ${el.name} shows nothing: no model or linked content inside its crop${level ? ` on ${level}` : ""} (wrong crop or level name?)`),
        fix: { tool: "bim_preview_views_sheets_edit", hint: "fit the crop to the content, or check the level name" },
      });
    },
  },
  {
    id: "empty-schedule-on-sheet",
    version: 1,
    pack: "documents",
    severity: "warning",
    title: "A schedule placed on a sheet with no rows, or one that couldn't be checked",
    scope: "document",
    kinds: ["view"],
    // Forms print their template regardless of row count. A placed schedule with a
    // missing definition, on the other hand, needs a visible failure.
    documentTarget: (model, el) => el.kind === "view" && !el.deleted && el.viewType === "schedule"
      && !el.props?.formSchedule && el.props?.scheduleV2?.presentation?.kind !== "form"
      && documentIndex(model).viewportByView.has(el.id),
    run: (ctx, el) => {
      if (el.kind !== "view") return;
      let placeholder: string | null;
      try {
        const v2 = el.props?.scheduleV2;
        const v1 = el.props?.schedule;
        if (v2) {
          if (v2.presentation?.kind !== "list") throw new Error("Missing list presentation");
          if (openScheduleWithFallback(ctx.model, v2, { viewId: el.id, revision: Number(ctx.model.revision) }).rows().rowKeys.length) return;
          placeholder = scheduleEmptyRow(v2.display.emptyText);
        } else {
          if (!v1) throw new Error("Missing schedule definition");
          if (evaluateSchedule(ctx.model, v1).rows.length) return;
          placeholder = scheduleEmptyRow(v1.emptyText);
        }
      } catch (err) {
        console.error("[bim-lint] a schedule could not be evaluated", { viewId: el.id, err });
        emitNotChecked(ctx, "empty-schedule-on-sheet", el.id, `Schedule ${clip(el.name || el.id, 60)} not checked for rows`, err);
        return;
      }
      ctx.emit({ rule: "empty-schedule-on-sheet", severity: "warning", elementIds: [el.id], at: noAt(), message: clip(`Schedule ${el.name} is on a sheet with no rows (it prints ${placeholder ?? "headings only"})`), fix: { tool: "bim_schedule_define", hint: "check its category and filters, or take it off the sheet" } });
    },
  },
  {
    id: "title-field-not-printing",
    version: 1,
    pack: "documents",
    severity: "warning",
    title: "A sheet field is set but the title block doesn't print it, or it prints the model id, or the title block couldn't be checked",
    scope: "document",
    kinds: ["sheet"],
    run: (ctx, el) => {
      if (el.kind !== "sheet" || el.deleted) return;
      const fields = el.props?.fields ?? {};
      const set = Object.entries(fields).filter(([, v]) => typeof v === "string" && v.trim() !== "");
      const projectName = ctx.projectName ?? ctx.model.modelId;
      let texts: string[];
      try {
        texts = sheetTexts(ctx.model, el, projectName);
      } catch (err) {
        console.error("[bim-lint] a sheet's title block could not be drawn", { sheetId: el.id, err });
        emitNotChecked(ctx, "title-field-not-printing", el.id, `Sheet ${clip(el.number || el.id, 60)}'s title block not checked`, err);
        return;
      }
      const printed = (v: string) => texts.some((t) => t.includes(v.toUpperCase().trim()));
      const missing = set.filter(([, v]) => !printed(v)).map(([k]) => k);
      const showsModelId = ctx.model.modelId.length > 0 && texts.includes(ctx.model.modelId.toUpperCase());
      if (missing.length === 0 && !showsModelId) return;
      // #716: the built-in block marks fields it had no room for ("+2 FIELDS NOT SHOWN"); those need room, not a value.
      const noRoom = missing.length > 0 && texts.some((t) => /^\+\d+ FIELDS? NOT SHOWN$/.test(t));
      const names = `${missing.slice(0, 4).join(", ")}${missing.length > 4 ? ` and ${missing.length - 4} more` : ""}`;
      const what = [missing.length > 0 ? (noRoom ? `${names} set but no room to print above the revision table` : `${names} set but not printed`) : "", showsModelId ? `prints the model id ${ctx.model.modelId}` : ""].filter(Boolean).join("; ");
      const hint = noRoom ? "use larger paper or a title block with more field rows, or clear fields the sheet doesn't need" : "set the field the title block prints (project_name, project_number)";
      ctx.emit({ rule: "title-field-not-printing", severity: "warning", elementIds: [el.id], at: noAt(), message: clip(`Sheet ${el.number}'s title block: ${what}`), fix: { tool: "bim_set_sheet_properties", hint } });
    },
  },
  {
    id: "viewport-off-sheet",
    version: 1,
    pack: "documents",
    severity: "warning",
    title: "A viewport outside the paper, or two viewports overlapping",
    scope: "document",
    kinds: ["sheet"],
    run: (ctx, el) => {
      if (el.kind !== "sheet" || el.deleted) return;
      const paper = sheetPaper(el);
      const vps = (documentIndex(ctx.model).viewportsBySheet.get(el.id) ?? []).filter((v) => !v.deleted);
      const rect = (v: Viewport) => ({ x0: v.center.x - v.size.x / 2, y0: v.center.y - v.size.y / 2, x1: v.center.x + v.size.x / 2, y1: v.center.y + v.size.y / 2 });
      const viewName = (v: Viewport) => {
        const view = ctx.model.elements[v.viewId];
        return view?.kind === "view" ? view.name : v.viewId;
      };
      for (const v of vps) {
        const r = rect(v);
        if (r.x0 < -1 || r.y0 < -1 || r.x1 > paper.x + 1 || r.y1 > paper.y + 1) {
          ctx.emit({ rule: "viewport-off-sheet", severity: "warning", elementIds: [el.id, v.id], at: noAt(), message: clip(`${viewName(v)} hangs off sheet ${el.number}'s paper`), fix: { tool: "bim_edit_viewport", hint: "move or crop it onto the sheet" } });
        }
      }
      for (let i = 0; i < vps.length; i++) {
        for (let j = i + 1; j < vps.length; j++) {
          const a = rect(vps[i] as Viewport);
          const b = rect(vps[j] as Viewport);
          const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
          const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
          if (ox > 1 && oy > 1) {
            ctx.emit({ rule: "viewport-off-sheet", severity: "warning", elementIds: [el.id, (vps[i] as Viewport).id, (vps[j] as Viewport).id], at: noAt(), message: clip(`${viewName(vps[i] as Viewport)} and ${viewName(vps[j] as Viewport)} overlap on sheet ${el.number}`), fix: { tool: "bim_auto_layout_sheet", hint: "lay the sheet out again" } });
          }
        }
      }
    },
  },
  {
    id: "labels-collide-on-sheet",
    version: 1,
    pack: "documents",
    severity: "warning",
    title: "Printed labels on a sheet land on top of each other, or the sheet couldn't be checked",
    scope: "document",
    kinds: ["sheet"],
    run: (ctx, el) => {
      if (el.kind !== "sheet" || el.deleted) return;
      let proof: ReturnType<typeof sheetProof>;
      try {
        proof = sheetProof(ctx.model, el.id, { projectName: ctx.projectName ?? ctx.model.modelId, labelsOnly: true });
      } catch (err) {
        console.error("[bim-lint] a sheet could not be proofed for label collisions", { sheetId: el.id, err });
        emitNotChecked(ctx, "labels-collide-on-sheet", el.id, `Sheet ${clip(el.number || el.id, 60)} not checked for label collisions`, err);
        return;
      }
      const hits = proof.findings.filter((f) => f.kind === "collision");
      if (hits.length === 0) return;
      // Readable cases first: a dense view (a site plan at small scale) collides everywhere.
      const shown = [...hits.filter((f) => !f.dense), ...hits.filter((f) => f.dense)];
      const dense = proof.views.filter((v) => v.dense).map((v) => v.viewId);
      const first = shown.slice(0, 2).map((f) => `${f.message.replace(/^estimated boxes of /, "").replace(/ collide:.*$/, "")} at ${Math.round(f.at.x)}, ${Math.round(f.at.y)} mm`);
      const ids = [...new Set([el.id, ...shown.flatMap((f) => f.ids)])].slice(0, 12);
      ctx.emit({
        rule: "labels-collide-on-sheet",
        severity: "warning",
        elementIds: ids,
        at: noAt(),
        message: clip(`Sheet ${el.number}: ${proof.crowdedLabels} labels in ${hits.length} collisions (estimated text boxes)${dense.length > 0 ? `, ${dense.length} dense view${dense.length === 1 ? "" : "s"} (${dense.join(", ")})` : ""}; ${first.join("; ")}`),
        fix: { tool: "bim_run_script", hint: "move the tags apart, or place the view at a larger scale" },
      });
    },
  },
  {
    id: "edited-operator-view",
    version: 1,
    pack: "documents",
    severity: "warning",
    title: "The agent changed a person's own working view",
    scope: "edit",
    kinds: ["view"],
    run: (ctx, el: BimElement) => {
      if (!ctx.editedByAgent || el.kind !== "view") return;
      const personal = el.props?.workingFor !== undefined || /^\{3D - .+\}$/.test(el.name);
      if (!personal) return;
      ctx.emit({ rule: "edited-operator-view", severity: "warning", elementIds: [el.id], at: noAt(), message: clip(`The agent changed ${el.name}, a person's own working view; make a new view instead`), fix: { tool: "bim_duplicate_view", hint: "duplicate it and edit the copy" } });
    },
  },
  {
    id: "linked-detail-stale",
    version: 1,
    pack: "documents",
    severity: "warning",
    title: "A drafting or detail view whose linked elements or systems changed or were deleted",
    scope: "document",
    kinds: ["view"],
    run: (ctx, el: BimElement) => {
      if (el.kind !== "view") return;
      const stale = linkedDetailStaleness(ctx.model, el, { changedIds: ctx.changed, previous: ctx.previous });
      if (!stale) return;
      ctx.emit({
        rule: "linked-detail-stale",
        severity: "warning",
        elementIds: [...stale.elementIds],
        at: noAt(),
        message: clip(stale.message),
        fix: { tool: "bim_run_script", hint: "review the linked detail and update lastReviewedRevision once verified" },
      });
    },
  },
  {
    id: "annotation-lost-anchor",
    version: 1,
    pack: "documents",
    severity: "warning",
    title: "A note, tag or dimension on a 3D view whose element was deleted or is not drawn there, or a dimension that no longer reads true",
    scope: "document",
    kinds: ["view"],
    run: (ctx, el: BimElement) => {
      if (el.kind !== "view" || el.deleted || el.viewType !== "three_d" || !el.props?.camera3d) return;
      const items = (documentIndex(ctx.model).itemsByOwner.get(el.id) ?? []).filter((it) => !it.deleted);
      if (items.length === 0) return;
      const shows = view3dShows(ctx.model, el);
      const what = (shape: string) => (shape === "text" ? "note" : shape);
      const named = (ids: readonly string[]) =>
        ids
          .map((id) => {
            const e = ctx.model.elements[id];
            return e ? elementName(ctx.model.elements, e) || id : id;
          })
          .join(", ");
      for (const item of items) {
        const state = annotation3dState(ctx.model, el, item, shows);
        if (state.state === "ok") continue;
        const why =
          state.state === "orphaned"
            ? `${named(state.elementIds)}, which it points at, was deleted`
            : state.state === "hidden"
              ? `the view does not draw ${named(state.elementIds)}, which it points at`
              : "it no longer reads true there (perspective, or it runs at the viewer)";
        ctx.emit({
          rule: "annotation-lost-anchor",
          severity: "warning",
          elementIds: [item.id, el.id, ...(state.state === "hidden" ? state.elementIds : [])],
          at: noAt(),
          message: clip(`A ${what(item.shape)} on 3D view ${el.name} does not print: ${why}`),
          fix: { tool: "bim_run_script", hint: state.state === "hidden" ? "show the element in the view (it may be hidden, filtered out or outside the crop box), or delete the annotation" : "delete the annotation, or add it again on what replaced the element" },
        });
      }
    },
  },
];
