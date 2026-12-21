/** @jest-environment node */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Run through the same ESM loader as the web server. Each process sees
// only the shared data directory and its own operator configuration.
const source = `
  export function startWebAppV1({ createApp, config, options }) {
    return createApp(config, { ...options, earlyAccess: "offered", approvalProvider: "prepared" });
  }
`;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const pin = digest(source);
const entry = "host-" + pin + ".mjs";
let data: string;

beforeEach(() => { data = mkdtempSync(join(tmpdir(), "web-test-")); });
afterEach(() => rmSync(data, { force: true, recursive: true }));

function start(selected?: string) {
  return spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import { startWebApp } from "./src/host-adapter.ts";
    const config = { dataDir: process.env.TMPDIR };
    const factory = (actual, options) => {
      if (actual !== config || !options.storage || !options.reviews) throw new Error("Lost host context");
      console.log(options.earlyAccess, options.approvalProvider);
      return { listen() {}, close() { console.log("closed"); } };
    };
    const app = await startWebApp(factory, config, { storage: true, reviews: true });
    await app.close();
  `], {
    cwd: join(__dirname, ".."), encoding: "utf8",
    env: { PATH: process.env.PATH, TMPDIR: data, MUTINYBIM_WEB_HOST_SHA256: selected },
  });
}

it("keeps ordinary installations independent of files on disk and reopens the selected adapter after replacement", () => {
  writeFileSync(join(data, entry), source);
  expect(start().stdout.trim()).toBe("undefined undefined\nclosed");
  for (let launch = 0; launch < 2; launch++) {
    expect(start(pin).stdout.trim()).toBe("offered prepared\nclosed");
    expect(readdirSync(data).filter(name => name.startsWith("web-host-"))).toEqual([]);
  }
});

it("refuses absent, altered and linked modules before executing them", () => {
  const file = join(data, entry);
  expect(start(pin).status).toBe(1);
  writeFileSync(file, 'console.log("executed");');
  const altered = start(pin);
  expect(altered.status).toBe(1);
  expect(altered.stdout).toBe("");
  rmSync(file);
  writeFileSync(join(data, "other.mjs"), source);
  symlinkSync("other.mjs", file);
  expect(start(pin).status).toBe(1);
  expect(start("../other").status).toBe(1);
});

it("never restarts with defaults or prints private error details on an incompatible or failing adapter", () => {
  for (const text of ["export const oldVersion = true", 'export function startWebAppV1() { throw Error("private detail"); }']) {
    writeFileSync(join(data, "host-" + digest(text) + ".mjs"), text);
    const result = start(digest(text));
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Could not start the configured web host adapter");
    expect(result.stderr).not.toContain("private detail");
  }
});
