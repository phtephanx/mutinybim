/**
 * @jest-environment node
 *
 * Round 8 step 8b, lane M: the model server's merge preview and apply. It
 * recomputes the merge and who covers each part from the model it holds and
 * reads approvals from the host as the person, so a forged proposal or an
 * approval by the wrong person can't land a part. Fails on round 8's code:
 * there is no merge engine or merge message at all.
 */
import { partitionOf, type BimElement, type Changeset, type ModelState, type Responsibility } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { applyMerge, previewMerge, queryElements, MERGE_WORDS, type ApprovalSnapshot, type HistoryReader, type MainLander, type MergeApprovalSource, type MergeSides, type ProposalSnapshot } from "../src";

function el(id: string, discipline: string, extra: Record<string, unknown> = {}, version = 1): BimElement {
  // Minimal records: merge reads id, kind, partition, references and content.
  return { id, kind: "part", version, authoredRev: {}, partition: { level: "L1", zone: "Z1", discipline }, ...(extra.kind ? {} : { typeId: "pt", values: {} }), ...extra } as unknown as BimElement;
}

function cs(revision: number, elements: BimElement[]): Changeset {
  // Only the fields the merge engine reads.
  return { revision, elements, removedIds: [], addedConnections: [], removedConnections: [] } as unknown as Changeset;
}

/** A history from snapshots per revision (only the ids each test touches). */
function history(states: Record<number, Record<string, BimElement | null>>, changes: Changeset[]): HistoryReader {
  const revs = Object.keys(states).map(Number).sort((a, b) => a - b);
  return {
    headRevision: async () => revs[revs.length - 1] ?? 0,
    elementsAt: async (revision, ids) => {
      const at = [...revs].reverse().find((r) => r <= revision) ?? 0;
      const snap = states[at] ?? {};
      return Object.fromEntries(ids.map((id) => [id, snap[id] ?? null]));
    },
    changesBetween: async (from, to) => changes.filter((c) => c.revision > from && c.revision <= to),
  };
}

const ACCEPTED = "2026-11-01T05:00:00Z";
const rao: Responsibility = { id: "11111111-1111-4111-8111-111111111111", party: { kind: "person", ref: "u-rao", label: "J. Rao" }, discipline: "discipline_a", acceptedAt: ACCEPTED };
const example: Responsibility = { id: "22222222-2222-4222-8222-222222222222", party: { kind: "person", ref: "u-example", label: "K. Example" }, discipline: "discipline_b", acceptedAt: ACCEPTED };

function sides(): MergeSides {
  const base = { a1: el("a1", "discipline_a"), beam: el("beam", "discipline_b") };
  const onBranch = {
    a1: el("a1", "discipline_a", { mark: "A1 moved" }, 2),
    beam: el("beam", "discipline_b", { mark: "Beam deeper" }, 2),
    hanger: el("hanger", "discipline_a", { host: { kind: "element", elementId: "beam", stationMm: 100 } }),
  };
  const demo = createDemoModel("m8-branch");
  const head: ModelState = { ...demo, elements: onBranch, connections: [] };
  return {
    branch: { branchId: "lobby-b", name: "Lobby option B", baseRevision: 10, baseModelId: "site-1", state: "merge_proposed" },
    mainHistory: history({ 10: base }, []),
    branchHistory: history({ 10: base, 12: { ...base, a1: onBranch.a1 }, 13: onBranch }, [cs(12, [onBranch.a1]), cs(13, [onBranch.beam, onBranch.hanger])]),
    branchHead: head,
  };
}

function source(snapshot: Partial<ProposalSnapshot>): MergeApprovalSource {
  const base: ApprovalSnapshot = { responsibilities: [rao, example], approvals: [], leads: [], rules: {} };
  return {
    responsibilitiesFor: async () => base,
    proposalFor: async () => ({ ...base, proposal: { id: "p1", baseModelId: "site-1", branchId: "lobby-b", status: "open", proposedBy: "u-avery" }, ...snapshot }),
  };
}

function recordingLander(): MainLander & { readonly calls: string[][] } {
  const calls: string[][] = [];
  let rev = 20;
  return {
    calls,
    land: async ({ writes }) => {
      calls.push(writes.map((w) => w.elementId));
      return { ok: true, revision: ++rev };
    },
  };
}

const avery = { userId: "u-avery", token: "t", canEdit: true };

/** Each discipline's part digest, as the server previews it now. */
async function digests(): Promise<Record<string, string>> {
  const out = await previewMerge(sides(), source({}), avery);
  if (!out.ok) throw new Error(out.message);
  return Object.fromEntries(out.preview.parts.map((p) => [p.discipline, p.deltaDigest]));
}

function approval(r: Responsibility, ref: string, digest: string | undefined, seen = 13) {
  return { responsibilityId: r.id, approverRef: ref, approverLabel: r.party.label, decision: "approved" as const, seenBranchHead: seen, decidedAt: "2026-11-01T06:00:00Z", ...(digest ? { deltaDigest: digest } : {}) };
}

describe("m8 server merge", () => {
  it("passes a removed opening's host to checks without proposing to change that host", async () => {
    const branch = sides();
    const wall = el("wall", "discipline_a", { kind: "wall" });
    const cut = el("cut", "discipline_a", { kind: "opening", hostId: wall.id });
    const base = { wall, cut };
    const removal = { ...cs(11, []), removedIds: [cut.id] };
    const out = await previewMerge({
      ...branch,
      mainHistory: history({ 10: base }, []),
      branchHistory: history({ 10: base, 11: { wall } }, [removal]),
      branchHead: { ...branch.branchHead, elements: { wall } },
    }, source({}), avery);
    if (!out.ok) throw new Error(out.message);
    expect(out.preview.removedOpeningHostIds).toEqual(["wall"]);
    expect(out.preview.parts.flatMap(p => p.elementIds)).toEqual(["cut"]);
  });

  it("previews parts by who approves them, with the newest branch revision per part", async () => {
    const out = await previewMerge(sides(), source({}), avery);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const byDiscipline = Object.fromEntries(out.preview.parts.map((p) => [p.discipline, p]));
    expect(byDiscipline.discipline_a?.approvers).toEqual(["J. Rao"]);
    expect(byDiscipline.discipline_a?.lastChangedRevision).toBe(13);
    expect(byDiscipline.discipline_b?.elementIds).toEqual(["beam"]);
    expect(out.preview.conflicts).toEqual([]);
  });

  it("m8-server-recomputes: an approval by someone who isn't the covering person, or a forged lead approval, lands nothing it covers", async () => {
    const lander = recordingLander();
    const d = await digests();
    const forged = source({
      approvals: [
        approval(rao, "u-rao", d.discipline_a),
        // The proposer approving discipline B's row themselves, and "as the lead" with no lead named.
        { ...approval(example, "u-avery", d.discipline_b), approverLabel: "R. Doe" },
        { ...approval(example, "u-avery", d.discipline_b), responsibilityId: null, approverLabel: "R. Doe" },
      ],
    });
    const out = await applyMerge(sides(), forged, lander, avery, "p1");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // A's part has a1 and the hanger; the hanger hangs on the beam (B), still waiting, so A can't land alone.
    expect(out.landed).toEqual([]);
    expect(lander.calls).toEqual([]);
    expect(out.waiting.map((w) => w.words)).toEqual(
      ["Discipline a can't land alone: part hanger depends on Beam deeper in Discipline b, which is still waiting.", "Discipline b is waiting for approval from K. Example."],
    );
  });

  it("m8-discipline-approval (server): both approve: parts land in dependency order, one revision each", async () => {
    const lander = recordingLander();
    const d = await digests();
    const approved = source({ approvals: [approval(rao, "u-rao", d.discipline_a), approval(example, "u-example", d.discipline_b)] });
    const out = await applyMerge(sides(), approved, lander, avery, "p1");
    expect(out.ok && out.allLanded).toBe(true);
    expect(lander.calls).toEqual([["beam"], ["a1", "hanger"]]);
  });

  it("m8-digest-reapproval (server): an approval naming an older digest of its part asks again; the other part's stands", async () => {
    const lander = recordingLander();
    const d = await digests();
    const stale = source({ approvals: [approval(rao, "u-rao", "0".repeat(64), 12), approval(example, "u-example", d.discipline_b)] });
    const out = await applyMerge(sides(), stale, lander, avery, "p1");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(lander.calls).toEqual([["beam"]]);
    expect(out.waiting.map((w) => w.discipline)).toEqual(["discipline_a"]);
  });

  it("binds delegated landing to one server-authorized editor and requires every approval", async () => {
    const d = await digests();
    const lander = recordingLander();
    const delegate = { ...avery, userId: "delegate" };
    const approvals = [approval(rao, "u-rao", d.discipline_a), approval(example, "u-example", d.discipline_b)];
    const allowed = source({ authorizedMergerId: delegate.userId, approvals });
    expect(await applyMerge(sides(), allowed, lander, delegate, "p2")).toMatchObject({ ok: false, message: MERGE_WORDS.wrongProposal });
    const attempt = (who: typeof delegate) => applyMerge(sides(), allowed, lander, who, "p1");
    expect(await attempt({ ...delegate, userId: "other" })).toMatchObject({ ok: false, message: MERGE_WORDS.notProposer });
    expect(await attempt({ ...delegate, canEdit: false })).toMatchObject({ ok: false, message: MERGE_WORDS.noEdit });
    const partial = source({ authorizedMergerId: delegate.userId, approvals: approvals.slice(1) });
    expect(await applyMerge(sides(), partial, lander, delegate, "p1")).toMatchObject({ ok: false });
    expect(lander.calls).toEqual([]);
    expect(await attempt(delegate)).toMatchObject({ ok: true, allLanded: true });
    expect(lander.calls).toEqual([["beam"], ["a1", "hanger"]]);
  });

  it("refuses a proposal for another branch, someone else's proposal, and a closed branch, in words", async () => {
    const lander = recordingLander();
    const other = await applyMerge(sides(), source({ proposal: { id: "p1", baseModelId: "site-1", branchId: "other", status: "open", proposedBy: "u-avery" } }), lander, avery, "p1");
    expect(other).toEqual({ ok: false, message: MERGE_WORDS.wrongProposal });
    const notMine = await applyMerge(sides(), source({ proposal: { id: "p1", baseModelId: "site-1", branchId: "lobby-b", status: "open", proposedBy: "u-rao" } }), lander, avery, "p1");
    expect(notMine).toEqual({ ok: false, message: MERGE_WORDS.notProposer });
    const closed = await applyMerge({ ...sides(), branch: { ...sides().branch, state: "merged" } }, source({}), lander, avery, "p1");
    expect(closed).toEqual({ ok: false, message: MERGE_WORDS.branchClosed });
    expect(lander.calls).toEqual([]);
  });
});


describe("shared types and sheet review", () => {
  const mechanical = { ...rao, discipline: "mechanical" };
  const documents = { ...example, discipline: "documentation", scope: { sheets: ["s1"] } };
  const responsibilities = [mechanical, documents, { ...documents, id: "other", scope: { sheets: ["s2"] } }];
  const global = { level: "*", zone: "*", discipline: "architecture" };
  const sheets = {
    s1: el("s1", "mechanical", { kind: "sheet", number: "A-101", title: "Lobby", props: { discipline: "mechanical" }, viewIds: [] }),
    s2: el("s2", "mechanical", { kind: "sheet", number: "A-102", title: "Roof", viewIds: [] }),
  };
  const changed = {
    pt: el("pt", "architecture", { kind: "part_type", partition: global, definition: { category: "mechanical_equipment", familyName: "Pump", typeName: "Standard", connectors: [], typeParams: [], instanceParams: [] } }),
    pump: el("pump", "mechanical", { mark: "P1", position: { x: 0, y: 0 }, levelId: "l1", rotationDeg: 0, offsetMm: 0 }),
    ink: el("ink", "mechanical", { kind: "drawing_item", shape: "markup", ownerId: "s1", markup: { tool: "marker", status: "open" }, points: [{ x: 1, y: 2 }] }),
  };
  const elements = { ...sheets, ...changed };
  const base = sides();
  const session = {
    ...base, branchHead: { ...base.branchHead, elements },
    mainHistory: history({ 10: sheets }, []),
    branchHistory: history({ 10: sheets, 13: elements }, [cs(13, Object.values(changed))]),
  };

  it("queries type and placed equipment together while preserving physical storage and authored overrides", () => {
    const model = session.branchHead;
    expect(partitionOf(changed.pt)).toEqual(global);
    const ids = Object.keys(changed);
    const rows = queryElements(model, { ids, discipline: "mechanical" }).rows;
    expect(rows.map(r => r.id).sort()).toEqual(["pt", "pump"]);
    expect(queryElements(model, { ids, discipline: "architecture" }).total).toBe(0);
    expect(queryElements(model, { ids, discipline: "documentation" }).rows).toMatchObject([
      { id: "ink", facts: { sheet_number: "A-101", sheet_title: "Lobby", markup_tool: "marker" } },
    ]);
    const plumbing = el("pt", "architecture", { kind: "part_type", partition: global, definition: { category: "plumbing_fixture", familyName: "Tap", typeName: "Mixer", connectors: [], typeParams: [], instanceParams: [] } });
    const alternate = { ...model, elements: { ...elements, pt: plumbing } };
    expect(queryElements(alternate, { ids, discipline: "plumbing" }).rows.map(r => r.id)).toEqual(["pt"]);
    expect(queryElements(alternate, { ids, discipline: "mechanical" }).rows.map(r => r.id)).toEqual(["pump"]);
  });

  it("only the assigned sheet reviewer can approve ink, even with a misleading browser folder and no views", async () => {
    const preview = await previewMerge(session, { ...source({}), responsibilitiesFor: async () => ({ responsibilities, approvals: [], leads: [], rules: {} }) }, avery);
    if (!preview.ok) throw new Error(preview.message);
    const ink = preview.preview.parts.find(p => p.discipline === "documentation");
    expect(ink).toMatchObject({ elementIds: ["ink"], responsibilityIds: [documents.id] });
    expect(preview.preview.parts.find(p => p.discipline === "mechanical")?.elementIds).toEqual(expect.arrayContaining(["pt", "pump"]));
    const approved = approval(documents, "u-example", ink?.deltaDigest);
    for (const rejected of [{ ...approved, decision: "declined" as const, note: "Move the markup." }, { ...approved, approverRef: "u-rao" }]) {
      const lander = recordingLander();
      await applyMerge(session, source({ responsibilities, approvals: [rejected] }), lander, avery, "p1");
      expect(lander.calls).toEqual([]);
    }
    const lander = recordingLander();
    await applyMerge(session, source({ responsibilities, approvals: [approved] }), lander, avery, "p1");
    expect(lander.calls).toEqual([["ink"]]);

    // A newly created sheet is another changed record and needs its own approval.
    const newSheet = {
      ...session,
      mainHistory: history({ 10: { s2: sheets.s2 } }, []),
      branchHistory: history({ 10: { s2: sheets.s2 }, 13: elements }, [cs(13, [sheets.s1, ...Object.values(changed)])]),
    };
    const blocked = recordingLander();
    const pending = await applyMerge(newSheet, source({ responsibilities, approvals: [approved] }), blocked, avery, "p1");
    expect(blocked.calls).toEqual([]);
    expect(pending.ok && pending.waiting.some(w => w.words.includes("depends on"))).toBe(true);
  });
});
