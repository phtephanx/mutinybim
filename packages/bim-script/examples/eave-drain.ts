/** Synthetic dimensions only. Select the profile and discharge for your project. */
import { building, defineScript, parts, plumbing, units } from "@permitzip/bim-script";

const { mm } = units;
// Keep the fixture clear of the main Showcase building.
const origin = { x: 90_000, y: -60_000 };
const point = (x: number, y: number) => ({ x: mm(origin.x + x), y: mm(origin.y + y) });

export default defineScript({
  kind: "layout",
  parameters: {},
  reads: { levels: true, kinds: ["architecture.roof", "part", "part_type", "mep_system", "run_segment", "load_point"] },
  run(ctx) {
    ctx.note({ publicNote: "Drain one synthetic shed eave to the selected storm inlet." });
    const level = building.level(ctx, { id: "eave-level", name: "Synthetic eave datum", elevation: mm(1200) });
    const roof = building.roof(ctx, {
      id: "eave-demo", level, form: "shed", slopeRise: 0.2, slopeDirectionDeg: 90,
      baseOffset: mm(3000), thickness: mm(150),
      points: [point(0, 0), point(6000, 0), point(6000, 3000), point(0, 3000)],
    });
    // The outlet station is on the eave. The downpipe axis is half a gutter width outside it.
    const inlet = parts.part("Synthetic storm inlet", { category: "plumbing_fixture", type: "Receiving port" });
    inlet.box({ length: mm(200), width: mm(200), height: mm(100) });
    inlet.connectorAt({
      id: "in", label: "Inlet", domain: "pipe", systemKind: "storm", shape: "round", diameter: mm(76.2),
      at: [mm(0), mm(0), mm(100)], facing: [0, 0, 1], flowDirection: "in",
    });
    ctx.edit({
      type: "place_part", partId: "eave-inlet", typeId: "eave-inlet-type", partType: inlet.build(),
      levelId: level, position: { x: origin.x + 2000, y: origin.y - 90 }, mark: "IN-1",
    });
    plumbing.drainEave(ctx, {
      id: "eave-demo-drain", roof, facetIndex: 0, edgeIndex: 0, outlet: point(2000, 0),
      gutter: { width: mm(180), depth: mm(120), thickness: mm(2) },
      pipe: { nominal: mm(76.2), material: "pvc" }, systemId: "eave-storm",
      termination: { kind: "connect", elementId: "eave-inlet", port: "in" },
    });
  },
});
