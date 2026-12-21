// SPDX-License-Identifier: Apache-2.0
/**
 * Run with npm run example -- ifc-mesh --showcase
 *
 * Reads the mesh files of objects imported from an IFC file. Showcase sheet
 * G-921 has two planters and a faceted boulder whose shape in their file was a
 * free-form mesh (triangles, not a box or an extrusion). Each came in as a
 * native part whose shape is a mesh file: named by its content digest, kept
 * beside the model, never inside it. The two planters share one file.
 *
 * `ifc.mesh` gives the file's digest, its triangle and corner counts, its box,
 * the volume and surface measured from the mesh, and whether this host has it
 * loaded. Such a part can be moved, copied, deleted and scheduled, but its
 * shape can't be edited (`shapeEditable` is always false). On an empty model
 * the objects aren't there, so the script reports that and stops. Makes no edits.
 */
import { defineScript, ifc } from "@permitzip/bim-script";

const PLANTERS = ["imp.showcase-mesh.3mEsH0PlanterA00000001", "imp.showcase-mesh.3mEsH0PlanterB00000002"];
const BOULDER = "imp.showcase-mesh.3mEsH0Boulder000000003";

export default defineScript({
  kind: "layout",
  reads: { ids: ["imp.showcase-mesh.3mEsH0PlanterA00000001", "imp.showcase-mesh.3mEsH0PlanterB00000002", "imp.showcase-mesh.3mEsH0Boulder000000003"] },
  parameters: {},
  run(ctx) {
    let planters;
    try {
      planters = PLANTERS.map((id) => ifc.mesh(ctx, id));
    } catch {
      ctx.report("No imported meshes", "This model has no planters PL-1 and PL-2. Run with --showcase.");
      return;
    }
    const boulder = ifc.mesh(ctx, BOULDER);
    ctx.report("Planter mesh", planters[0] && { triangles: planters[0].triangles, vertices: planters[0].vertices, volumeM3: planters[0].volumeMm3 / 1e9, bounds: planters[0].bounds });
    ctx.report("Planters share one file", planters[0]?.digest === planters[1]?.digest);
    ctx.report("Boulder mesh", boulder && { triangles: boulder.triangles, volumeM3: boulder.volumeMm3 / 1e9, areaM2: boulder.areaMm2 / 1e6 });
    ctx.report("Shape editable", planters[0]?.shapeEditable);
  },
});
