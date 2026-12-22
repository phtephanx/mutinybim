/**
 * The same flows in a real browser against the hosted app and its editor.
 * Playwright is not a repository dependency: point PLAYWRIGHT_MODULE at one.
 *
 * BENCH_CPU=4 slows the page's processor four times. BENCH_DRAWS=off holds
 * back repeated drawing to once in five seconds whatever the code does, which
 * shows how much of a flow is the page drawing the same picture again.
 */
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { buildFixture, MODEL_ID, TYPICAL, type Shape } from "./fixture";
import { serve } from "./server-flows";

const load = createRequire(__filename);

interface BrowserCost {
  readonly wallMs: number; readonly mainMs: number; readonly longestMs: number;
  readonly requests: number; readonly kB: number; readonly heapMB: number; readonly serverCpuMs: number; readonly serverBlockMs: number;
}

// `any`: Playwright's types are not installed here.
async function main(): Promise<void> {
  const { chromium } = load(process.env.PLAYWRIGHT_MODULE ?? "playwright") as any;
  const root = process.argv[2]!;
  const shape: Shape = { ...TYPICAL, ...(JSON.parse(process.argv[3] ?? "{}") as Partial<Shape>) };
  const shots = process.argv[4];
  const profiles = process.env.BENCH_BROWSER_PROF;
  const fixture = await buildFixture(root, shape);
  const app = await serve(fixture, 4100 + Math.floor(Math.random() * 800), true);
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const out: Record<string, BrowserCost> = {};
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    await context.addCookies([{ name: "mutinybim_session", value: fixture.token, url: app.origin }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    if (process.env.BENCH_DRAWS === "off") await page.addInitScript(() => {
      // A drawing loop asks for itself again inside each frame: only that request waits.
      const frame = window.requestAnimationFrame.bind(window);
      let running: FrameRequestCallback | null = null;
      window.requestAnimationFrame = callback => {
        // Keep the frame callback inline. tsx wraps a named local function in
        // a helper that Playwright cannot copy into the browser's JS context.
        if (running === callback) return window.setTimeout(() => window.requestAnimationFrame(callback), 5000);
        return frame(at => {
          running = callback;
          try { callback(at); } finally { running = null; }
        });
      };
    });
    await page.addInitScript(() => {
      // This browser draws in software. Skip the drawing itself, which a graphics card would do, and time the rest.
      for (const kind of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) (WebGL2RenderingContext.prototype as any)[kind] = () => {};
      (window as any).__long = [];
      new PerformanceObserver(list => { for (const e of list.getEntries()) (window as any).__long.push(e.duration); }).observe({ entryTypes: ["longtask"] });
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    await cdp.send("Network.enable");
    if (process.env.BENCH_CPU) await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.BENCH_CPU) });
    let requests = 0, bytes = 0;
    cdp.on("Network.requestWillBeSent", (e: any) => { if (!/\/dist\/|\.wasm|\/assets\//.test(e.request.url)) requests += 1; });
    cdp.on("Network.loadingFinished", (e: any) => { bytes += e.encodedDataLength; });
    cdp.on("Network.webSocketFrameReceived", (e: any) => { bytes += e.response.payloadData.length; });
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m: any) => [m.name, m.value]));
    let shot = 0;
    const flow = async (name: string, act: () => Promise<unknown>) => {
      await app.take();
      const before = await metrics();
      await page.evaluate(() => { (window as any).__long = []; }).catch(() => {});
      if (profiles) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.start"); }
      requests = 0; bytes = 0;
      const t = performance.now();
      try { await act(); } catch (error) {
        if (shots) await page.screenshot({ path: `${shots}/failed-${name.replace(/\W+/g, "-")}.png` });
        throw error;
      }
      const wallMs = performance.now() - t;
      const during = await metrics();
      // Then let drawing and background work settle: at most 15 seconds, because a view that always draws never does.
      const settle = performance.now();
      let task = (await metrics()).TaskDuration;
      while (performance.now() - settle < 15_000) {
        await page.waitForTimeout(1000);
        const now = (await metrics()).TaskDuration;
        if (now - task < 0.15) break;
        task = now;
      }
      const after = await metrics();
      if (profiles) await writeFile(`${profiles}/${name.replace(/\W+/g, "-")}.cpuprofile`, JSON.stringify((await cdp.send("Profiler.stop")).profile));
      const longest = await page.evaluate(() => Math.max(0, ...(window as any).__long));
      const server = await app.take();
      // A new page counts from zero.
      const since = (now: typeof after) => (now.TaskDuration - (now.TaskDuration < before.TaskDuration ? 0 : before.TaskDuration)) * 1000;
      out[name] = {
        wallMs, waitMainMs: since(during), mainMs: since(after), longestMs: longest,
        requests, kB: bytes / 1024, heapMB: after.JSHeapUsedSize / 2 ** 20, serverCpuMs: server.cpuMs, serverBlockMs: server.blockMs,
      };
      console.error(name, JSON.stringify(out[name], (_k, v: unknown) => typeof v === "number" ? Math.round(v) : v));
      if (shots) await page.screenshot({ path: `${shots}/${String(shot++).padStart(2, "0")}-${name.replace(/\W+/g, "-")}.png` });
    };
    page.on("crash", () => console.error("The page crashed."));
    const connected = () => page.getByText("Connected. All changes saved").first().waitFor({ timeout: 180_000, state: "attached" });
    const branchButton = page.getByRole("button", { name: /^Branch: / }).first();
    await flow("open the model", async () => {
      await page.goto(`${app.origin}/m/${MODEL_ID}?view=plan`);
      await branchButton.waitFor({ timeout: 180_000 });
      await connected();
    });
    const menu = async () => { await branchButton.click(); await page.getByTestId("branch-row").first().waitFor({ timeout: 60_000 }); };
    await flow("open the branch menu", menu);
    const row = page.getByTestId("branch-row").first();
    const name = (await row.innerText()).split("\n")[0]!;
    await flow("switch to a branch", async () => {
      await row.click();
      await page.getByRole("button", { name: new RegExp(`^Branch: ${name}`) }).first().waitFor({ timeout: 180_000 });
      await connected();
    });
    await flow("switch back to Main", async () => {
      await branchButton.click();
      await page.getByRole("menuitem", { name: /^(Back to )?Main$/ }).click({ timeout: 180_000 });
      await page.getByRole("button", { name: /^(Branch: )?Main/ }).first().waitFor({ timeout: 180_000 });
      await connected();
    });
    await page.getByText("Project", { exact: true }).first().click({ timeout: 180_000 });
    await flow("open the pull request list", async () => {
      await page.getByTestId("rail-hub-pull-requests").click({ timeout: 180_000 });
      await page.getByTestId("pr-new").waitFor({ timeout: 180_000 });
    });
    await flow("open a pull request", async () => {
      await page.locator("[data-testid^=pr-row-]").first().click({ timeout: 180_000 });
      await page.getByTestId("pr-back").waitFor({ timeout: 180_000 });
      await page.getByTestId("pr-merge-status").waitFor({ timeout: 180_000 });
    });
    await flow("open its changes", async () => {
      await page.getByTestId("pr-tab-changes").click({ timeout: 180_000 });
      await page.getByTestId("pull-request-changes").waitFor({ timeout: 180_000 });
    });
    if (errors.length) console.error("page errors", errors.slice(0, 5));
  } finally {
    console.log(JSON.stringify({ shape, browser: out }));
    await browser.close();
    await app.stop();
  }
}
void main().then(() => process.exit(0), (error: unknown) => { console.error(error); process.exit(1); });
