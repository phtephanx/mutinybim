/** @jest-environment node */
import { moveTiltedPrism } from "../src/move-oriented-envelope";
import { moveStairPieceOuter } from "../src/move-building-envelope";

it("a crossed affine prism declines narrow certification so the caller keeps world bounds",()=>{
  const outline=[{x:0,y:0},{x:500,y:0},{x:500,y:100},{x:0,y:100}];
  const b={outline,z0:0,z1:10,tilt0:{at:outline[0]!,rise:{x:1,y:0}}};
  expect(moveTiltedPrism(b,0.001)).toBeNull();
  // The previous world-bound strategy can still carry the malformed
  // candidate; a narrowed inverted shape is never offered to SAT.
  const fallback=moveStairPieceOuter(b,0.001);
  expect(fallback?.points).toHaveLength(8);
  expect(Math.max(...fallback!.points.map(p=>p.z))).toBeGreaterThan(500);
  expect(fallback?.normals.every(n=>[n.x,n.y,n.z].filter(Boolean).length===1)).toBe(true);
});
