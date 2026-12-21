/**
 * @jest-environment node
 *
 * Saving a view that hides one linked IFC element by its GlobalId
 * (`ReferenceDisplay.hiddenElements`, `views:linked_hidden_elements`) through
 * the model server, the way `documents.hideLinkedElements` and the editor's
 * right-click › Hide in this view land: a `set_view_properties` step in an
 * edit batch. A server and peers of this release store it; a server or a
 * connected peer from before the feature refuses it in words, and still takes
 * the rest of the view's linked display.
 */
import { DEFAULT_SETTINGS, LINKED_HIDDEN_ELEMENTS_UNREAD, VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE, executeCommand, withUpgradePolicy, type Actor, type Command, type ModelState, type Revision, type ViewElement } from "@permitzip/bim-kernel";
import { InMemoryCommitStore, PROTOCOL_FEATURES, Sequencer, SyncClient, SyncHub, clientProtocol, peerHas, serverProtocol, type CommitOutcome } from "../src";

const avery: Actor = { id: "user-avery", name: "Avery", kind: "human" };
const priya: Actor = { id: "user-priya", name: "Priya", kind: "human" };
const LINK = "showcase-rooms";
const WALL = "200000000000000000000E";

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

function seedModel(): ModelState {
  return withUpgradePolicy(() => true, () => {
    const m: ModelState = { modelId: "linked-hide-sync", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const made = executeCommand(m, {
      type: "create_3d_view", viewId: "v3", name: "Linked classrooms", lookFrom: "south_west",
      cropBox: { center: { x: 0, y: 0, z: 1500 }, halfSize: { x: 6000, y: 4000, z: 2000 }, rotationDeg: 0 },
      references: { [LINK]: { visible: true, halftone: true } },
    } as Command);
    if (!made.ok) throw new Error(made.error.message);
    return { ...made.model, revision: 1 as Revision };
  });
}

/** A client whose hello leaves out `strip` (an editor tab of an older release). */
function attach(hub: SyncHub, actor: Actor, id: string, strip?: string) {
  const outcomes: CommitOutcome[] = [];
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
    { onOutcome: (_req, outcome) => outcomes.push(outcome) },
    60_000,
    { clientSessionId: `${id}-session`, meter: null },
  );
  hub.join(conn, { actorId: actor.id, canWrite: true });
  client.opened();
  return { client, outcomes, close: () => hub.leave(conn) };
}

/** What the kit and the editor send: the view's whole linked display for that link, hidden elements included. */
const hide = (hiddenElements?: readonly string[]): Command => ({
  type: "batch_edits",
  commands: [{ type: "set_view_properties", viewId: "v3", props: { references: { [LINK]: { visible: true, halftone: true, ...(hiddenElements ? { hiddenElements } : {}) } } } }],
} as Command);

const stored = async (seq: Sequencer) => ((await seq.head()).elements.v3 as ViewElement).props?.references?.[LINK];

describe("hidden linked elements through the model server", () => {
  it("is advertised by both peers of this release", () => {
    expect(PROTOCOL_FEATURES.viewsLinkedHiddenElements).toBe(VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE);
    expect(peerHas(clientProtocol(), VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE)).toBe(true);
    expect(peerHas(serverProtocol(), VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE)).toBe(true);
  });

  it("saves a hidden linked element when the server and every peer are of this release", async () => {
    const seq = await Sequencer.start(new InMemoryCommitStore(seedModel()));
    const hub = new SyncHub(seq);
    const fresh = attach(hub, avery, "fresh");
    await settle();
    fresh.client.submit(hide([WALL]));
    await settle();
    expect(fresh.outcomes[0]?.status).toBe("committed");
    expect((await stored(seq))?.hiddenElements).toEqual([WALL]);
    // Shown again: the field goes.
    fresh.client.submit(hide());
    await settle();
    expect(fresh.outcomes[1]?.status).toBe("committed");
    expect((await stored(seq))?.hiddenElements).toBeUndefined();
    fresh.close();
  });

  it("refuses it in words while an older editor is connected, and still saves the rest", async () => {
    const seq = await Sequencer.start(new InMemoryCommitStore(seedModel()));
    const hub = new SyncHub(seq);
    const fresh = attach(hub, avery, "fresh");
    const older = attach(hub, priya, "older", VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE);
    await settle();
    fresh.client.submit(hide([WALL]));
    await settle();
    const refused = fresh.outcomes[0];
    expect(refused?.status).toBe("rejected");
    if (refused?.status === "rejected") expect(refused.error.message).toContain(LINKED_HIDDEN_ELEMENTS_UNREAD);
    expect((await stored(seq))?.hiddenElements).toBeUndefined();
    // Once it leaves, the same edit saves.
    older.close();
    await settle();
    fresh.client.submit(hide([WALL]));
    await settle();
    expect(fresh.outcomes[1]?.status).toBe("committed");
    expect((await stored(seq))?.hiddenElements).toEqual([WALL]);
    fresh.close();
  });

  it("refuses it on a model server that doesn't advertise the feature (a deploy from before it)", async () => {
    const seq = await Sequencer.start(new InMemoryCommitStore(seedModel()));
    const base = serverProtocol();
    const hub = new SyncHub(seq, { protocol: { ...base, features: base.features.filter((f) => f !== VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE) } });
    const fresh = attach(hub, avery, "fresh");
    await settle();
    // The client decides the way the server will, so the edit is refused before it is sent (the hosted refusal).
    const sent = fresh.client.submit(hide([WALL]));
    expect(sent.ok).toBe(false);
    if (!sent.ok) expect(sent.error.message).toContain(LINKED_HIDDEN_ELEMENTS_UNREAD);
    await settle();
    expect(fresh.outcomes).toEqual([]);
    expect((await stored(seq))?.hiddenElements).toBeUndefined();
    fresh.close();
  });
});
