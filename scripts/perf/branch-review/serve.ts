/** The real hosted app over a copy of a fixture, reporting its CPU, longest block and memory to the parent process. */
import { createApp } from "../../../apps/mutinybim-web/src/app";

const [dataDir = "", port = "0", editor = ""] = process.argv.slice(2);
let last = performance.now();
let block = 0;
setInterval(() => {
  const now = performance.now();
  block = Math.max(block, now - last - 5);
  last = now;
}, 5);
let cpu = process.cpuUsage();
const take = () => {
  const now = performance.now();
  const used = process.cpuUsage(cpu);
  const out = { cpuMs: (used.user + used.system) / 1000, blockMs: Math.max(block, now - last - 5, 0), heapMiB: process.memoryUsage().heapUsed / 2 ** 20 };
  cpu = process.cpuUsage();
  last = now;
  block = 0;
  return out;
};
void (async () => {
  const app = createApp({
    port: Number(port), host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 5,
    signupOpen: true, providers: [], quote: null, secure: false, scripts: { mode: "off" },
  }, { linkKeys: null, mailer: null, ...(editor ? {} : { editor: false }) });
  await app.listen();
  process.on("message", (what) => {
    if (what === "take") process.send?.(take());
    if (what === "stop") void app.close().finally(() => process.exit(0));
  });
  process.on("disconnect", () => process.exit(0));
  process.send?.("ready");
})();
