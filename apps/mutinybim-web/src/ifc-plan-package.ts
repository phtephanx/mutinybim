// SPDX-License-Identifier: Apache-2.0
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Only trusted source is compiled. Keep web-ifc next to its Node WASM file,
// even when the worker runs from an otherwise empty private scratch folder.
async function bundle() {
  const { build } = await import("esbuild");
  const webIfc = pathToFileURL(createRequire(import.meta.url).resolve("web-ifc")).href;
  const result = await build({
    entryPoints: [fileURLToPath(new URL("./ifc-plan-worker.ts", import.meta.url))],
    platform: "node", target: "node22", format: "esm", bundle: true, write: false,
    plugins: [{ name: "local-web-ifc", setup(builder) {
      builder.onResolve({ filter: /^web-ifc$/ }, () => ({ path: webIfc, external: true }));
    } }],
  });
  return result.outputFiles[0]!.contents;
}

// The image builds this once as root. A source checkout uses the same build,
// sharing only the code bytes across requests, never the IFC or the process.
let code: Promise<Uint8Array> | undefined;
export async function packagePlanWorker(folder: string): Promise<string> {
  code ??= bundle().catch(error => { code = undefined; throw error; });
  const file = join(folder, "ifc-plan-worker.mjs");
  await writeFile(file, await code, { flag: "wx", mode: 0o444 });
  return file;
}
