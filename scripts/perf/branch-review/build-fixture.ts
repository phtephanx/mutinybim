import { buildFixture, TYPICAL, type Shape } from "./fixture";
void (async () => {
  const over = JSON.parse(process.argv[3] ?? "{}") as Partial<Shape>;
  const t = performance.now();
  const f = await buildFixture(process.argv[2]!, { ...TYPICAL, ...over });
  console.log(f.dir, Math.round(performance.now() - t), "ms");
  process.exit(0);
})();
