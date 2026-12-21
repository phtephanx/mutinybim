import { clearanceFaceWidth, resolveClearances } from "@permitzip/bim-kernel";

const box = { min: [-250, -100, 0], max: [950, 350, 800] } as const;
it.each([
  ["left", 0, 1200], ["right", 0, 1200],
  ["front", 1, 450], ["back", 1, 450],
  ["top", 1, 450], ["bottom", 1, 450],
] as const)("uses the same %s width for sizing and placing a clearance", (face, axis, width) => {
  expect(clearanceFaceWidth(face, box)).toBe(width);
  const zone = { id: "access", name: "Access", purpose: "service_access", face, depth: 900 };
  for (const explicit of [undefined, 700]) {
    const [placed] = resolveClearances([{ ...zone, ...(explicit ? { width: explicit } : {}) }], undefined, box, Number);
    expect(placed!.max[axis] - placed!.min[axis]).toBe(explicit ?? width);
  }
});
