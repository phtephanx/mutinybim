// SPDX-License-Identifier: Apache-2.0
/**
 * Fit a supply air schematic to its sheet.
 *
 * One rooftop unit drops into a two-outlet fitting. East, the main steps
 * down every 10 ft with a round tap, a volume damper and a diffuser at each
 * step, and ends in a cap. West, a short capped trunk (13 7/8 in wide) has a
 * capped sub-trunk feeding two more diffusers.
 *
 * Demonstrates, on `documents.diagram({ kind: "air_schematic" })`:
 * - `maxWidthMm`: the stations tighten until the drawing fits (size over
 *   airflow), then the line wraps onto rows joined by lettered marks;
 *   `compact: true` asks for the tight spacing outright;
 * - `sheetCount` / `sheetIndex` (and `sheetNumbers`): one sheet of the
 *   drawing split across sheets, with "CONT. ON SHEET" / "CONT. FROM SHEET";
 * - `hints.title` over the drawing and `hints.notes` under it, numbered;
 * - `hints.roots`: only the trees of the units (or duct systems) named;
 * - `documents.printedSize` reporting the fitted size, which places it (the
 *   printed frame is the drawing plus an 8 mm margin on every side).
 *
 * Each damper and the two-outlet fitting is one station with one mark. A
 * capped end is a bar across the line with no airflow, and is never the
 * critical end. A size the sheet font has no fraction for prints in plain
 * digits (13-7/8").
 *
 * On a metric model, each 195 CFM diffuser reads 92 L/s. The same
 * routes and part definitions work in both systems.
 *
 * Run it: `npm run example -- air-schematic-fit`.
 */
import { building, defineScript, documents, equipment, mechanical, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const IN = 25.4;
// An isolated demonstration area, away from the building and other Showcase demos.
const at = (x: number, y: number) => ({ x: ft(1700 + x), y: ft(1700 + y) });
/** Steps along the main. */
const STEPS = 6;
/** The widest the fitted schematic may draw, mm. */
const WIDTH_MM = 400;
/** Room from the sheet's top-left corner to the first frame, paper mm. */
const MARGIN_MM = 40;

export default defineScript({
  kind: "route",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "Build a supply system with dampers and capped ends, and place its air schematic fitted to a sheet." },
  run(ctx) {
    const level = ctx.model.levels().find((l) => l.name === "Level 1")?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const sa = { id: "sa-fit-demo", kind: "supply_air", name: "Supply Air (fit demo)" } as const;

    // 1. Part types: a rooftop unit (supply out of the bottom), a fitting with one inlet and two outlets, a diffuser.
    const box = (size: [number, number, number]) => ({ geometry: [{ kind: "box", center: [0, 0, 0], size }], symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }] });
    const duct = (id: string, label: string, position: [number, number, number], direction: [number, number, number], w: number, h: number, flowDirection?: "in" | "out") =>
      ({ id, label, domain: "duct", systemKind: "supply_air", position, direction, shape: "rect", width: w * IN, height: h * IN, ...(flowDirection ? { flowDirection } : {}) });
    const type = (familyName: string, typeName: string, category: string, connectors: unknown[], size: [number, number, number]) =>
      ({ familyName, typeName, category, typeParams: [], typeValues: {}, instanceParams: [], connectors, ...box(size), tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "example" } });
    ctx.edit({
      type: "save_part_types",
      label: "Supply parts (fit demo)",
      types: [
        { typeId: "example.fit.rooftop-unit", definition: type("Rooftop unit", "Supply only", "mechanical_equipment", [duct("supply", "Supply", [0, 0, -300], [0, 0, -1], 20, 14)], [1500, 1000, 600]) },
        { typeId: "example.fit.two-outlet-fitting", definition: type("Two-outlet fitting", "20\"x14\" in, two out", "duct_accessory", [duct("in", "In", [0, 0, 300], [0, 0, 1], 20, 14, "in"), duct("east", "East", [300, 0, 0], [1, 0, 0], 20, 12, "out"), duct("west", "West", [-300, 0, 0], [-1, 0, 0], 14, 10, "out")], [600, 500, 600]) },
        { typeId: "example.fit.ceiling-diffuser", definition: type("Ceiling diffuser", "8\" neck", "air_terminal", [{ id: "neck", label: "Neck", domain: "duct", systemKind: "supply_air", position: [0, 0, 100], direction: [0, 0, 1], shape: "round", diameter: 8 * IN, flow: 195 }], [600, 600, 200]) },
      ],
    } as never);

    // 2. The unit over the fitting, and the drop between them. The fitting's inlet is 300 mm above its outlets, so the
    //    drop's insulation ends clear of the insulated mains.
    const unit = equipment.place(ctx, { id: "fit-rtu", type: "example.fit.rooftop-unit", level, at: at(0, 0), height: ft(14), mark: "RTU-F" });
    const fitting = equipment.place(ctx, { id: "fit-y", type: "example.fit.two-outlet-fitting", level, at: at(0, 0), height: ft(10), mark: "Y-F" });
    routes.along(ctx, { id: "fit-sa-drop", level, domain: "duct", size: routes.rect(inch(20), inch(14)), system: sa, height: ft(10), from: unit.connector("supply"), to: fitting.connector("in"), points: [] });

    // 3. East: the main, one step every 10 ft, each smaller than the last. Each step has a round tap to a diffuser with
    //    a volume damper cut into it (one part on the line). The last step's end is capped.
    const diffuser = (n: number, x: number, y: number) => equipment.place(ctx, { id: `fit-sd-${n}`, type: "example.fit.ceiling-diffuser", level, at: at(x, y), height: ft(8), mark: `SD-F${n}` });
    let previous: string | undefined; // the main's last piece so far
    for (let k = 1; k <= STEPS; k++) {
      const x0 = 2 + (k - 1) * 10;
      const main = routes.along(ctx, {
        id: `fit-sa-main${k}`, level, domain: "duct", size: routes.rect(inch(20 - (k - 1) * 2), inch(12)), system: sa, height: ft(10),
        from: previous ? routes.atRunEnd(previous, "end") : fitting.connector("east"),
        points: k === 1 ? [at(x0 + 10, 0)] : [at(x0, 0), at(x0 + 10, 0)],
        ...(k === STEPS ? { capEnd: true } : {}),
      });
      const y = k % 2 === 0 ? 8 : -8;
      const tap = routes.branch(ctx, { id: `fit-sa-br${k}`, trunk: main.segment(1), level, domain: "duct", size: routes.round(inch(8)), system: sa, height: ft(10), points: [at(x0 + 5, 0), at(x0 + 5, y)], to: diffuser(k, x0 + 5, y).connector("neck") });
      mechanical.placeDamper(ctx, { id: `fit-vd${k}`, segment: tap.segment(1), kind: "volume", fraction: 0.5, mark: `VD-F${k}` });
      previous = main.segment(1);
    }

    // 4. West: a short capped trunk 13 7/8" wide, and off it a capped sub-trunk feeding two more diffusers.
    const west = routes.along(ctx, { id: "fit-sa-west", level, domain: "duct", size: routes.rect(inch(13.875), inch(10)), system: sa, height: ft(10), from: fitting.connector("west"), points: [at(-14, 0)], capEnd: true });
    const sub = routes.branch(ctx, { id: "fit-sa-sub", trunk: west.segment(1), level, domain: "duct", size: routes.rect(inch(10), inch(8)), system: sa, height: ft(10), points: [at(-8, 0), at(-8, 16)], capEnd: true });
    for (const [i, y] of [6, 12].entries()) {
      const n = STEPS + 1 + i;
      routes.branch(ctx, { id: `fit-sa-subbr${n}`, trunk: sub.segment(1), level, domain: "duct", size: routes.round(inch(8)), system: sa, height: ft(10), points: [at(-8, y), at(-14, y)], to: diffuser(n, -14, y).connector("neck") });
    }

    // 5. The schematic as it draws with no width asked, fitted to WIDTH_MM, and the second of two sheets. An air
    //    schematic draws every air system in the model; `roots` names this unit, so any other system stays off it.
    const hints = { highlightCriticalPath: true, systemKinds: ["supply_air"], roots: [unit.id] };
    const title = "Supply air schematic";
    const notes = ["Balance every volume damper to the airflow shown at its diffuser.", "A capped end carries no air."];
    const asDrawn = documents.diagram(ctx, { name: "Supply air schematic, as drawn", kind: "air_schematic", hints });
    const fitted = documents.diagram(ctx, { name: "Supply air schematic, fitted", kind: "air_schematic", maxWidthMm: WIDTH_MM, hints: { ...hints, title, notes } });
    const second = documents.diagram(ctx, { name: "Supply air schematic, sheet 2 of 2", kind: "air_schematic", compact: true, sheetCount: 2, sheetIndex: 2, sheetNumbers: ["M-602", "M-603"], hints: { ...hints, title } });

    // 6. The size each prints at places it: the fitted one is inside the width asked plus its margin.
    const asDrawnSize = documents.printedSize(ctx, asDrawn);
    const fittedSize = documents.printedSize(ctx, fitted);
    const secondSize = documents.printedSize(ctx, second);
    const sheet = documents.sheet(ctx, { number: "M-602", name: "SUPPLY AIR SCHEMATIC", discipline: "mechanical" });
    const next = documents.sheet(ctx, { number: "M-603", name: "SUPPLY AIR SCHEMATIC (CONTINUED)", discipline: "mechanical" });
    documents.place(ctx, sheet, fitted, { x: units.mm(MARGIN_MM + fittedSize.widthMm / 2), y: units.mm(MARGIN_MM + fittedSize.heightMm / 2) });
    documents.place(ctx, next, second, { x: units.mm(MARGIN_MM + secondSize.widthMm / 2), y: units.mm(MARGIN_MM + secondSize.heightMm / 2) });
    const proof = documents.proofSheet(ctx, sheet, { kinds: ["viewport_overhang", "viewport_overlap"] });

    ctx.report("As drawn (no width asked)", asDrawnSize);
    ctx.report(`Fitted to ${WIDTH_MM} mm`, { ...fittedSize, placed: documents.printedSize(ctx, fitted).placed });
    ctx.report("Sheet 2 of 2", secondSize);
    ctx.report(`Sheet ${proof.sheetNumber}: ${proof.totalFindings} frame finding(s)`, proof.findings);
    ctx.label(`Air schematic fitted from ${Math.round(asDrawnSize.widthMm)} mm to ${Math.round(fittedSize.widthMm)} mm wide on M-602; sheet 2 of 2 on M-603`);
  },
});
