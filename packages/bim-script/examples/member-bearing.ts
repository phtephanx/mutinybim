/** Synthetic bearing witness for the Showcase. Keep true interference visible. */
import { building, checks, defineScript, equipment, parts, units } from "@permitzip/bim-script";

const { mm } = units;
export default defineScript({
  kind: "layout", reads: { levels: true, kinds: ["part", "part_type"] }, parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare two separate rails before and after connecting their bearing faces." });
    const level = building.level(ctx, { name: "Bearing test", id: "bearing-test", elevation: mm(10000) });
    const rail = (id: string, top: boolean) => {
      const b = parts.part("Test rail", { type: id, category: "generic" });
      b.box({ length: mm(300), width: mm(80), height: mm(40) });
      b.connectorAt({ id: "seat", label: "Bearing", at: [mm(0), mm(0), mm(top ? 0 : 40)],
        domain: "member", systemKind: "struct.gravity_load", shape: "none", facing: top ? "bottom" : "top" });
      return { typeId: id, definition: b.build() };
    };
    ctx.edit({ type: "save_part_types", types: [rail("bearing.pad", false), rail("bearing.load", true)] });
    for (const top of [false, true]) equipment.place(ctx, {
      id: top ? "load" : "pad", type: top ? "bearing.load" : "bearing.pad", level,
      at: { x: mm(1000), y: mm(1000) }, height: mm(top ? 40 : 0),
    });
    const clashes = () => checks.clashes(ctx, { scope: "all", includeLinked: false })
      .filter(f => f.elementIds.includes("pad") && f.elementIds.includes("load")).map(f => f.rule);
    ctx.report("Unjoined", clashes());
    ctx.edit({ type: "join_parts", a: { elementId: "pad", port: "seat" }, b: { elementId: "load", port: "seat" } });
    ctx.report("Seated", clashes());
  },
});
