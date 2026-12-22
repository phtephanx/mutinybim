import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { App, AppOptions, createApp } from "./app";
import type { WebConfig } from "./config";

interface HostContext {
  createApp: typeof createApp;
  config: WebConfig;
  options: AppOptions;
}

// The data directory survives image replacement but is writable by the app.
// Only the operator's environment can select executable bytes. Never import
// from that directory, even after verification (the file could change).
async function loadAdapter(dataDir: string, pin: string) {
  if (!/^[a-f0-9]{64}$/.test(pin)) throw new Error("Invalid host adapter digest.");
  const file = join(dataDir, `host-${pin}.mjs`);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let bytes: Buffer;
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || !info.size || info.size > 64 * 1024 * 1024) throw new Error("Invalid host adapter file.");
    bytes = Buffer.alloc(info.size);
    for (let offset = 0; offset < bytes.length;) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) throw new Error("Incomplete host adapter.");
      offset += count;
    }
  } finally {
    closeSync(fd);
  }
  if (createHash("sha256").update(bytes).digest("hex") !== pin) throw new Error("Host adapter digest mismatch.");

  const directory = mkdtempSync(join(tmpdir(), "web-host-"));
  try {
    const entry = join(directory, "adapter.mjs");
    writeFileSync(entry, bytes, { flag: "wx", mode: 0o400 });
    const adapter: unknown = await import(pathToFileURL(entry).href);
    if (typeof adapter !== "object" || adapter === null || !("startWebAppV1" in adapter) || typeof adapter.startWebAppV1 !== "function") throw new Error("Unsupported host adapter.");
    return adapter.startWebAppV1 as (context: HostContext) => App | Promise<App>;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function startWebApp(factory: typeof createApp, config: WebConfig, options: AppOptions): Promise<App> {
  const pin = process.env.MUTINYBIM_WEB_HOST_SHA256;
  if (pin === undefined) return factory(config, options);
  try {
    const start = await loadAdapter(config.dataDir, pin);
    const app = await start({ createApp: factory, config, options });
    if (typeof app?.listen !== "function" || typeof app.close !== "function") throw new Error("Invalid web app.");
    return app;
  } catch {
    // Host errors may contain connection details. Never retry with different access rules.
    throw new Error("Could not start the configured web host adapter. Check the file, digest and configuration.");
  }
}
