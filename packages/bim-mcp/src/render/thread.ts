// SPDX-License-Identifier: Apache-2.0
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker, type ResourceLimits, type TransferListItem } from "node:worker_threads";

/**
 * Some bundlers keep the original module URL, others give us the server
 * bundle's URL or only its CommonJS filename. Never use the working directory
 * as an anchor. Only the host location enters the bootstrap, never job inputs.
 */
const launcher = import.meta.url || (typeof __filename === "string" && isAbsolute(__filename) ? pathToFileURL(__filename).href : null);

// Resolve in Node, not in the bundler (which can turn modules into numeric IDs).
// The package's entry is src/index.ts. A relocated bundle must retain that
// dependency, including its render sources, even if it inlines the launcher.
const boot = `
  (async () => {
    const source = new URL(${JSON.stringify(launcher)});
    const { createRequire, globalPaths } = require("node:module");
    const { existsSync } = require("node:fs");
    const { join } = require("node:path");
    const { pathToFileURL } = require("node:url");
    // A pruned deployment must fail closed, never pick up a different
    // installation from NODE_PATH or a user-global module directory.
    function installed(base, name) {
      const local = createRequire(base);
      const found = local.resolve.paths(name).some(dir =>
        !globalPaths.includes(dir) && existsSync(join(dir, name, "package.json")));
      if (!found) throw new Error("Missing render dependency");
      return local;
    }
    const worker = source.pathname.endsWith("/thread.ts")
      ? new URL("./worker.ts", source)
      : new URL("./render/worker.ts", pathToFileURL(installed(source, "@permitzip/bim-mcp").resolve("@permitzip/bim-mcp")));
    const local = installed(worker, "tsx");
    local("tsx/esm/api").register();
    await import(worker.href);
  })().catch(() => {
    require("node:worker_threads").parentPort.postMessage({
      ok: false,
      message: "The render job couldn't start. Check that the host includes the bim-mcp render sources, tsx and esbuild.",
    });
  });
`;

export function startRenderThread(workerData: unknown, options: { readonly transferList?: readonly TransferListItem[]; readonly resourceLimits?: ResourceLimits } = {}): Worker {
  return new Worker(boot, {
    eval: true,
    workerData,
    execArgv: [],
    ...(options.transferList ? { transferList: [...options.transferList] } : {}),
    ...(options.resourceLimits ? { resourceLimits: options.resourceLimits } : {}),
  });
}
