// SPDX-License-Identifier: Apache-2.0
/**
 * Footings that follow their columns and grid lines, with dimensions that follow the footings.
 *
 * A footing is placed by an anchor, kept apart from what it supports:
 *
 * - `building.anchor` says what a footing's position follows (a column, a grid
 *   intersection, or nothing), plus an eccentric offset. Move the column or a
 *   grid line and the footing goes with it, in the same edit, so one undo
 *   puts both back. Deleting what it follows leaves it where it was, marked
 *   detached. Dragging it by hand keeps the anchor and becomes its offset.
 * - `building.supports` records what a footing is built to carry (any
 *   element id, imported ones too). It moves nothing and derives no load.
 *   A combined footing lists both columns and is anchored `free`, so it does
 *   not chase one of them.
 *
 * This script draws four grid lines, two columns and three footings (one under
 * a column with an 18 in. eccentric offset toward a property line, one at a
 * grid intersection, one combined footing under both columns), moves a column
 * and a grid line to show them follow, and dimensions grid FA-1 to the first
 * footing's centre and the footing's own sides on a plan.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- foundation-anchors`.
 */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Show which footings follow a column or grid and which supports stay fixed in a sample foundation plan." },
  // building.foundationsOf and anchoredTo read every footing, so read the whole model.
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const l1 = ctx.model.levels().find((l) => l.kind === "level" && l.name === "Level 1")?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // Grid lines FA-1 and FA-2 (north-south, 24 ft apart) and FA-A and FA-B (east-west, 20 ft apart).
    const g1 = building.grid(ctx, { level: l1, label: "FA-1", from: { x: ft(0), y: ft(-6) }, to: { x: ft(0), y: ft(26) } });
    const g2 = building.grid(ctx, { level: l1, label: "FA-2", from: { x: ft(24), y: ft(-6) }, to: { x: ft(24), y: ft(26) } });
    const gA = building.grid(ctx, { level: l1, label: "FA-A", from: { x: ft(-6), y: ft(0) }, to: { x: ft(30), y: ft(0) } });
    const gB = building.grid(ctx, { level: l1, label: "FA-B", from: { x: ft(-6), y: ft(20) }, to: { x: ft(30), y: ft(20) } });

    // Columns at FA-1/FA-A and FA-2/FA-A, found from the grid lines, not typed in.
    const c1 = building.column(ctx, { level: l1, at: building.gridIntersection(ctx, g1, gA), width: inch(16), depth: inch(16), height: ft(12), mark: "FA-C1" });
    const c2 = building.column(ctx, { level: l1, at: building.gridIntersection(ctx, g2, gA), width: inch(16), depth: inch(16), height: ft(12), mark: "FA-C2" });

    // FA-F1: under FA-C1, 18 in. toward grid FA-1's west property line (an eccentric footing). Its offset stays when FA-C1 moves.
    const f1 = building.footing(ctx, { level: l1, at: building.gridIntersection(ctx, g1, gA), width: ft(5), depth: ft(5), thickness: inch(18), mark: "FA-F1" });
    building.anchor(ctx, f1, { kind: "element", id: c1, dx: inch(-18) });
    building.supports(ctx, f1, [c1]);

    // FA-F3: where grid FA-2 crosses grid FA-B. No column yet; the footing sits on the grid and follows it.
    const f3 = building.footing(ctx, { level: l1, at: building.gridIntersection(ctx, g2, gB), width: ft(4), depth: ft(4), thickness: inch(16), mark: "FA-F3" });
    building.anchor(ctx, f3, { kind: "grid_intersection", grids: [g2, gB] });

    // FA-CF: one combined footing under FA-C1 and FA-C2. It supports both and is anchored to neither: it stays where it is drawn.
    const cf = building.footing(ctx, { level: l1, at: { x: ft(12), y: ft(-8) }, width: ft(30), depth: ft(4), thickness: inch(24), mark: "FA-CF" });
    building.supports(ctx, cf, [c1, c2]);
    building.anchor(ctx, cf, { kind: "free" });

    // Move FA-C1 and then grid FA-B. FA-F1 and FA-F3 follow; FA-CF does not.
    ctx.edit({ type: "set_element_placement", elementId: c1, placement: { kind: "point", levelId: l1, position: { x: 600, y: 300 }, offsetMm: 0, rotationDeg: 0 } });
    ctx.edit({ type: "set_element_placement", elementId: gB, placement: { kind: "line", levelId: l1, start: { x: -1829, y: 6401 }, end: { x: 9144, y: 6401 }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" } });

    // Dimensions keep the element and the point on it, not a number: grid FA-1 to FA-F1's centre across the grid, and FA-F1's width.
    const plan = documents.planView(ctx, { level: l1, name: "Sample Foundation Plan", scale: 96, discipline: "structure" });
    documents.dimension(ctx, {
      view: plan, from: { x: ft(0), y: ft(-4) }, to: { x: ft(-1.5), y: ft(-4) }, kind: "linear", direction: "horizontal", offset: units.mm(-14),
      refs: [{ elementId: g1, anchor: "start" }, { elementId: f1, anchor: "center" }],
    });
    documents.dimension(ctx, {
      view: plan, from: { x: ft(0), y: ft(3) }, to: { x: ft(5), y: ft(3) }, kind: "linear", direction: "horizontal", offset: units.mm(10),
      refs: [{ elementId: f1, anchor: "edge_minx" }, { elementId: f1, anchor: "edge_maxx" }],
    });

    ctx.report("Footings", {
      f1: building.anchorStatus(ctx, f1),
      f3: building.anchorStatus(ctx, f3),
      combined: { status: building.anchorStatus(ctx, cf).state, supports: building.supportedBy(ctx, cf).supports },
      footingsUnder: { c1: building.foundationsOf(ctx, c1), c2: building.foundationsOf(ctx, c2) },
      followingC1: building.anchoredTo(ctx, c1),
    });
    ctx.label("Footings FA-F1 and FA-F3 followed the column and grid line that moved; the combined footing FA-CF stayed put");
  },
});
