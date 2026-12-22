// SPDX-License-Identifier: Apache-2.0
/**
 * Small air terminals and exterior wall caps, laid out here for a one-bedroom
 * apartment: its diffusers, registers, return filter grille, and the wall caps
 * and intake hood on its facade. The same parts serve offices, corridors and
 * toilet rooms.
 *
 * The built-in library has small ceiling diffusers (`builtin:supply-diffuser-10@1`,
 * `-12@1`), sidewall registers (`builtin:sidewall-register-10x6@1`, `-14x6@1`),
 * return filter grilles (`builtin:return-filter-grille-14@1`, `-16@1`, `-20@1`),
 * hooded exterior wall caps with a gravity backdraft damper and a bird screen
 * (`builtin:wall-cap-4@1`, `-6@1`), a dryer wall cap with a damper and no
 * screen (`builtin:dryer-wall-cap-4@1`) and screened intake hoods
 * (`builtin:intake-hood-6@1`, `-8@1`). Each has a duct neck that carries its
 * `airflow` (CFM), a `room`, a plan symbol and mark / airflow tags. Wall
 * terminals mount on a wall face: a cap or hood on the outside face of the
 * facade (`onWall: { wall, side }`), its sleeve back through the wall to the
 * duct collar inside. Cut the wall opening its sleeve (or a register's boot)
 * passes through with `building.wallOpening`: the clash check then leaves the
 * wall alone, and without it each is a hard clash with its wall.
 *
 * The bath grille is drawn here with `parts.part`. `grille.terminalParams()`
 * gives it the same `airflow` and `room` the built-in terminals have, so
 * `equipment.place(..., values: { airflow, room })` takes them. Without it,
 * that placement is refused with what the grille takes and how to add them.
 *
 * The ERV is drawn here too. `mechanical.linkSystems` says it serves the bath
 * grille, the bedroom diffuser, the wall cap and the intake hood: each is
 * named by its placed part, and the wall cap and hood, which also have an
 * opening to outdoors, are linked through their duct connector.
 *
 * Airflows are starting values for a layout. The intake hood is kept well
 * away from the exhaust caps: check the separation, the rates and the dryer
 * termination against the code that applies.
 *
 * Run it: `npm run example -- air-terminals-and-wall-caps`.
 */
import { building, checks, defineScript, equipment, mechanical, parts, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

/** The ERV's duct connections sit 9'-4" above the floor, over the 8'-0" ceiling: the caps and hood are set so their collars meet them. */
const DUCT_HEIGHT_MM = 2845;

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Lay out a one-bedroom apartment's air terminals, wall caps and intake hood from the built-in small air terminals." },
  reads: { levels: true, kinds: ["wall", "opening", "mep_system", "run_segment", "run_fitting", "part", "part_type", "load_point", "service_catalog"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // 1. The apartment: a 6 in. facade along the south, 32 ft x 24 ft, with the bath and laundry on the facade.
    // Partitions stop at the 8'-0" ceiling; the ducts run over them at 9'-4".
    const wall = (from: [number, number], to: [number, number], thickness = 4.5, height = 8) =>
      building.wall(ctx, { level, from: at(...from), to: at(...to), thickness: inch(thickness), height: ft(height) });
    const facade = wall([0, 0], [32, 0], 6, 10);
    wall([32, 0], [32, 24], 6, 10);
    wall([32, 24], [0, 24], 6, 10);
    wall([0, 24], [0, 0], 6, 10);
    const bedroomWall = wall([18, 0], [18, 24]);
    wall([18, 10], [32, 10]);
    wall([25, 0], [25, 10]);

    // 2. A bath exhaust grille drawn with the kit, with the built-in terminals' airflow and room.
    const grille = parts.part("Exhaust grille, ceiling", { type: "8x8, 6 in. neck", category: "air_terminal" });
    const face = grille.param("face_size", { label: "Face size", value: inch(8) });
    const neck = grille.param("neck_diameter", { label: "Neck diameter", value: inch(6) });
    grille.box({ length: face, width: face, height: inch(2) });
    grille.connector("top", { id: "neck", label: "Neck", domain: "duct", systemKind: "exhaust_air", shape: "round", diameter: neck, flowDirection: "out" });
    grille.terminalParams({ airflow: 50 });

    // 3. The ERV, hung in the laundry: outdoor air and bath exhaust in from the west, supply and exhaust out to the east.
    //    It draws 100 CFM of outdoor air from the intake hood, the source of the outdoor air duct.
    const erv = parts.part("Energy recovery ventilator", { type: "150 CFM, 6 in. collars", category: "mechanical_equipment" });
    erv.box({ length: inch(30), width: inch(20), height: inch(12) });
    erv.connector("back", { id: "oa", label: "Outdoor air", domain: "duct", systemKind: "outside_air", shape: "round", diameter: inch(6), offset: [inch(-4), 0], flowDirection: "in", flow: 100 });
    erv.connector("back", { id: "ea_in", label: "Exhaust from rooms", domain: "duct", systemKind: "exhaust_air", shape: "round", diameter: inch(6), offset: [inch(4), 0], flowDirection: "in" });
    erv.connector("front", { id: "ea_out", label: "Exhaust to outdoors", domain: "duct", systemKind: "exhaust_air", shape: "round", diameter: inch(6), offset: [inch(-4), 0], flowDirection: "out" });
    erv.connector("front", { id: "sa", label: "Supply to rooms", domain: "duct", systemKind: "supply_air", shape: "round", diameter: inch(6), offset: [inch(4), 0], flowDirection: "out" });
    ctx.edit({
      type: "save_part_types",
      label: "Bath grille and ERV",
      types: [
        { typeId: "example.bath-exhaust-grille-8x8", definition: grille.build() },
        { typeId: "example.erv-150", definition: erv.build() },
      ],
    });
    const ervPart = equipment.place(ctx, { level, type: "example.erv-150", at: at(28.5, 6), height: units.mm(DUCT_HEIGHT_MM - 152.4), mark: "ERV-1" });

    // 4. Facade: the ERV's intake hood and exhaust cap 19 ft apart, and the dryer's cap. Side -1 is the wall's outside face.
    const onFacade = (along: number) => ({ wall: facade, along: ft(along), side: -1 as const });
    const hood = equipment.place(ctx, { level, type: "builtin:intake-hood-6@1", onWall: onFacade(12), height: units.mm(DUCT_HEIGHT_MM - 127), mark: "IH-1", values: { airflow: 100 } });
    const cap = equipment.place(ctx, { level, type: "builtin:wall-cap-6@1", onWall: onFacade(31), height: units.mm(DUCT_HEIGHT_MM - 114.3), mark: "WC-1", values: { airflow: 100 } });
    const dryer = equipment.place(ctx, { level, type: "builtin:dryer-wall-cap-4@1", onWall: onFacade(27), height: ft(2), mark: "WC-2", values: { room: "Laundry" } });

    // 5. Room terminals, with their design airflow and room.
    const ceiling = ft(8);
    const bath = equipment.place(ctx, { level, type: "example.bath-exhaust-grille-8x8", at: at(21.5, 8.5), height: ceiling, mark: "EG-1", values: { airflow: 50, room: "Bath" } });
    const bedroom = equipment.place(ctx, { level, type: "builtin:supply-diffuser-10@1", at: at(27, 14), height: ceiling, mark: "SD-3", values: { airflow: 50, room: "Bedroom" } });
    const living = [8, 16].map((y, i) =>
      equipment.place(ctx, { level, type: "builtin:supply-diffuser-12@1", at: at(8, y), height: ceiling, mark: `SD-${i + 1}`, values: { airflow: 150, room: "Living" } }),
    );
    const register = equipment.place(ctx, { level, type: "builtin:sidewall-register-10x6@1", onWall: { wall: bedroomWall, along: ft(20), side: -1 }, height: ft(7), mark: "SR-1", values: { airflow: 75, room: "Bedroom" } });

    // The wall openings their sleeves and boot pass through, each centred on its collar, a little bigger than the sleeve.
    // A cap's or hood's collar is half its hood size above its height; the register's boot is 3 3/4" above its height.
    // With them the walls are penetrations to sleeve and seal, not hard clashes. `sill` is above the wall's base.
    const capCentre = DUCT_HEIGHT_MM;
    building.wallOpening(ctx, { wall: facade, along: ft(12), diameter: inch(6.5), sill: units.mm(capCentre - 3.25 * 25.4), mark: "WO-1" });
    building.wallOpening(ctx, { wall: facade, along: ft(31), diameter: inch(6.5), sill: units.mm(capCentre - 3.25 * 25.4), mark: "WO-2" });
    building.wallOpening(ctx, { wall: facade, along: ft(27), diameter: inch(4.5), sill: units.mm(2 * 304.8 + 3.5 * 25.4 - 2.25 * 25.4), mark: "WO-3" });
    building.wallOpening(ctx, { wall: bedroomWall, along: ft(20), width: inch(10.5), height: inch(6.5), sill: units.mm(7 * 304.8 + 3.75 * 25.4 - 3.25 * 25.4), mark: "WO-4" });
    const ret = equipment.place(ctx, { level, type: "builtin:return-filter-grille-20@1", at: at(15, 20), height: ceiling, mark: "RG-1", values: { airflow: 450, room: "Hall" } });

    // 6. Ducts: outdoor air from the hood and exhaust out to the cap, straight off their collars; bath exhaust in; supply out to the bedroom.
    const run6 = routes.round(inch(6));
    // One room-to-room transfer path. Both faces carry the same air, independent of the ERV.
    const transfer = (flowDirection: "in" | "out", x: number, mark: string, room: string) => {
      const type = "example.transfer-" + flowDirection;
      const g = parts.part("Transfer grille", { type, category: "air_terminal" });
      const face = g.param("face_size", { label: "Face size", value: inch(8) });
      const neck = g.param("neck_diameter", { label: "Neck diameter", value: inch(6) });
      g.box({ length: face, width: face, height: inch(2) });
      g.connector("top", { id: "neck", label: "Neck", domain: "duct", systemKind: "mechanical.transfer_air", shape: "round", diameter: neck, flowDirection });
      g.terminalParams({ airflow: 50 });
      ctx.edit({ type: "save_part_types", types: [{ typeId: type, definition: g.build() }] });
      return equipment.place(ctx, { level, type, at: at(x, 13), height: ceiling, mark, values: { airflow: 50, room } });
    };
    const pickup = transfer("out", 21, "TG-1", "Bedroom");
    const delivery = transfer("in", 14, "TG-2", "Living");
    const ta = { id: "ta-1", kind: "mechanical.transfer_air" as const, name: "Bedroom transfer" };
    routes.along(ctx, { level, domain: "duct", size: run6, height: units.mm(DUCT_HEIGHT_MM), system: ta,
      from: pickup.connector("neck"), to: delivery.connector("neck"), points: [at(21, 13), at(14, 13)] });
    const oa = { id: "oa-erv", kind: "outside_air" as const, name: "ERV outdoor air" };
    const ea = { id: "ea-erv", kind: "exhaust_air" as const, name: "ERV exhaust" };
    const sa = { id: "sa-erv", kind: "supply_air" as const, name: "ERV supply" };
    routes.along(ctx, { id: "oa-hood", level, domain: "duct", size: run6, system: oa, points: [at(12, 6 - 4 / 12)], from: hood.connector("outlet"), to: ervPart.connector("oa") });
    routes.along(ctx, { id: "ea-cap", level, domain: "duct", size: run6, system: ea, points: [at(31, 6 - 4 / 12)], from: ervPart.connector("ea_out"), to: cap.connector("inlet") });
    const bathRun = routes.along(ctx, { id: "ea-bath", level, domain: "duct", size: run6, system: ea, points: [at(19, 6 + 4 / 12)], from: ervPart.connector("ea_in") });
    const bedroomRun = routes.along(ctx, { id: "sa-bed", level, domain: "duct", size: run6, system: sa, points: [at(31, 6 + 4 / 12), at(31, 17), at(25, 17)], from: ervPart.connector("sa") });
    mechanical.connectDiffusers(ctx, { from: [bath], into: bathRun.segment(1) });
    mechanical.connectDiffusers(ctx, { from: [bedroom], into: bedroomRun.segment(3) });

    // 7. The ERV serves the grille, the diffuser, the cap and the hood. The cap and hood are linked through their duct collar, not their opening to outdoors.
    const link = mechanical.linkSystems(ctx, { id: "erv-1-serves", sourceId: ervPart, members: [bath, bedroom, cap, hood], description: "ERV-1 balanced ventilation" });

    // No hard clash: the caps, hood and register pass their walls through the openings, and the ducts run over the partitions.
    const systems = new Set([oa.id, ea.id, sa.id, ta.id]);
    const runs = ctx.model.ofKind("run_segment").filter((seg) => systems.has(seg.systemId));
    const ducts = runs.map((seg) => seg.id);
    // The pickup, delivery and intervening duct carry one shared flow, not additive loads.
    const path = mechanical.unitFlows(ctx, { units: [pickup.id] });
    ctx.report("transfer", path.units[0]);
    const clashes = checks.clashes(ctx, { ids: [pickup.id, delivery.id, hood.id, cap.id, dryer.id, register.id, bath.id, bedroom.id, ...ducts], involving: true, onlyRules: ["clash-hard", "penetration"] });
    ctx.report("clashes", clashes.map((f) => ({ rule: f.rule, elements: f.elementIds, message: f.message })));
    ctx.report("terminals", {
      placed: [pickup, delivery, hood, cap, dryer, bath, bedroom, ...living, register, ret].length,
      linked: link.members,
    });
    ctx.label("Apartment air terminals, wall caps and intake hood");
  },
});
