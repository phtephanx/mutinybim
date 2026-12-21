// SPDX-License-Identifier: Apache-2.0
// The host runs in a separate process so the latency ledger and N clients
// cannot inflate the hub's RSS. Only lifecycle and measurements use IPC.
import { fork, type ChildProcess } from "node:child_process";
import { arch, cpus, platform, release, totalmem } from "node:os";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { WebSocketServer } from "ws";
import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { InMemoryCommitStore, Sequencer, SyncHub } from "../src";
import { checkOutcomeRevisions, digest, generator, names, now, percentiles, phase, schedule, tickMs, type Profile, type Shard } from "./soak-workload";

type Sample = { elapsedMs: number; heapUsed: number; rss: number; bufferedBytes: number };
type Snapshot = { revision: number; digest: string; memory: Sample[]; keysByRevision: string[]; peakBufferedBytes: number };

async function serve() {
  const modelId = "local-soak";
  const initial: ModelState = { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const sequencer = await Sequencer.start(new InMemoryCommitStore(initial));
  const hub = new SyncHub(sequencer);
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/sync" });
  let next = 0;
  wss.on("connection", socket => {
    const conn = { id: String(++next), send: (data: string) => socket.send(data) };
    hub.join(conn);
    let queue = Promise.resolve();
    socket.on("message", bytes => {
      queue = queue.then(() => hub.handle(conn, bytes.toString()));
    });
    socket.on("close", () => void queue.then(() => hub.leave(conn)));
  });
  await once(wss, "listening");
  const addr = wss.address();
  if (!addr || typeof addr === "string") throw Error("No loopback port");
  let start = 0, peakBufferedBytes = 0;
  const memory: Sample[] = [];
  const buffered = () => Array.from(wss.clients).reduce((sum, socket) => sum + socket.bufferedAmount, 0);
  const sample = () => {
    const { heapUsed, rss } = process.memoryUsage();
    memory.push({ elapsedMs: Math.round(now() - start), heapUsed, rss, bufferedBytes: buffered() });
  };
  process.send!(addr.port);
  const [{ at, profile }] = await once(process, "message") as [{ at: number; profile: Profile }];
  start = at;
  const timers: NodeJS.Timeout[] = [];
  const later = (action: () => void, ms: number) => timers.push(setTimeout(action, ms + at - now()));
  later(() => {
    sample();
    timers.push(setInterval(sample, 10000), setInterval(() => {
      peakBufferedBytes = Math.max(peakBufferedBytes, buffered());
    }, 100));
  }, 0);
  const phases = phase(profile.ticks);
  for (const i of [phases.slow, phases.recovery]) later(sample, i * tickMs);
  // Inject the stall in the hub process alone. Start just before a scheduled send.
  if (profile.freezeMs) later(() => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, profile.freezeMs);
  }, Math.floor(profile.ticks / 8) * tickMs - 25);
  await once(process, "message");
  for (const timer of timers) clearTimeout(timer);
  sample();
  const head = await sequencer.head();
  const keysByRevision = (await sequencer.changesSince(0)).map(cs => cs.idempotencyKey);
  process.send!({ revision: head.revision, digest: digest(head), memory, keysByRevision, peakBufferedBytes });
}

async function worker() {
  const [{ profile, port, ids }] = await once(process, "message") as [{ profile: Profile; port: number; ids: number[] }];
  const run = await generator(profile, port, ids);
  process.send!("ready");
  const [at] = await once(process, "message");
  process.send!(await run(at));
}

function receive<T>(child: ChildProcess, timeoutMs = 120000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => fail(Error("Child timed out")), timeoutMs);
    function clean() {
      clearTimeout(timeout);
      child.off("message", message);
      child.off("exit", fail);
      child.off("error", fail);
    }
    function message(value: T) { clean(); resolve(value); }
    function fail(reason: unknown) { clean(); reject(Error("Soak child stopped: " + String(reason))); }
    child.once("message", message);
    child.once("exit", fail);
    child.once("error", fail);
  });
}

function report(profile: Profile, shards: Shard[], hub: Snapshot) {
  const { ticks, peers } = profile;
  const plan = schedule(profile);
  const keys = new Set(hub.keysByRevision);
  const missing = plan.rows.filter(row => !keys.has(row.key)).length;
  const duplicates = hub.keysByRevision.length - keys.size;
  const differences = hub.keysByRevision.filter((key, i) => plan.rows[i]?.key !== key).length;
  const outcomeRevisions = checkOutcomeRevisions(hub.keysByRevision, shards.flatMap(s => s.receipts));
  const clients = shards.flatMap(s => s.peersDone);
  let mismatches = 0, recovered = 0;
  for (const c of clients) {
    c.keys.forEach((key, i) => {
      if (key === null) recovered++;
      else if (key !== hub.keysByRevision[i]) mismatches++;
    });
  }
  const catchUp = shards.flatMap(s => s.catchUp);
  const storm = { samples: catchUp, ...percentiles(catchUp.map(c => c.ms)), recovered, missing, duplicates, mismatches };
  const converged = new Set(clients.map(c => c.id)).size === peers && hub.revision === ticks &&
    hub.keysByRevision.length === ticks && shards.every(s => s.hash === plan.hash) &&
    clients.every(c => c.live && c.pending === 0 && c.revision === ticks && c.keys.length === ticks && c.digest === hub.digest);
  function merge(kind: typeof names[number]) {
    const rows = shards.map(s => s[kind]);
    const sum = (key: "drops" | "duplicates" | "orderingViolations" | "unexpected") => rows.reduce((n, r) => n + r[key], 0);
    // Raw samples cross IPC after the last tick. Never average shard quantiles.
    const latency = rows.flatMap(r => r.latency);
    return { ...percentiles(latency), expected: latency.length + sum("drops"), drops: sum("drops"), duplicates: sum("duplicates"),
      orderingViolations: sum("orderingViolations"), unexpected: sum("unexpected") };
  }
  const latencyMs = { command: merge("command"), outcome: merge("outcome"), presence: merge("presence") };
  const eventLoopLagMs = percentiles(shards.flatMap(s => s.lag));
  const schedulingLagMs = percentiles(shards.flatMap(s => s.scheduleLag));
  const flagged = shards.some(s => (percentiles(s.lag).p99 ?? Infinity) > 50 || (percentiles(s.scheduleLag).max ?? Infinity) > 250);
  const period = (key: keyof Shard["otherPeers"]) => percentiles(shards.flatMap(s => s.otherPeers[key]));
  const slowConsumer = {
    peer: 0, pauseMs: 500, pauses: shards.reduce((n, s) => n + s.pauses, 0),
    otherPeerCommandMs: { baseline: period("baseline"), slow: period("slow"), recovery: period("recovery") },
    rssDeltaBytes: hub.memory.at(-1)!.rss - hub.memory[0]!.rss,
    heapDeltaBytes: hub.memory.at(-1)!.heapUsed - hub.memory[0]!.heapUsed,
    limitation: "Finite observations only. Inspect hub.memory and buffered bytes. Unbounded growth cannot be inferred from a finite peak.",
  };
  const ok = converged && outcomeRevisions.ok && slowConsumer.pauses > 0 && !missing && !duplicates && !mismatches &&
    new Set(catchUp.map(c => c.peer)).size === Math.floor(peers / 2) && catchUp.length === Math.floor(peers / 2) &&
    names.every(k => {
      const m = latencyMs[k];
      return !(m.drops || m.duplicates || m.orderingViolations || m.unexpected);
    });
  return {
    ok, ...profile, elapsedMs: Math.round(Math.max(...shards.map(s => s.elapsedMs))), commandStreamSha256: plan.hash,
    machine: { cpu: cpus()[0]?.model, ramBytes: totalmem(), platform: platform(), release: release(), arch: arch(), node: process.version,
      peersPerProcess: shards.map(s => s.ids.length) },
    mix: { tickMs, editsPerTick: 1, presencePerActivePeer: 1, ...phase(ticks) },
    latencyMs, outcomeRevisions, scheduleDifferences: differences, schedulingLagMs, eventLoopLagMs, flagged,
    generators: shards.map(s => ({ ids: s.ids, lagMs: percentiles(s.lag), scheduleMs: percentiles(s.scheduleLag) })),
    slowConsumer, storm, converged, hub,
  };
}

async function main() {
  const { values } = parseArgs({ options: { peers: { type: "string", default: "8" }, minutes: { type: "string", default: "5" },
    seed: { type: "string", default: "1" }, out: { type: "string", default: "tmp/soak" },
    "freeze-ms": { type: "string", default: "0" } } });
  const peers = Number(values.peers), ticks = Math.round(Number(values.minutes) * 120), seed = Number(values.seed);
  const freezeMs = Number(values["freeze-ms"]);
  if (!Number.isInteger(peers) || peers < 4 || peers > 64 || !Number.isInteger(ticks) || ticks < 24 || ticks > 3600 ||
      !Number.isInteger(freezeMs) || freezeMs < 0 || freezeMs > 2000 ||
      !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || ticks * peers ** 2 > 3000000)
    throw Error("Use 4–64 peers, 12 s–30 min, uint32 seed, 0–2000 ms stall and at most 3M planned deliveries.");
  const profile = { peers, ticks, seed, freezeMs };
  const spawn = (role: string) => fork(process.argv[1]!, [role], { serialization: "advanced" });
  const host = spawn("--host");
  const workers: ChildProcess[] = [];
  try {
    const port = await receive<number>(host);
    const count = Math.max(2, Math.ceil(peers / 8));
    await Promise.all(Array.from({ length: count }, async (_, i) => {
      const child = spawn("--generator");
      workers.push(child);
      const ready = receive<string>(child);
      child.send({ profile, port, ids: Array.from({ length: peers }, (_, id) => id).filter(id => id % count === i) });
      if (await ready !== "ready") throw Error("Generator not ready");
    }));
    const at = now() + 1000;
    host.send({ profile, at });
    const shards = await Promise.all(workers.map(child => {
      const result = receive<Shard>(child, ticks * tickMs + 60000);
      child.send(at);
      return result;
    }));
    const head = receive<Snapshot>(host);
    host.send("end");
    const r = report(profile, shards, await head);
    const md = ["| Message | n | p50 ms | p95 ms | p99 ms | max ms | order | dup | drop | unexpected |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
      ...names.map(kind => {
        const m = r.latencyMs[kind];
        return "| " + [kind,m.n,m.p50,m.p95,m.p99,m.max,m.orderingViolations,m.duplicates,m.drops,m.unexpected].join(" | ") + " |";
      }),
      "", `${peers} peers, ${r.elapsedMs} ms, seed ${seed}, revision ${r.hub.revision}, converged ${r.converged}.`,
      `Outcome revisions checked: ${r.outcomeRevisions.checked}. Mismatches: ${r.outcomeRevisions.mismatches}.`,
      `Generator lag p99 ${r.eventLoopLagMs.p99} ms. ${r.flagged ? "HIGH GENERATOR LAG." : "Within lag thresholds."}`,
      `Rejoins p50/p95 ${r.storm.p50}/${r.storm.p95} ms. Peak sampled hub RSS ${(Math.max(...r.hub.memory.map(m => m.rss))/1048576).toFixed(1)} MiB.`,
      `Other peers' command p95 before/during/after slow reads (ms) ${Object.values(r.slowConsumer.otherPeerCommandMs).map(x => x.p95).join(" / ")}.`, ""].join("\n");
    await mkdir(values.out, { recursive: true });
    await writeFile(join(values.out, "soak.json"), JSON.stringify(r, null, 2) + "\n");
    await writeFile(join(values.out, "soak.md"), md);
    console.log(md);
    if (!r.ok) process.exitCode = 1;
  } finally {
    for (const child of [host, ...workers]) child.kill();
  }
}
if (process.send) process.on("disconnect", () => process.exit(0));
const role = process.send && process.argv[2];
(role === "--host" ? serve() : role === "--generator" ? worker() : main()).catch(err => { console.error(err); process.exitCode = 1; if (process.send) process.disconnect(); });
