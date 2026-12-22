// SPDX-License-Identifier: Apache-2.0
import { spawn, type ChildProcess } from "node:child_process";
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
// `entry` is a file beside this one; `failed` is a statement that reports `message`.
const boot = (entry: string, failed: string) => `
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
      ? new URL("./${entry}", source)
      : new URL("./render/${entry}", pathToFileURL(installed(source, "@permitzip/bim-mcp").resolve("@permitzip/bim-mcp")));
    const local = installed(worker, "tsx");
    local("tsx/esm/api").register();
    await import(worker.href);
  })().catch(() => {
    const message = "The render job couldn't start. Check that the host includes the bim-mcp render sources, tsx and esbuild.";
    ${failed}
  });
`;

const threadBoot = boot("worker.ts", 'require("node:worker_threads").parentPort.postMessage({ ok: false, message });');
const processBoot = boot("view-worker.ts", 'process.send({ failed: message }, () => process.exit(1));');

export function startRenderThread(workerData: unknown, options: { readonly transferList?: readonly TransferListItem[]; readonly resourceLimits?: ResourceLimits } = {}): Worker {
  return new Worker(threadBoot, {
    eval: true,
    workerData,
    execArgv: [],
    ...(options.transferList ? { transferList: [...options.transferList] } : {}),
    ...(options.resourceLimits ? { resourceLimits: options.resourceLimits } : {}),
  });
}

/** What a render process may read of this server's environment: never its secrets. */
const PROCESS_ENV = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "LANG", "NODE_ENV", "TSX_TSCONFIG_PATH", "NODE_EXTRA_CA_CERTS", "MUTINYBIM_OPT_IN_ADDONS"] as const;

/**
 * Starts the view renderer (`view-worker.ts`) as a process of its own. A
 * thread shares its process's fate: the rasterizer is native code, outside a
 * thread's heap limit, and its crash or an out-of-memory kill ends every
 * thread with the server. A process ends alone.
 */
export function startRenderProcess(heapMb: number): ChildProcess {
  const env: NodeJS.ProcessEnv = {};
  for (const name of PROCESS_ENV) if (process.env[name] !== undefined) env[name] = process.env[name];
  return spawn(process.execPath, [`--max-old-space-size=${heapMb}`, "--input-type=commonjs", "-e", processBoot], {
    env,
    // Its stdout is never the server's: over stdio that is the protocol.
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    serialization: "advanced",
    windowsHide: true,
  });
}
