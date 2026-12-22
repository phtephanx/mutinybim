/**
 * @jest-environment node
 *
 * A large model used to arrive as one message, which a page sees only when
 * its last byte is here: a slow download looked like a dead line, was given
 * up and began again. It now comes in parts to a client that reads them.
 */
import type { Actor, ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { InMemoryBranchHost, PROTOCOL_FEATURES, SyncClient, SyncHub, clientProtocol } from "../src";
import { WELCOME_PART_CHARS } from "../src/hub";

const sam: Actor = { id: "sam", name: "Sam \u{1F3D7} née Å", kind: "human" };
const levels = 3000;
const large: ModelState = {
  modelId: "m-large", revision: 0 as ModelState["revision"], connections: [], settings: DEFAULT_SETTINGS,
  elements: Object.fromEntries(Array.from({ length: levels }, (_, i) => [`L${i}`, { id: `L${i}`, kind: "level", name: `Level ${i} \u{1F3E2} é "quoted" ${"x".repeat(200)}`, elevationMm: i, revision: 0 }])) as unknown as ModelState["elements"],
};

async function served(model: ModelState) {
  const host = await InMemoryBranchHost.start(model);
  const copy = (await host.open(model.modelId))!;
  return { hub: new SyncHub(copy.sequencer) };
}
const flush = async () => { for (let i = 0; i < 50; i += 1) await new Promise(resolve => setImmediate(resolve)); };

test("a client that reads parts gets the same model, and hears how much of it is here", async () => {
  const { hub } = await served(large);
  const frames: string[] = [];
  const shares: number[] = [];
  let shown: ModelState | null = null;
  const conn = { id: "c1", send: (data: string) => { frames.push(data); client.receive(data); } };
  const client: SyncClient = new SyncClient({ send: data => void hub.handle(conn, data), close: () => undefined }, sam,
    { onModelArriving: share => shares.push(share), onView: view => { shown = view; } }, 0, { modelId: large.modelId });
  hub.join(conn);
  client.opened();
  await flush();
  const parts = frames.filter(frame => frame.startsWith('{"type":"welcome_part"'));
  expect(parts.length).toBeGreaterThan(2);
  expect(hub.metrics.joins[0]?.bytes).toBe(parts.reduce((total, frame) => total + frame.length, 0));
  expect(frames.some(frame => frame.startsWith('{"type":"welcome",'))).toBe(false);
  expect(shares).toEqual(parts.map((_, i) => (i + 1) / parts.length));
  expect(shown!.elements).toEqual(large.elements);
  expect(client.confirmedModel()?.revision).toBe(0);

  // A connection lost half way: what it had is not joined to the next one's.
  shares.length = 0;
  for (const part of parts.slice(0, 2)) client.receive(part);
  for (const part of parts) client.receive(part);
  expect(shares.at(-1)).toBe(1);
  expect(shares).toHaveLength(parts.length + 2);
  // Parts whose beginning this client missed are left alone.
  shares.length = 0;
  for (const part of parts.slice(1)) client.receive(part);
  expect(shares).toEqual([]);
  expect(client.confirmedModel()?.elements).toEqual(large.elements);
  client.closed();
});

test("an older client, and a small model, still get one whole message", async () => {
  const { hub } = await served(large);
  const frames: string[] = [];
  const old = { id: "old", send: (data: string) => { frames.push(data); } };
  hub.join(old);
  const protocol = clientProtocol();
  await hub.handle(old, JSON.stringify({ type: "hello", actor: sam, lastRevision: -1, token: "t", modelId: large.modelId,
    protocol: { ...protocol, features: protocol.features.filter(feature => feature !== PROTOCOL_FEATURES.welcomeParts) } }));
  await flush();
  const whole = frames.find(frame => frame.startsWith('{"type":"welcome",'))!;
  expect(whole.length).toBeGreaterThan(WELCOME_PART_CHARS);

  const small = await served({ ...large, elements: {} });
  const few: string[] = [];
  const fresh = { id: "new", send: (data: string) => { few.push(data); } };
  small.hub.join(fresh);
  await small.hub.handle(fresh, JSON.stringify({ type: "hello", actor: sam, lastRevision: -1, token: "t", modelId: large.modelId, protocol }));
  await flush();
  expect(few.some(frame => frame.startsWith('{"type":"welcome",'))).toBe(true);
});

test("a missing or inconsistent piece cannot complete an old transfer or deliver a different kind of message", () => {
  const writes: boolean[] = [];
  const client = new SyncClient({ send: () => undefined, close: () => undefined }, sam, {
    onWriteAccess: (canWrite) => writes.push(!!canWrite),
  });
  const part = (index: number, text: string, count = 2) => client.receive(JSON.stringify({ type: "welcome_part", count, index, text }));
  const first = '{"type":"welcome","model":';
  const last = JSON.stringify({ ...large, elements: {} }) + "}";
  try {
    client.opened();
    part(0, first);
    client.closed();
    client.opened();
    part(1, last);
    expect(client.confirmedModel()).toBeNull();
    part(0, first, 3);
    part(1, last);
    expect(client.confirmedModel()).toBeNull();
    part(0, first);
    part(2, "skipped", 3);
    part(1, last);
    expect(client.confirmedModel()).toBeNull();
    part(0, '{"type":"model_access",');
    part(1, '"canWrite":true}');
    expect(writes).toEqual([]);
    part(0, first);
    part(1, last);
    expect(client.confirmedModel()?.modelId).toBe(large.modelId);
  } finally {
    client.dispose();
  }
});
