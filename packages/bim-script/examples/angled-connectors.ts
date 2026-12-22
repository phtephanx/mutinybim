/** Synthetic equipment to demonstrate connector frames and load parameters. */
import { building, defineScript, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part_type"] },
  parameters: {},
  run(ctx) {
    // An outward end cap can be inside an angled body's bounding box.
    // Check the end centre before saving a type, even without a mesh provider.
    const m = units.mm;
    const stub = parts.part("Turned stock", { type: "Diagonal", category: "generic" });
    stub.revolve(parts.polygon([
      [m(0), m(0)], [m(100), m(100)], [m(95), m(105)], [m(-5), m(5)],
    ]), { on: "plan", at: m(40), axis: [[m(0), m(0)], [m(100), m(100)]] });
    stub.connectorAt({
      id: "tip", label: "Tip", domain: "pipe", systemKind: "other", shape: "round",
      diameter: m(10 * Math.SQRT2), at: [m(0), m(0), m(40)], facing: [-1, -1, 0],
    });
    ctx.report("Diagonal end cap warnings", stub.check().warnings);

    const typeId = "example.angled-connectors";
    if (ctx.model.find(typeId)) throw new Error("Choose a fresh type ID before running this example again.");
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const body = parts.part("Radial air unit", { category: "mechanical_equipment", type: "Frame demonstration" });
    const diameter = body.param("shell_diameter", { label: "Shell diameter", value: units.mm(600) });
    const voltage = body.param("voltage", { label: "Supply voltage", value: 208 });
    const hp = body.param("motor_hp", { label: "Motor horsepower", value: 2 });
    body.cylinder({ diameter, length: units.mm(900), axis: "z" });
    // At the 3:4 radial direction, X and Y are 3/5 and 4/5 of the radius.
    // The opening stays on the wall as the diameter changes.
    body.connectorAt({
      id: "supply", label: "Supply air", domain: "duct", systemKind: "supply_air",
      at: [{ param: "shell_diameter", scale: 0.3 }, { param: "shell_diameter", scale: 0.4 }, units.mm(600)],
      facing: [3, 4, 0], widthAxis: [-4, 3, 0], shape: "rect", width: units.mm(120), height: units.mm(80),
      flowDirection: "out", role: "source", endType: "mechanical.flanged",
    });
    body.connector("top", {
      id: "power", label: "Fan motor", domain: "electrical", systemKind: "power", shape: "none",
      voltage, poles: 3, loadClass: "motor", continuous: true, motorHp: hp, flowDirection: "in", role: "load",
    });
    const definition = body.build();
    ctx.note({ publicNote: "Added a synthetic part demonstrating a radial port and a motor connection." });
    ctx.edit({ type: "save_part_types", label: "Create radial air unit", types: [{ typeId, definition }] });
    equipment.place(ctx, { level, type: typeId, at: { x: units.mm(1200), y: units.mm(1200) }, mark: "DEMO-1" });
    ctx.report("Connector frames and electrical inputs", definition.connectors);
  },
});
