// SPDX-License-Identifier: Apache-2.0
/**
 * A rectangular duct transition between openings of different proportions.
 *
 * The inlet is wide and shallow (800 x 100 mm), the outlet narrower and deeper
 * (350 x 250 mm) and 150 mm to one side, 600 mm apart. `transition` lofts one
 * rectangle to the other. Sections with the same number of corners are joined
 * corner to corner, so the part is four flat sides and two openings: eight
 * corners, twelve edges, no crease across a side. Its plan picture is one
 * trapezoid.
 *
 * A `loft` of two rectangles (or any two outlines with the same number of
 * corners) is joined the same way. Sections with different numbers of corners,
 * a rectangle to a round, are still matched by distance round each outline.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- rect-duct-transition`. The
 * preview draws the part; saving it puts the type in the library. Showcase
 * sheet G-909 has the same transition, TR-1.
 */
import { defineScript, parts, units } from "@permitzip/bim-script";

const { mm } = units;

export default defineScript({
  kind: "part",
  reads: {},
  parameters: {},
  run(ctx) {
    const inlet = { width: mm(800), height: mm(100) };
    const outlet = { width: mm(350), height: mm(250) };
    // The outlet's centre, sideways and up from the inlet's.
    const offset = [mm(150), mm(0)] as const;

    const b = parts.part("Rectangular transition", { type: "800x100-350x250", category: "duct_accessory" });
    b.transition({ length: mm(600), fromWidth: inlet.width, fromHeight: inlet.height, toWidth: outlet.width, toHeight: outlet.height, offset });
    b.connector("back", { id: "in", label: "Inlet", domain: "duct", systemKind: "supply_air", shape: "rect", ...inlet, flowDirection: "in" });
    b.connector("front", { id: "out", label: "Outlet", domain: "duct", systemKind: "supply_air", shape: "rect", ...outlet, offset, flowDirection: "out" });
    ctx.parts.define("example.rect-duct-transition", b.build());
  },
});
