import { building, defineScript, mechanical, routes, units } from "@permitzip/bim-script";

// The 3D opening follows the 6-inch round neck of this 10 by 6 register.
// Generic boot and collar for coordination only. For a selected saddle, define its geometry
// with parts.part(...).terminalParams() and put its one connector at the skin joint.
export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["part_type", "part", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare register connections on three exposed duct shapes with the same 80 CFM design flow." });
    const level = building.level(ctx, { id: "register-level", name: "Register demo", elevation: units.ft(0) });
    const sizes = [routes.round(units.in(16)), routes.rect(units.in(20), units.in(12)), routes.oval(units.in(24), units.in(12))];
    sizes.forEach((size, i) => {
      const y = units.ft(6 * i);
      const main = routes.along(ctx, {
        level, domain: "duct", size, system: { id: "register-air-" + i, kind: "supply_air" },
        height: units.ft(10), points: [{ x: units.ft(2000), y }, { x: units.ft(2012), y }],
      });
      const register = mechanical.mountRegister(ctx, {
        segment: main.segment(1), face: "left", at: units.ft(6),
        typeId: "builtin:sidewall-register-10x6@1", mark: "DR-" + (i + 1), values: { airflow: 80 },
      });
      ctx.report("Register " + (i + 1), register);
    });
  },
});
