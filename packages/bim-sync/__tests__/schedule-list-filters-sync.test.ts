/**
 * @jest-environment node
 *
 * Saving a schedule filter with a list of values (`in`, `not_in`,
 * `schedules:list_filters`, #1296) through the model server. A server and
 * peers of this release store it; while an older page is connected it is
 * refused in words, because that page can't draw the schedule.
 */
import { DEFAULT_SETTINGS, SCHEDULES_LIST_FILTERS_FEATURE, executeCommand, type Actor, type Command, type ModelState, type Revision, type ScheduleDefinitionV2, type ScheduleFilter, type ViewElement } from "@permitzip/bim-kernel";
import { InMemoryCommitStore, PROTOCOL_FEATURES, Sequencer, SyncClient, SyncHub, clientProtocol, peerHas, serverProtocol, type CommitOutcome } from "../src";

const avery: Actor = { id: "user-avery", name: "Avery", kind: "human" };
const priya: Actor = { id: "user-priya", name: "Priya", kind: "human" };
const LIST: ScheduleFilter = { path: "mark", op: "in", value: ["B-01", "B-02"] };

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

const definition = (filters: readonly ScheduleFilter[]): ScheduleDefinitionV2 => ({
  name: "Equipment", source: { kind: "classes", classes: ["mep.equipment"], includeSubclasses: true },
  columns: [{ id: "mark", kind: "field", path: "mark" }],
  filters, sort: [], groups: [], grandTotals: false, itemize: true,
  presentation: { kind: "list" }, display: { textSizeMm: 2.5, emptyText: "NONE" },
});

function seedModel(): ModelState {
  const m: ModelState = { modelId: "list-filter-sync", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = executeCommand(m, { type: "create_view", viewId: "sched", name: "Equipment", viewType: "schedule", props: { scheduleV2: definition([]) } } as Command);
  if (!made.ok) throw new Error(made.error.message);
  return { ...made.model, revision: 1 as Revision };
}

/** A client whose hello leaves out `strip` (an editor tab of an older release). */
function attach(hub: SyncHub, actor: Actor, id: string, strip?: string) {
  const outcomes: CommitOutcome[] = [];
  const denials: string[] = [];
  const conn = { id, send: (data: string) => client.receive(data) };
  const toServer = (data: string) => {
    if (!strip) return data;
    const msg = JSON.parse(data) as { type?: string; protocol?: { version: number; features: string[] } };
    if (msg.type !== "hello" || !msg.protocol) return data;
    return JSON.stringify({ ...msg, protocol: { ...msg.protocol, features: msg.protocol.features.filter((f) => f !== strip) } });
  };
  const client: SyncClient = new SyncClient(
    { send: (data) => void hub.handle(conn, toServer(data)), close: () => hub.leave(conn) },
    actor,
    { onOutcome: (_req, outcome) => outcomes.push(outcome), onDenied: (reason) => denials.push(reason) },
    60_000,
    { clientSessionId: `${id}-session`, meter: null },
  );
  hub.join(conn, { actorId: actor.id, canWrite: true });
  client.opened();
  return { client, outcomes, denials, close: () => hub.leave(conn) };
}

const filter = (filters: readonly ScheduleFilter[]) => ({ type: "edit_schedule", viewId: "sched", steps: [{ op: "filter", filters }] }) as Command;
const stored = async (seq: Sequencer) => ((await seq.head()).elements.sched as ViewElement).props?.scheduleV2?.filters;

describe("schedule filters with several values through the model server", () => {
  it("is advertised by both peers of this release, and saved between them", async () => {
    expect(PROTOCOL_FEATURES.schedulesListFilters).toBe(SCHEDULES_LIST_FILTERS_FEATURE);
    expect(peerHas(clientProtocol(), SCHEDULES_LIST_FILTERS_FEATURE)).toBe(true);
    expect(peerHas(serverProtocol(), SCHEDULES_LIST_FILTERS_FEATURE)).toBe(true);
    const seq = await Sequencer.start(new InMemoryCommitStore(seedModel()));
    const fresh = attach(new SyncHub(seq), avery, "fresh");
    await settle();
    fresh.client.submit(filter([LIST]));
    await settle();
    expect(fresh.outcomes[0]?.status).toBe("committed");
    expect(await stored(seq)).toEqual([LIST]);
    fresh.close();
  });

  it("asks an older page to update when it joins after a list was saved", async () => {
    const seq = await Sequencer.start(new InMemoryCommitStore(seedModel()));
    const hub = new SyncHub(seq);
    const fresh = attach(hub, avery, "fresh");
    await settle();
    fresh.client.submit(filter([LIST]));
    await settle();
    expect(await stored(seq)).toEqual([LIST]);
    const older = attach(hub, priya, "older", SCHEDULES_LIST_FILTERS_FEATURE);
    await settle();
    expect(older.denials).toEqual([expect.stringContaining("list filter")]);
    fresh.client.submit(filter([]));
    await settle();
    expect(await stored(seq)).toEqual([]);
    older.close();
    fresh.close();
  });

  it("is refused in words while an older page is connected, which still takes one value, and saves once it leaves", async () => {
    const seq = await Sequencer.start(new InMemoryCommitStore(seedModel()));
    const hub = new SyncHub(seq);
    const fresh = attach(hub, avery, "fresh");
    const older = attach(hub, priya, "older", SCHEDULES_LIST_FILTERS_FEATURE);
    await settle();
    fresh.client.submit(filter([LIST]));
    await settle();
    const refused = fresh.outcomes[0];
    expect(refused?.status === "rejected" ? refused.error.message : refused?.status).toContain("Schedule filters with several values can't be saved yet");
    expect(await stored(seq)).toEqual([]);
    fresh.client.submit(filter([{ path: "mark", op: "equals", value: "B-01" }]));
    await settle();
    expect(fresh.outcomes[1]?.status).toBe("committed");
    older.close();
    await settle();
    fresh.client.submit(filter([LIST]));
    await settle();
    expect(fresh.outcomes[2]?.status).toBe("committed");
    expect(await stored(seq)).toEqual([LIST]);
    fresh.close();
  });
});

it("keeps older pages from silently restoring an automatic Count column", async () => {
  const feature = PROTOCOL_FEATURES.scheduleAutoCount;
  expect(peerHas(clientProtocol(), feature)).toBe(true);
  expect(peerHas(serverProtocol(), feature)).toBe(true);
  const seq = await Sequencer.start(new InMemoryCommitStore(seedModel()));
  const hub = new SyncHub(seq);
  const fresh = attach(hub, avery, "fresh");
  const old = attach(hub, priya, "old", feature);
  await settle();
  const grouped = { ...definition([]), itemize: false };
  fresh.client.submit({ type: "set_view_properties", viewId: "sched", props: { scheduleV2: grouped } });
  await settle();
  expect(fresh.outcomes[0]?.status).toBe("committed");
  const change = (show: boolean): Command => ({ type: "edit_schedule", viewId: "sched", steps: [{ op: "auto_count", show }] });
  fresh.client.submit(change(false));
  await settle();
  expect(fresh.outcomes[1]?.status).toBe("rejected");
  old.close();
  await settle();
  fresh.client.submit(change(false));
  await settle();
  expect(fresh.outcomes[2]?.status).toBe("committed");
  const late = attach(hub, priya, "late", feature);
  await settle();
  expect(late.denials).toEqual([expect.stringContaining("automatic Count")]);
  late.close();
  fresh.client.submit(change(true));
  await settle();
  expect(fresh.outcomes[3]?.status).toBe("committed");
  const again = attach(hub, priya, "again", feature);
  await settle();
  expect(again.denials).toEqual([]);
  const previous = (await seq.head()).revision;
  const undo = { type: "undo", revision: previous } as const;
  expect(fresh.client.submit(undo).ok).toBe(true);
  await settle();
  expect(fresh.outcomes[4]?.status).toBe("rejected");
  expect((await seq.head()).revision).toBe(previous);
  again.close();
  await settle();
  expect(fresh.client.submit(undo).ok).toBe(true);
  await settle();
  expect(fresh.outcomes[5]?.status).toBe("committed");
  const restored = await seq.head();
  expect((restored.elements.sched as ViewElement).props?.scheduleV2?.showAutoCount).toBe(false);
  expect(fresh.client.submit({ type: "undo", revision: restored.revision }).ok).toBe(true);
  await settle();
  expect(fresh.outcomes[6]?.status).toBe("committed");
  expect((await seq.head()).elements.sched).toMatchObject({ props: { scheduleV2: grouped } });
  expect(((await seq.head()).elements.sched as ViewElement).props?.scheduleV2?.showAutoCount).toBeUndefined();
  fresh.close();
});
