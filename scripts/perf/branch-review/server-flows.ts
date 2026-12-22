/** Times each branch and pull request flow against the hosted app over HTTP and its model socket. */
import { fork } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { AgentSession, type PullRequestResult } from "@permitzip/bim-sync";
import { buildFixture, MODEL_ID, TYPICAL, type Fixture, type Shape } from "./fixture";

export interface Cost { readonly wallMs: number; readonly cpuMs: number; readonly blockMs: number; readonly requests: number; readonly kB: number }

export async function serve(fixture: Fixture, port: number, editor = false) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "branch-review-"));
  await cp(fixture.dir, dataDir, { recursive: true });
  const child = fork(path.join(__dirname, "serve.ts"), [dataDir, String(port), editor ? "yes" : ""], {
    execArgv: ["--import", "tsx", "--max-old-space-size=6144", ...(process.env.BENCH_PROF ? ["--cpu-prof", `--cpu-prof-dir=${process.env.BENCH_PROF}`] : [])],
    stdio: ["ignore", "ignore", process.env.BENCH_LOG ? "inherit" : "ignore", "ipc"],
  });
  const message = () => new Promise<unknown>((resolve, reject) => {
    const gone = (code: number | null) => reject(new Error(`The server stopped (${code}).`));
    child.once("exit", gone);
    child.once("message", value => { child.off("exit", gone); resolve(value); });
  });
  await message();
  const origin = `http://127.0.0.1:${port}`;
  const cookie = `mutinybim_session=${fixture.token}`;
  let requests = 0, bytes = 0;
  const take = async () => { const next = message(); child.send("take"); return await next as { cpuMs: number; blockMs: number; heapMiB: number }; };
  return {
    origin, cookie, take,
    async post<T = PullRequestResult>(request: object): Promise<T> {
      requests += 1;
      const res = await fetch(`${origin}/api/hosted/merges`, {
        method: "POST", body: JSON.stringify({ projectId: MODEL_ID, request }),
        headers: { origin, cookie, "content-type": "application/json", "x-merge-user": fixture.userId, "accept-encoding": "gzip" },
      });
      const text = await res.text();
      bytes += text.length;
      if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 300)}`);
      return JSON.parse(text) as T;
    },
    connect(modelId: string) {
      requests += 1;
      return AgentSession.open({
        modelId, actor: { id: fixture.userId, kind: "human", name: "Robin" }, url: `${origin.replace(/^http/, "ws")}/sync`, token: "local",
        socketFactory(url, handles) {
          const socket = new WebSocket(url, { headers: { cookie, origin } });
          socket.on("open", handles.onOpen);
          socket.on("message", data => { const s = data.toString(); bytes += s.length; handles.onMessage(s); });
          socket.on("close", (_code, reason) => handles.onClose(reason.toString()));
          socket.on("error", error => handles.onClose(error.message));
          return socket;
        },
      });
    },
    async cost<T>(run: () => Promise<T>): Promise<Cost & { value: T }> {
      await new Promise(r => setTimeout(r, 60));
      await take();
      requests = 0; bytes = 0;
      const t = performance.now();
      const value = await run();
      const wallMs = performance.now() - t;
      // Include work the request left behind (a save's file write).
      await new Promise(r => setTimeout(r, 60));
      const { cpuMs, blockMs } = await take();
      return { wallMs, cpuMs, blockMs, requests, kB: bytes / 1024, value };
    },
    async stop() { const gone = new Promise(r => child.once("exit", r)); child.send("stop"); await gone; await rm(dataDir, { recursive: true, force: true }); },
  };
}

export async function serverFlows(fixture: Fixture, port: number): Promise<Record<string, Cost>> {
  const app = await serve(fixture, port);
  const out: Record<string, Cost> = {};
  const run = async <T>(name: string, flow: () => Promise<T>): Promise<T> => {
    const { value, ...cost } = await app.cost(flow);
    out[name] = cost;
    return value;
  };
  try {
    const main = await run("open Main (first)", () => app.connect(MODEL_ID));
    const listed = await run("list (nothing opened yet)", () => app.post({ action: "pullList" }));
    // The oldest open ones: other pull requests merged since they were submitted.
    const open = listed.pulls.filter(p => p.status === "open").sort((a, b) => a.number - b.number);
    const first = open[0]!, second = open[1]!;
    await run("open a PR (first)", () => app.post({ action: "pullGet", id: first.id, live: true }));
    await run("open a PR (again)", () => app.post({ action: "pullGet", id: first.id, live: true }));
    await run("open another PR", () => app.post({ action: "pullGet", id: second.id, live: true }));
    await run("back to the first PR", () => app.post({ action: "pullGet", id: first.id, live: true }));
    const pull = (await app.post({ action: "pullGet", id: first.id, live: true })).pull!;
    const compare = { action: "pullGet", id: first.id, live: true, compare: { branchHead: pull.branchHead, mainHead: pull.mainHead } };
    await run("open its changes", () => app.post(compare));
    await run("open its changes (again)", () => app.post(compare));
    for (const p of listed.pulls) await app.post({ action: "pullGet", id: p.id });
    await run("list (all opened)", () => app.post({ action: "pullList" }));
    const merged = listed.pulls.find(p => p.status === "merged") ?? first;
    const branch = await run("switch to a branch (first)", () => app.connect(`${MODEL_ID}~${merged.branchId}`));
    branch.close();
    await run("switch back to Main", async () => { (await app.connect(MODEL_ID)).close(); });
    await run("switch to a branch (again)", async () => { (await app.connect(`${MODEL_ID}~${merged.branchId}`)).close(); });
    await run("branch menu", async () => { await Promise.all([main.request({ type: "branch_list" }), app.post({ action: "pullList" })]); });
    await run("history graph", () => main.request({ type: "history_log", limit: 100, includeBranches: true }));
    let n = 0;
    const save = async () => {
      const saved = await main.edit({ type: "move_elements", ids: [`bench-part-${n++}`], delta: { x: 5, y: 0 } } as never, { idempotencyKey: `bench-save-${n}` });
      if (saved.status !== "saved") throw new Error(JSON.stringify(saved));
    };
    await run("one edit on Main saved", save);
    await run("the next edit on Main saved", save);
    await run("one comment saved", () => app.post({ action: "pullComment", id: first.id, version: first.version, body: "Noted." }));
    // One reviewer keeps a pull request open (it asks again every five seconds) while another person saves.
    await run("a PR left open, 3 saves on Main", async () => {
      for (let i = 0; i < 3; i += 1) { await save(); await app.post({ action: "pullGet", id: first.id, live: true }); }
    });
    main.close();
  } finally { await app.stop(); }
  return out;
}

if (require.main === module) void (async () => {
  const root = process.argv[2]!;
  const shapes = (JSON.parse(process.argv[3] ?? "[{}]") as Partial<Shape>[]).map(s => ({ ...TYPICAL, ...s }));
  const repeats = Number(process.argv[4] ?? 1);
  for (const shape of shapes) {
    const fixture = await buildFixture(root, shape);
    const runs: Record<string, Cost>[] = [];
    for (let i = 0; i < repeats; i += 1) runs.push(await serverFlows(fixture, 4100 + Math.floor(Math.random() * 800)));
    console.log(JSON.stringify({ shape, runs }));
  }
  process.exit(0);
})();
