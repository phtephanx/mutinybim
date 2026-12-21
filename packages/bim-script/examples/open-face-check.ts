// SPDX-License-Identifier: Apache-2.0
// Check two measured faces without closing their open corner or assigning thickness.
import { checks, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const p = (x: number, y: number, z: number) => ({ x: units.mm(x), y: units.mm(y), z: units.mm(z) });
    const a = p(0, 0, 0), b = p(400, 0, 0);
    const c = p(400, 100, 0), d = p(0, 100, 0);
    const e = p(400, 0, 100), f = p(0, 0, 100);
    const triangles = [[a, b, c], [a, c, d], [a, b, e], [a, e, f]];
    const at = (y: number) => checks.surfaceContacts({
      min: p(190, y - 10, 40), max: p(210, y + 10, 60), triangles,
    });
    ctx.report("Open corner", { clear: at(50), touching: at(10), crossing: at(0) });
  },
});
