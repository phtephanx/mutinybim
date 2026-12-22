import { declaredConnectorDemand, isSourceNode, isSupplyDeliveryKind, lengthText, levelElevationOf, orphanedFittingReason, partOpenConnectors, parallelSupplyBalance, pipeComponent, pipeNodeId, quantityText, routingIssues, runLoadTree, runNeighbours, runOpenEnds, serviceById, unitSystemOf, type BimElement, type RunIssue } from "@permitzip/bim-kernel";
import { partPrimitives } from "../../shapes";
import { clip, feet } from "../format";
import type { RuleContext, RuleDef } from "../registry";

/**
 * Network and value checks: a duct system with no terminals (bug log #13),
 * terminals with no airflow (#12), the kernel's own routing issues named
 * near the edit (#18), values outside any plausible range (#2, #17), and a
 * part whose geometry draws nothing (#20).
 */

const MM_PER_IN = 25.4;
const MM_PER_FT = 304.8;
const TWO_MILES_MM = 2 * 5280 * MM_PER_FT;

function linkedPartIds(ctx: RuleContext, runIds: readonly string[]): string[] {
  const out = new Set<string>();
  const els = ctx.model.elements;
  for (const id of runIds) {
    const el = els[id];
    if (!el) continue;
    const refs = el.kind === "run_segment" ? [el.links.start, el.links.end] : el.kind === "run_fitting" ? el.ports.map((p) => p.link) : [];
    for (const r of refs) if (r && els[r.elementId]?.kind === "part") out.add(r.elementId);
  }
  return [...out].sort();
}

function atOf(ctx: RuleContext, el: BimElement) {
  const body = ctx.body(el.id);
  const c = body ? { x: (body.box.min.x + body.box.max.x) / 2, y: (body.box.min.y + body.box.max.y) / 2, z: body.box.min.z } : { x: 0, y: 0, z: 0 };
  return { level: ctx.levelNameOf(el), x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(c.z) };
}

export const systemRules: readonly RuleDef[] = [
  {
    id: "open-run-end",
    version: 1,
    pack: "systems",
    severity: "info",
    title: "An open duct or pipe end that has no modeled terminal",
    scope: "element",
    kinds: ["run_segment", "run_fitting"],
    run: (ctx, el) => {
      if (el.kind !== "run_segment" && el.kind !== "run_fitting") return;
      if (el.domain !== "duct" && el.domain !== "pipe") return;
      const open = runOpenEnds(ctx.model.elements, el);
      const first = open[0];
      if (!first) return;
      const which = open.map((p) => p.port).join(" and ");
      ctx.emit({
        rule: "open-run-end",
        severity: "info",
        elementIds: [el.id],
        at: { level: ctx.levelNameOf(el), x_ft: feet(first.at.x), y_ft: feet(first.at.y), z_ft: feet(first.at.z) },
        message: clip(`${ctx.name(el.id)}: ${which} ${open.length === 1 ? "is" : "are"} open. Check whether to connect, cap, or leave open as designed.`),
      });
    },
  },
  {
    id: "open-part-connector",
    version: 1,
    pack: "process",
    severity: "warning",
    title: "A placed part with an unconnected MEP connector",
    scope: "element",
    kinds: ["part"],
    reads: ["part_type"],
    run: (ctx, el) => {
      if (el.kind !== "part") return;
      const open = partOpenConnectors(ctx.model.elements, el, { domains: ["duct", "pipe", "electrical"], includeIntentional: false });
      const first = open[0];
      if (!first) return;
      const ports = open.map((o) => o.port).join(", ");
      const domains = [...new Set(open.map((o) => o.domain))].join(", ");
      ctx.emit({
        rule: "open-part-connector",
        severity: "warning",
        elementIds: [el.id],
        at: { level: ctx.levelNameOf(el), x_ft: feet(first.at.x), y_ft: feet(first.at.y), z_ft: feet(first.at.z) },
        message: clip(`${ctx.name(el.id)}: free connector${open.length === 1 ? "" : "s"} ${ports} (${domains}). Connect ${open.length === 1 ? "it" : "them"} or mark connectorDispositions as open_as_designed.`),
        fix: { tool: "bim_run_script", hint: "connect open ports or set connectorDispositions to open_as_designed" },
      });
    },
  },
  {
    id: "orphaned-fitting",
    version: 1,
    pack: "systems",
    severity: "warning",
    title: "A fitting left with no live run or a dead branch takeoff on a trunk",
    scope: "element",
    kinds: ["run_fitting"],
    run: (ctx, el) => {
      if (el.kind !== "run_fitting") return;
      const reason = orphanedFittingReason(ctx.model.elements, el);
      if (!reason) return;
      const { x, y, z } = el.position;
      const name = ctx.name(el.id);
      const message =
        reason === "dead_branch_takeoff"
          ? `${name} sits on trunk ${el.host?.segmentId ?? ""} with no branch connected. Remove the dead takeoff or route a branch off it.`
          : reason === "fitting_only_island"
            ? `${name} connects only to other fittings with no run segment, part, or load point. Delete the abandoned fitting cluster.`
            : `${name} has zero connected runs or parts and is floating in space. Delete the orphaned fitting.`;
      ctx.emit({
        rule: "orphaned-fitting",
        severity: "warning",
        elementIds: [el.id],
        at: { level: ctx.levelNameOf(el), x_ft: feet(x), y_ft: feet(y), z_ft: feet(z + levelElevationOf(ctx.model.elements, el.levelId)) },
        message: clip(message),
        fix: { tool: "delete_elements", hint: "delete the orphaned fitting or use routes.removeBranch / routes.deleteRun" },
      });
    },
  },
  {
    id: "system-without-terminals",
    version: 1,
    pack: "systems",
    severity: "warning",
    title: "A duct system with equipment but no terminals (its CFM and pressure aren't meaningful)",
    scope: "system",
    kinds: ["mep_system"],
    run: (ctx, el) => {
      if (el.kind !== "mep_system" || el.domain !== "duct") return;
      const runs = ctx.systemMembers(el.id);
      if (runs.length === 0) return;
      const parts = linkedPartIds(ctx, runs);
      const categories = parts.map((id) => {
        const p = ctx.model.elements[id];
        const t = p?.kind === "part" ? ctx.model.elements[p.typeId] : undefined;
        return t?.kind === "part_type" ? t.definition.category : null;
      });
      if (!categories.includes("mechanical_equipment") || categories.includes("air_terminal")) return;
      const equipment = parts.filter((_, i) => categories[i] === "mechanical_equipment");
      const first = runs[0] as string;
      const firstEl = ctx.model.elements[first];
      ctx.emit({
        rule: "system-without-terminals",
        severity: "warning",
        elementIds: [el.id, ...equipment],
        at: firstEl ? atOf(ctx, firstEl) : { level: "", x_ft: 0, y_ft: 0, z_ft: 0 },
        message: clip(`${el.name} serves ${equipment.map((id) => ctx.name(id)).join(", ")} but reaches no air terminals; its CFM and pressure aren't meaningful`),
        fix: { tool: "bim_route_run", hint: `route ${el.name} on to its diffusers or grilles` },
      });
    },
  },
  {
    id: "parallel-supply-flow",
    version: 1,
    pack: "systems",
    severity: "warning",
    title: "Stored pipe flow counts from one source on a shared supply header",
    scope: "system",
    kinds: ["mep_system"],
    partialModelReadIssue(_model, scope) {
      const missing = ["level", "mep_system", "run_segment", "run_fitting", "part", "part_type", "load_point", "service_catalog"].filter(kind => !scope.holdsAll(kind));
      return missing.length ? `To check parallel supplies, include ${missing.join(", ")} in reads.kinds or set reads.all to true.` : null;
    },
    run(ctx, el) {
      if (el.kind !== "mep_system" || el.domain !== "pipe" || !isSupplyDeliveryKind(el.systemKind) || serviceById(el.systemKind)?.regime !== "pressure") return;
      const { elements } = ctx.model;
      // A system may contain independent networks. Only walk components carrying demand, once each.
      const seen = new Set<string>();
      for (const id of ctx.systemMembers(el.id)) {
        const segment = elements[id];
        if (seen.has(id) || segment?.kind !== "run_segment" || !(segment.flow > 0)) continue;
        const nodes = pipeComponent(elements, id);
        for (const node of nodes) seen.add(node);
        const sources = nodes.filter(node => isSourceNode(elements, node));
        const first = sources[0];
        if (sources.length < 2 || !first) continue;
        const { demand, complete, peaks } = parallelSupplyBalance(elements, runLoadTree(elements, first));
        if (peaks && [...peaks].every(([node, peak]) => {
          const run = elements[node];
          return run?.kind === "run_segment" && run.flow === Math.round(Math.abs(peak) * 1000) / 1000;
        })) continue;
        const unit = serviceById(el.systemKind)?.flowUnit;
        const total = unit === "GPM" && Number.isFinite(demand)
          ? `${complete ? "" : "Known loads: "}${quantityText(ctx.model, "flow_liquid", demand, "gpm")} connected. ` : "";
        const legs = sources.flatMap(node => runNeighbours(elements, node)).filter(node => {
          const leg = elements[node];
          return leg?.kind === "run_segment" || leg?.kind === "run_fitting";
        });
        ctx.emit({
          rule: "parallel-supply-flow",
          severity: "warning",
          elementIds: [el.id, ...sources.map(pipeNodeId), ...legs],
          at: atOf(ctx, elements[legs[0] ?? ""] ?? segment),
          message: peaks
            ? `${total}Stored flows differ from the source designs. Recalculate the run before sizing.`
            : `${total}Stored flows count from one source by ID. Verify the split before sizing the supply legs.`,
        });
      }
    },
  },
  {
    id: "zero-flow-terminal",
    version: 2,
    pack: "systems",
    severity: "warning",
    title: "An air terminal with no airflow",
    scope: "element",
    kinds: ["part"],
    run: (ctx, el) => {
      if (el.kind !== "part") return;
      const type = ctx.model.elements[el.typeId];
      if (type?.kind !== "part_type" || type.definition.category !== "air_terminal") return;
      // Use routing's precedence, including an explicit zero and pack-provided design airflow.
      const connectors = type.definition.connectors.filter((c) => c.domain === "duct");
      try {
        if (connectors.length === 0 || connectors.some((c) => (declaredConnectorDemand(ctx.model.elements, el, c.id) ?? 0) > 0)) return;
      } catch (err) {
        console.error("[bim-lint] a terminal's connectors could not be resolved", { partId: el.id, err });
        return;
      }
      const name = ctx.name(el.id);
      ctx.emit({ rule: "zero-flow-terminal", severity: "warning", elementIds: [el.id], at: atOf(ctx, el), message: clip(`${name} has ${quantityText(ctx.model, "flow_air", 0, "cfm")}`), fix: { tool: "bim_set_terminal_airflow", hint: `give ${name} its design airflow` } });
    },
  },
  {
    id: "open-validation-issue",
    version: 1,
    pack: "systems",
    severity: "warning",
    title: "An open validation issue near the edit (it can block later saves that touch it)",
    scope: "element",
    kinds: ["run_segment", "run_fitting", "part"],
    run: (ctx, el) => {
      const issues: RunIssue[] = [];
      routingIssues(ctx.model.elements, el, ctx.model.settings, issues);
      for (const issue of issues) {
        const ids = issue.elementIds.filter((id) => ctx.model.elements[id] !== undefined);
        ctx.emit({
          rule: "open-validation-issue",
          severity: "warning",
          elementIds: ids.length > 0 ? ids : [el.id],
          at: atOf(ctx, el),
          message: clip(`Open issue: ${issue.message}`),
          fix: { tool: "bim_validation_issues", hint: "fix this before editing what it touches" },
        });
      }
    },
  },
  {
    id: "unit-sanity",
    version: 1,
    pack: "systems",
    severity: "warning",
    title: "A value outside any plausible range for its kind (often a unit mix-up)",
    scope: "element",
    kinds: ["run_segment", "part", "view"],
    run: (ctx, el) => {
      const units = unitSystemOf(ctx.model);
      const emit = (message: string, hint: string, tool: string) => ctx.emit({ rule: "unit-sanity", severity: "warning", elementIds: [el.id], at: atOf(ctx, el), message: clip(message), fix: { tool, hint } });
      if (el.kind === "run_segment" && el.domain === "duct" && (el.size.shape === "rect" || el.size.shape === "oval" || el.size.shape === "round")) {
        const w = el.size.shape === "round" ? el.size.diameter : el.size.width;
        const h = el.size.shape === "round" ? el.size.diameter : el.size.height;
        if (Math.max(w, h) > 120 * MM_PER_IN) emit(`${ctx.name(el.id)} is ${Math.round(Math.max(w, h) / MM_PER_IN)} in. across, more than any duct (inches vs mm?)`, "check the size units", "bim_resize_run");
      }
      if (el.kind === "run_segment") {
        const l = Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y, el.end.z - el.start.z);
        if (l > TWO_MILES_MM) emit(`${ctx.name(el.id)} is ${lengthText(l, units)} long (feet vs mm?)`, "check the points' units", "bim_drag_run");
      }
      if (el.kind === "part" && (el.offsetMm > 1000 * MM_PER_FT || el.offsetMm < -200 * MM_PER_FT)) {
        emit(`${ctx.name(el.id)} sits ${lengthText(el.offsetMm, units)} from its level (feet vs mm?)`, "check the height's units", "bim_set_parameters");
      }
      if (el.kind === "view" && !el.deleted && el.viewType !== "schedule" && el.viewType !== "three_d") {
        const w = el.cropMax.x - el.cropMin.x;
        const h = el.cropMax.y - el.cropMin.y;
        if (Math.min(w, h) < MM_PER_FT || Math.max(w, h) > TWO_MILES_MM) {
          emit(`View ${el.name}'s crop is ${lengthText(w, units)} x ${lengthText(h, units)} (crops are in mm in batch edits)`, "set the crop in feet with bim_set_view_crop", "bim_preview_views_sheets_edit");
        } else if (ctx.previous) {
          const before = ctx.previous.elements[el.id];
          if (before?.kind === "view") {
            const size = Math.max(before.cropMax.x - before.cropMin.x, before.cropMax.y - before.cropMin.y, 1);
            const moved = Math.hypot(el.cropMin.x - before.cropMin.x, el.cropMin.y - before.cropMin.y);
            if (moved > 100 * size) emit(`View ${el.name}'s crop moved ${lengthText(moved, units)}, 100x its size (unit mix-up?)`, "check the crop's units", "bim_preview_views_sheets_edit");
          }
        }
      }
    },
  },
  {
    id: "part-draws-nothing",
    version: 1,
    pack: "systems",
    severity: "error",
    title: "A part whose geometry doesn't resolve or draws nothing in 3D and print",
    scope: "element",
    kinds: ["part"],
    run: (ctx, el) => {
      if (el.kind !== "part") return;
      const type = ctx.model.elements[el.typeId];
      if (type?.kind !== "part_type") return;
      const name = ctx.name(el.id);
      const resolved = partPrimitives(type, el);
      if ("error" in resolved) {
        ctx.emit({ rule: "part-draws-nothing", severity: "error", elementIds: [el.id], at: atOf(ctx, el), message: clip(`${name} draws nothing: its geometry doesn't resolve (${resolved.error})`), fix: { tool: "bim_check_part_definition", hint: "check every size row of its part type" } });
        return;
      }
      const solid = resolved.prims.some((p) => (p.kind === "box" ? p.size.every((v) => v > 0) : p.kind === "cylinder" ? p.radius > 0 && p.height > 0 : p.kind === "lying_extrusion" ? p.section.length >= 3 && p.length > 0 : p.profile.length >= 3 && p.height > 0));
      if (solid) return;
      const symbol = type.definition.symbol.length > 0;
      ctx.emit({
        rule: "part-draws-nothing",
        severity: symbol ? "warning" : "error",
        elementIds: [el.id],
        at: atOf(ctx, el),
        message: clip(symbol ? `${name} has a plan symbol but no solid: it draws nothing in 3D, sections or clash checks` : `${name} draws nothing: its part type has no solid and no plan symbol`),
        fix: { tool: "bim_check_part_definition", hint: "give its part type a solid (features or geometry)" },
      });
    },
  },
];
