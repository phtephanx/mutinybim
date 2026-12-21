// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";
import { canonicalJson, type Command, type ModelState } from "@permitzip/bim-kernel";
import { SyncClient, type ServerMessage } from "../src";

export type Profile = { ticks: number; seed: number; peers: number; freezeMs: number };
export const now = () => Number(process.hrtime.bigint()) / 1e6;
export const digest = (model: ModelState) => createHash("sha256").update(canonicalJson(model)).digest("hex");
export const tickMs = 500;
export const names = ["command", "outcome", "presence"] as const;
export const phase = (ticks: number) => ({
  leave: Math.floor(ticks / 2) - 2, rejoin: Math.floor(ticks / 2) + 2,
  slow: Math.floor(ticks * 2 / 3), recovery: Math.floor(ticks * 5 / 6),
});

export function schedule({ ticks, seed, peers }: Profile) {
  const p = phase(ticks);
  const ids = Array.from({ length: peers }, (_, i) => i);
  const created = new Set<number>();
  const hash = createHash("sha256");
  let state = seed;
  const rows = Array.from({ length: ticks }, (_, i) => {
    const active = ids.filter(id => id < Math.ceil(peers / 2) || i < p.leave || i >= p.rejoin);
    // Peer zero keeps sending presence while it reads slowly. Avoid making
    // its stale local view a precondition for another command in that phase.
    const authors = i >= p.slow && i < p.recovery + 4 ? active.slice(1) : active;
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const author = authors[state % authors.length]!;
    const viewId = "v-" + author;
    const edit: Command = i === 0 ? { type: "create_level", levelId: "l1", name: "Soak", elevationMm: 0 }
      : created.has(author) ? { type: "set_view_properties", viewId, props: { scale: 1000 + i } }
      : { type: "create_view", viewId, name: "Plan " + author, viewType: "floor_plan", props: { level: "Soak" } };
    if (i) created.add(author);
    const key = "c-" + String(i).padStart(8, "0");
    hash.update(JSON.stringify([key, author, edit]));
    return { active, author, edit, key };
  });
  return { rows, hash: hash.digest("hex") };
}

export function percentiles(ms: number[]) {
  ms.sort((a, b) => a - b);
  const q = (p: number) => ms.length ? +ms[Math.ceil(p * ms.length) - 1]!.toFixed(3) : null;
  return { n: ms.length, p50: q(.5), p95: q(.95), p99: q(.99), max: q(1) };
}

type Receipt = { key: string; revision: number };

export function checkOutcomeRevisions(keysByRevision: readonly string[], receipts: readonly Receipt[]) {
  // The hub starts at revision zero. Different authors may commit in a different order from the schedule.
  const mismatches = receipts.filter(({ key, revision }) =>
    !Number.isInteger(revision) || keysByRevision[revision - 1] !== key).length;
  return { checked: receipts.length, mismatches, ok: receipts.length === keysByRevision.length && mismatches === 0 };
}

class Ledger {
  readonly pending = new Set<string>();
  readonly seen = new Set<string>();
  readonly latency: number[] = [];
  private readonly last = new Map<string, number>();
  duplicates = 0;
  orderingViolations = 0;
  unexpected = 0;
  expect(peer: number, key: string) { this.pending.add(peer + "/" + key); }
  receive(peer: number, key: string, seq: number, elapsed: number, stream = "") {
    const id = peer + "/" + key;
    if (this.seen.has(id)) { this.duplicates++; return false; }
    if (!this.pending.delete(id)) { this.unexpected++; return false; }
    this.seen.add(id);
    const channel = peer + "/" + stream;
    const last = this.last.get(channel) ?? -1;
    if (seq <= last) this.orderingViolations++;
    this.last.set(channel, Math.max(last, seq));
    this.latency.push(elapsed);
    return true;
  }
  result() {
    return { latency: this.latency, duplicates: this.duplicates, unexpected: this.unexpected,
      orderingViolations: this.orderingViolations, drops: this.pending.size };
  }
}

export async function generator(profile: Profile, port: number, ids: number[]) {
  const { rows, hash } = schedule(profile);
  const { peers, ticks } = profile;
  const phases = phase(ticks);
  const command = new Ledger(), outcome = new Ledger(), presence = new Ledger();
  const receipts: Receipt[] = [];
  const otherPeers = { baseline: [] as number[], slow: [] as number[], recovery: [] as number[] };
  const catchUp: { peer: number; from: number; to: number; ms: number }[] = [];
  const lag: number[] = [], scheduleLag: number[] = [];
  let start = Infinity, pauses = 0, fault = "";
  const fail = (reason: unknown) => { fault ||= String(reason); };
  for (const { active, author, key } of rows) {
    const i = Number(key.slice(2));
    for (const id of ids) if (active.includes(id)) {
      command.expect(id, key);
      if (id === author) outcome.expect(id, key);
      for (const sender of active) if (sender !== id) presence.expect(id, sender + "/" + i);
    }
  }
  const waitFor = async (ok: () => boolean) => {
    const deadline = now() + 10000;
    while (!ok() && !fault && now() < deadline) await sleep(5);
    if (fault) throw Error(fault);
    return ok();
  };
  const clients = ids.map(id => {
    const name = "peer-" + id;
    const storm = id >= Math.ceil(peers / 2);
    const keys: (string | null)[] = [];
    let socket: WebSocket;
    let live = false;
    const client = new SyncClient({ send: data => socket.send(data), close: () => socket?.close() },
      { kind: "human", name, id: name }, { onDenied: fail }, 10000, { modelId: "local-soak", clientSessionId: "session-" + name });
    function connect(rejoin: boolean) {
      const from = client.confirmedRevision();
      const opened = now();
      const ws = socket = new WebSocket("ws://127.0.0.1:" + port + "/sync");
      ws.on("error", fail);
      ws.on("open", () => client.opened());
      ws.on("close", () => { if (socket === ws && live) fail("Unexpected disconnect " + name); });
      ws.on("message", data => {
        if (socket !== ws) return;
        const arrived = now();
        const raw = data.toString();
        const msg = JSON.parse(raw) as ServerMessage;
        if (msg.type === "changeset") {
          const cs = msg.changeset;
          const i = Number(cs.idempotencyKey.slice(2));
          const ms = arrived - (start + i * tickMs);
          if (cs.revision !== keys.length + 1) command.orderingViolations++;
          keys.push(cs.idempotencyKey);
          if (command.receive(id, cs.idempotencyKey, i, ms, cs.actor.id) && id !== 0) {
            const bucket = i < phases.slow ? "baseline" : i < phases.recovery ? "slow" : "recovery";
            otherPeers[bucket].push(ms);
          }
        } else if (msg.type === "outcome") {
          const i = Number(msg.idempotencyKey.slice(2));
          outcome.receive(id, msg.idempotencyKey, i, arrived - (start + i * tickMs));
          if (msg.outcome.status === "committed") receipts.push({ key: msg.idempotencyKey, revision: msg.outcome.revision });
          else fail(JSON.stringify(msg.outcome));
        } else if (msg.type === "presence" && msg.presence.activity.kind === "working") {
          const key = msg.presence.activity.note;
          const i = Number(key.split("/")[1]);
          // The welcome snapshot repeats the last presence from each other sender.
          if (!rejoin || i >= phases.rejoin) presence.receive(id, key, i, arrived - (start + i * tickMs), msg.presence.actor.id);
        } else if (msg.type === "error" || msg.type === "denied") fail(raw);
        client.receive(raw);
        if (msg.type === "welcome") {
          live = true;
          const to = client.confirmedRevision();
          if (rejoin) {
            catchUp.push({ peer: id, from, to, ms: now() - opened });
            // Snapshot coverage is distinct from individual changeset deliveries.
            if (from !== keys.length || to < from) command.orderingViolations++;
            while (keys.length < to) keys.push(null);
          }
        }
        if (id === 0 && arrived >= start + phases.slow * tickMs &&
            arrived < start + phases.recovery * tickMs && !ws.isPaused) {
          pauses++;
          ws.pause();
          setTimeout(() => ws.resume(), 500);
        }
      });
    }
    connect(false);
    return {
      id, storm, client, keys, ready: () => live,
      leave() { live = false; client.closed(); socket.terminate(); },
      rejoin() { connect(true); },
      dispose() { live = false; client.dispose(); socket.terminate(); },
    };
  });
  if (!await waitFor(() => clients.every(p => p.ready()))) throw Error("Initial welcome timed out");
  return async (at: number) => {
    start = at;
    let last = now();
    const interval = setInterval(() => {
      const t = now();
      if (t >= start && t <= start + ticks * tickMs) lag.push(Math.max(0, t - last - 20));
      last = t;
    }, 20);
    // Neither responses nor welcome messages pace the schedule.
    for (const c of clients) if (c.storm) {
      setTimeout(() => c.leave(), start + phases.leave * tickMs - 250 - now());
      setTimeout(() => c.rejoin(), start + phases.rejoin * tickMs - 250 - now());
    }
    try {
      for (const [i, { active, author, edit, key }] of rows.entries()) {
        const due = start + i * tickMs;
        while (now() < due) await sleep(Math.max(1, due - now()));
        scheduleLag.push(now() - due);
        if (fault) throw Error(fault);
        for (const c of clients) if (active.includes(c.id)) {
          if (author === c.id) {
            const r = c.client.submit(edit, { idempotencyKey: key });
            if (!r.ok) fail(r.error.message);
          }
          c.client.publishPresence({ kind: "working", note: c.id + "/" + i });
        }
      }
      await sleep(Math.max(0, start + ticks * tickMs - now()));
      await waitFor(() => !(command.pending.size || presence.pending.size || outcome.pending.size));
      const elapsedMs = now() - start;
      const peersDone = clients.map(c => ({ id: c.id, keys: c.keys, revision: c.client.confirmedRevision(),
        digest: digest(c.client.confirmedModel()!), pending: c.client.pendingCount(), live: c.ready() }));
      return { ids, hash, elapsedMs, peersDone, receipts, lag, scheduleLag, catchUp, pauses, otherPeers,
        command: command.result(), outcome: outcome.result(), presence: presence.result() };
    } finally {
      clearInterval(interval);
      for (const c of clients) c.dispose();
    }
  };
}

export type Shard = Awaited<ReturnType<Awaited<ReturnType<typeof generator>>>>;
