// SPDX-License-Identifier: Apache-2.0
/**
 * Move roof equipment down to a lowered roof, keeping every link.
 *
 * A design revision lowers the roof over a wing by 4'-0". The equipment on it
 * has to go down to the new roof level:
 * - EF-1, an exhaust fan standing on a cap slab, goes onto the new roof's cap
 *   slab and still stands on it;
 * - HP-1, a heat pump on a 2'-4" stand, is the source of the refrigerant line
 *   set to AH-1 indoors (a service link); it keeps the link and its stand;
 * - EF-2, an exhaust fan drawing up a duct riser from a ceiling grille on
 *   Level 1, takes its riser with it: the riser shrinks 4'-0" and stays joined.
 *
 * Demonstrates `equipment.changeLevel` (`set_part_level`): each part keeps its
 * id, type, mark, values, plan position, rotation, service links and joined
 * runs; only its level and height change, in one undo step. `keep:
 * "elevation"` instead keeps where a part is in the building and works out its
 * height above the new level. A level duct joined to a part that would have to
 * move with it (and stay on the old level) is refused, naming the connector and
 * the run; so is a fan left buried in its old cap slab.
 *
 * Run it: `npm run example -- change-level`.
 */
import { building, defineScript, equipment, mechanical, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const IN = 25.4;
// An isolated demonstration area, away from the building and other Showcase demos.
const at = (x: number, y: number) => ({ x: ft(1600 + x), y: ft(1400 + y) });
const square = (x: number, y: number, half: number) => [at(x - half, y - half), at(x + half, y - half), at(x + half, y + half), at(x - half, y + half)];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "slab", "service_link", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  notes: { publicNote: "Move EF-1, HP-1 and EF-2 from the roof as drawn down to the roof lowered 4'-0\", keeping their links." },
  run(ctx) {
    const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const highRoof = building.level(ctx, { name: "High Roof", elevation: ft(30) });
    const lowRoof = building.level(ctx, { name: "Low Roof", elevation: ft(26) });

    // 1. Part types: a roof exhaust fan drawing up through its base, a ceiling grille, a heat pump and an air handler.
    const box = (size: [number, number, number]) => ({ geometry: [{ kind: "box", center: [0, 0, size[2] / 2], size }], symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }] });
    const duct = (id: string, label: string, z: number, dz: number) =>
      ({ id, label, domain: "duct", systemKind: "exhaust_air", position: [0, 0, z], direction: [0, 0, dz], shape: "rect", width: 10 * IN, height: 10 * IN });
    const type = (familyName: string, typeName: string, category: string, connectors: unknown[], size: [number, number, number]) =>
      ({ familyName, typeName, category, typeParams: [], typeValues: {}, instanceParams: [], connectors, ...box(size), tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "example" } });
    ctx.edit({
      type: "save_part_types",
      label: "Roof equipment",
      types: [
        { typeId: "example.relevel.exhaust-fan", definition: type("Roof exhaust fan", "Downblast, 800 cfm", "mechanical_equipment", [duct("inlet", "Inlet", 0, -1)], [762, 762, 610]) },
        { typeId: "example.relevel.grille", definition: type("Ceiling exhaust grille", "10\"x10\"", "air_terminal", [duct("neck", "Neck", 0, 1)], [305, 305, 76]) },
        { typeId: "example.relevel.heat-pump", definition: type("Heat pump", "3 ton", "mechanical_equipment", [], [914, 381, 914]) },
        { typeId: "example.relevel.air-handler", definition: type("Air handler", "3 ton", "mechanical_equipment", [], [559, 533, 1219]) },
      ],
    } as never);

    // 2. A cap slab on each roof where EF-1 stands.
    const capHigh = building.floor(ctx, { id: "relevel-cap-high", level: highRoof, points: square(0, 0, 2), thickness: inch(6) });
    const capLow = building.floor(ctx, { id: "relevel-cap-low", level: lowRoof, points: square(0, 0, 2), thickness: inch(6) });

    // 3. The equipment on the roof as drawn.
    const ef1 = equipment.place(ctx, { id: "relevel-ef-1", type: "example.relevel.exhaust-fan", level: highRoof, at: at(0, 0), onSlab: capHigh, mark: "EF-1" });
    const hp1 = equipment.place(ctx, { id: "relevel-hp-1", type: "example.relevel.heat-pump", level: highRoof, at: at(12, 0), height: units.mm(711), rotationDeg: 90, mark: "HP-1" });
    const ah1 = equipment.place(ctx, { id: "relevel-ah-1", type: "example.relevel.air-handler", level: l1, at: at(12, 12), mark: "AH-1" });
    const lineSet = mechanical.linkSystems(ctx, { id: "relevel-ls-1", sourceId: hp1, members: [{ elementId: ah1.id }], description: "Refrigerant line set HP-1 to AH-1" });
    const ef2 = equipment.place(ctx, { id: "relevel-ef-2", type: "example.relevel.exhaust-fan", level: highRoof, at: at(24, 0), mark: "EF-2" });
    const grille = equipment.place(ctx, { id: "relevel-eg-1", type: "example.relevel.grille", level: l1, at: at(24, 0), height: ft(9), mark: "EG-1" });
    routes.along(ctx, { id: "relevel-ex", level: l1, domain: "duct", size: routes.rect(inch(10), inch(10)), system: { id: "relevel-exhaust", kind: "exhaust_air", name: "Toilet exhaust" }, from: grille.connector("neck"), to: ef2.connector("inlet"), points: [] });

    // 4. The roof is lowered 4'-0": EF-1 onto the new cap slab, HP-1 and EF-2 at the same height above the new roof.
    const fan = equipment.changeLevel(ctx, { parts: ef1, level: lowRoof, onSlab: capLow });
    const rest = equipment.changeLevel(ctx, { parts: [hp1, ef2], level: lowRoof });

    ctx.report("moved", [...fan.parts, ...rest.parts].map((p) => ({ id: p.id, offsetMm: p.offsetMm, elevationMm: p.elevationMm })));
    ctx.report("line set kept", { link: lineSet.linkId, source: lineSet.sourceId });
    ctx.label(`Moved EF-1, HP-1 and EF-2 down to Low Roof (${[...fan.parts, ...rest.parts].map((p) => `${p.id.replace("relevel-", "").toUpperCase()} at ${Math.round(p.elevationMm)} mm`).join(", ")}); the line set and EF-2's riser stay joined`);
  },
});
