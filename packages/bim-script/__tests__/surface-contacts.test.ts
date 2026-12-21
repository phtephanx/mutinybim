// SPDX-License-Identifier: Apache-2.0
import { checks, units } from "@permitzip/bim-script";

const p = (x: number, y: number, z: number) => ({ x: units.mm(x), y: units.mm(y), z: units.mm(z) });

it("converts lengths and retains source indices without closing an open corner", () => {
  const a = p(0, 0, 0), b = p(400, 0, 0);
  const c = p(400, 100, 0), d = p(0, 100, 0);
  const e = p(400, 0, 100), f = p(0, 0, 100);
  const triangles = [[a, b, c], [a, c, d], [a, b, e], [a, e, f]];
  const at = (y: number) => checks.surfaceContacts({
    min: { x: units.in(7), y: units.in(y), z: units.mm(40) }, max: p(210, 60, 60), triangles,
  });
  expect(at(1)).toEqual({ checked: 4, contacts: [] });
  expect(at(0).contacts.map(c => [c.triangleIndex, c.kind])).toEqual([[2, "boundary"], [3, "boundary"]]);
  expect(at(-1).contacts.map(c => c.kind)).toEqual(["interior", "interior"]);
  expect(() => checks.surfaceContacts({ min: a, max: p(1, 1, 1), triangles: [[a, b]] })).toThrow(/three points/);
});

it("finds the same edge contact for clockwise and anticlockwise faces", () => {
  const triangle = [p(-3, 3, 5), p(184, -184, 5), p(-3, -184, 5)];
  const result = checks.surfaceContacts({
    min: p(0, 0, 0), max: p(10, 10, 10), triangles: [triangle, [...triangle].reverse()],
  });
  expect(result.contacts.map(hit => hit.kind)).toEqual(["boundary", "boundary"]);
});
