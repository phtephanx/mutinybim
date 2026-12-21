// SPDX-License-Identifier: Apache-2.0
// Synthetic winter duty. The room has one exposed wall, with other boundaries assumed adiabatic.
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "room"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Create a synthetic room to compare envelope, leakage, ERV recovery and heat pump input at a winter duty." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const at = (x: number, y: number) => ({ x: units.mm(215000 + x), y: units.mm(215000 + y) });
    const outline = [at(0, 0), at(5000, 0), at(5000, 4000), at(0, 4000)];
    const walls = building.walls(ctx, { level, points: outline, closed: true, thickness: units.mm(200), height: units.mm(4000) });
    const space = building.room(ctx, { level, number: "EX-26", name: "Winter day room", outline });
    const wall = ctx.model.get(walls.element(1));
    if (wall.kind !== "wall") throw new Error("Missing exterior wall.");
    const coordinate = (point: unknown, key: "x" | "y") => {
      if (!point || typeof point !== "object") throw new Error("Missing wall endpoint.");
      const value = (point as Record<string, unknown>)[key];
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Missing coordinate.");
      return value;
    };
    if (typeof wall.height !== "number" || wall.height <= 0) throw new Error("Missing wall height.");
    const dx = coordinate(wall.end, "x") - coordinate(wall.start, "x");
    const dy = coordinate(wall.end, "y") - coordinate(wall.start, "y");
    const area = Math.hypot(dx, dy) * wall.height / 1e6;
    const heat = ctx.calc({
      calc: "mech.space_heating_load",
      inputs: {
        space, basis: "Synthetic ERV-1, full bypass during defrost, winter duty A", indoor_c: 20, outdoor_c: -10,
        surfaces: [{ assembly: wall.id + " synthetic assembly A", net_area_m2: area, u_w_m2k: 0.5 }],
        air_capacity_j_m3k: 1200, infiltration_m3_s: 0.01, outdoor_air_m3_s: 0.05,
        erv_effectiveness: 0.8, defrost_bypass_fraction: 0.25,
      },
    });
    if (!heat.ok) throw new Error(heat.reason);
    const heating = heat.run.values.find((v) => v.key === "heating_w" && v.unit === "W")?.value;
    if (typeof heating !== "number") throw new Error("Expected gross heat demand in watts.");
    const power = ctx.calc({
      calc: "mech.heat_pump_electrical",
      inputs: { heating_w: heating, cop: 3, fan_w: 90, basis: "Synthetic HP-1 at winter duty A, fan separate" },
    });
    if (!power.ok) throw new Error(power.reason);
    const kW = power.run.values.find((v) => v.key === "electrical_kw" && v.unit === "kW")?.value;
    if (typeof kW !== "number") throw new Error("Expected electrical demand in kilowatts.");
    ctx.report("Winter duty", { space, wall: wall.id, exposedAreaM2: area, heatingW: heating, electricalKW: kW });
    ctx.label(`Winter duty: ${Math.round(heating)} W heating, ${kW.toFixed(3)} kW electrical`);
  },
});
