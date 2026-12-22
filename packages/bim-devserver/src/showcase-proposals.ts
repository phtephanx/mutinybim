// SPDX-License-Identifier: Apache-2.0
/**
 * In-memory agent proposal queue for `npm run demo` (`bim-devserver`), so the
 * editor's Review Queue lets a person inspect proposed agent edits directly as
 * a 3D/2D visual diff, read exact before/after field changes, and Approve,
 * Return with a note/pin, or Decline — landing approved changes atomically on
 * the live model server.
 */
import { randomUUID } from "node:crypto";
import {
  asRevision,
  executeCommand,
  noteContentFingerprint,
  rebaseCommands,
  withoutPrivateNote,
  withUpgradePolicy,
  type BimElement,
  type Command,
  type DrawingItem,
  type ModelDiffSummary,
  type ModelState,
  type RebaseConflict,
} from "@permitzip/bim-kernel";
import type { InMemoryBranchHost } from "@permitzip/bim-sync";

export type DevProposalStatus = "pending" | "approved" | "returned" | "declined";
export type DevProposalRebaseStatus = "clean" | "rebased" | "conflict";

export interface DevProposalFeedback {
  readonly note: string;
  readonly elementId?: string;
  readonly at: string;
}

export interface DevProposalRecord {
  reviewVersion: string;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly agent: string;
  readonly modelId: string;
  baseRevision: number;
  baseSnapshot: ModelState;
  readonly createdAt: string;
  commands: readonly Command[];
  readonly publicNote?: string;
  status: DevProposalStatus;
  landedRevision?: number;
  feedback?: DevProposalFeedback;
}

export interface DevProposalView {
  readonly reviewVersion: string;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly agent: string;
  readonly modelId: string;
  readonly baseRevision: number;
  readonly currentRevision: number;
  readonly stale: boolean;
  /** Kernel rebase verdict against current head: `"clean"`, `"rebased"`, or `"conflict"`. */
  readonly rebaseStatus: DevProposalRebaseStatus;
  /** Whether `diff` / `beforeElements` / `afterElements` are relative to `"head"` (clean/rebased) or `"base"` (preserved original diff during conflict). */
  readonly diffBasis: "head" | "base";
  readonly conflicts: readonly RebaseConflict[];
  readonly canAutoRebaseWithOverrides: boolean;
  readonly blockingDeterminationIds: readonly string[];
  readonly createdAt: string;
  readonly status: DevProposalStatus;
  readonly landedRevision?: number;
  readonly feedback?: DevProposalFeedback;
  readonly stepCount: number;
  readonly diff: ModelDiffSummary;
  readonly beforeElements: Readonly<Record<string, BimElement | null>>;
  readonly afterElements: Readonly<Record<string, BimElement | null>>;
}

export interface EnqueueProposalInput {
  readonly id?: string;
  readonly title: string;
  readonly summary: string;
  readonly agent: string;
  readonly modelId: string;
  readonly commands: readonly Command[];
  readonly publicNote?: string;
}

const FT = 304.8;
/** Front of CRAH-1B's top coil section: the unit stands at y = 69 ft and the section is 940 mm deep. */
const CRAH_1B_FACE_Y = Math.round(69 * FT) - 480;

function previewCommands(head: ModelState, commands: readonly Command[]): { readonly ok: true; readonly after: ModelState } | { readonly ok: false; readonly message: string } {
  return withUpgradePolicy(() => true, () => {
    let state = head;
    for (const cmd of commands) {
      const res = executeCommand(state, cmd);
      if (!res.ok) return { ok: false, message: res.error.message };
      state = res.model;
    }
    return { ok: true, after: state };
  });
}

type ReviewDecision =
  | { action: "approve"; actor: string }
  | { action: "rebase"; overrideDeterminationIds?: readonly string[] }
  | { action: "return"; note: string; elementId?: string }
  | { action: "decline" };

export class DevProposalQueue {
  private readonly deciding = new Set<string>();
  private readonly items: DevProposalRecord[] = [];
  private seq = 0;

  constructor(private readonly host: InMemoryBranchHost, private readonly now: () => string = () => new Date().toISOString()) {}

  async enqueue(input: EnqueueProposalInput): Promise<DevProposalRecord> {
    const served = await this.host.open(input.modelId);
    if (!served) throw new Error(`No model or branch "${input.modelId}" on this server.`);
    const head = await served.sequencer.head();
    const checked = previewCommands(head, input.commands);
    if (!checked.ok) throw new Error(`Proposal preview refused: ${checked.message}`);
    const id = input.id?.trim() || `prop-${++this.seq}`;
    if (this.deciding.has(id)) throw new Error("This proposal is being reviewed. Wait for the decision before replacing it.");
    const existing = this.items.findIndex((p) => p.id === id);
    const rec: DevProposalRecord = {
      id, reviewVersion: randomUUID(),
      title: input.title,
      summary: input.summary,
      agent: input.agent,
      modelId: input.modelId,
      baseRevision: Number(head.revision),
      baseSnapshot: head,
      createdAt: this.now(),
      commands: [...input.commands],
      ...(input.publicNote ? { publicNote: input.publicNote } : {}),
      status: "pending",
    };
    if (existing >= 0) this.items[existing] = rec;
    else this.items.unshift(rec);
    return rec;
  }

  async list(modelId?: string): Promise<readonly DevProposalView[]> {
    const out: DevProposalView[] = [];
    for (const rec of this.items) {
      if (modelId && rec.modelId !== modelId) continue;
      const view = await this.describe(rec);
      if (view) out.push(view);
    }
    return out;
  }

  async describeById(id: string): Promise<DevProposalView | null> {
    const rec = this.items.find((p) => p.id === id);
    return rec ? this.describe(rec) : null;
  }

  private async describe(rec: DevProposalRecord): Promise<DevProposalView | null> {
    const served = await this.host.open(rec.modelId);
    if (!served) return null;
    const head = await served.sequencer.head();
    const currentRevision = Number(head.revision);
    const emptyDiff: ModelDiffSummary = { added: [], modified: [], removed: [], counts: { added: 0, modified: 0, removed: 0, total: 0 }, changedIds: [] };

    let rebaseStatus: DevProposalRebaseStatus = "clean";
    let diffBasis: "head" | "base" = "head";
    let diff: ModelDiffSummary = emptyDiff;
    let beforeSource: ModelState = head;
    let afterSource: ModelState = head;
    let conflicts: readonly RebaseConflict[] = [];
    let canAutoRebaseWithOverrides = false;
    let blockingDeterminationIds: readonly string[] = [];

    if (rec.status === "pending") {
      const rebased = withUpgradePolicy(() => true, () => rebaseCommands(rec.baseSnapshot, head, rec.commands));
      rebaseStatus = rebased.status;
      conflicts = rebased.conflicts;
      canAutoRebaseWithOverrides = rebased.canAutoRebaseWithOverrides;
      blockingDeterminationIds = rebased.allBlockingDeterminationIds;
      if (rebased.status !== "conflict" && rebased.rebasedDiff && rebased.rebasedAfter) {
        diffBasis = "head";
        diff = rebased.rebasedDiff;
        beforeSource = head;
        afterSource = rebased.rebasedAfter;
      } else if (rebased.originalDiff && rebased.originalAfter) {
        // Conflict on moved head: preserve the full original diff so reviewers can STILL inspect 3D + sheets!
        diffBasis = "base";
        diff = rebased.originalDiff;
        beforeSource = rec.baseSnapshot;
        afterSource = rebased.originalAfter;
      }
    }

    const beforeElements: Record<string, BimElement | null> = {};
    const afterElements: Record<string, BimElement | null> = {};
    for (const id of diff.changedIds) {
      const b = beforeSource.elements[id];
      const a = afterSource.elements[id];
      beforeElements[id] = b ? withoutPrivateNote(b, null) : null;
      afterElements[id] = a ? withoutPrivateNote(a, null) : null;
    }
    return {
      id: rec.id, reviewVersion: rec.reviewVersion,
      title: rec.title,
      summary: rec.summary,
      agent: rec.agent,
      modelId: rec.modelId,
      baseRevision: rec.baseRevision,
      currentRevision,
      stale: rec.status === "pending" && currentRevision !== rec.baseRevision,
      rebaseStatus,
      diffBasis,
      conflicts,
      canAutoRebaseWithOverrides,
      blockingDeterminationIds,
      createdAt: rec.createdAt,
      status: rec.status,
      ...(rec.landedRevision !== undefined ? { landedRevision: rec.landedRevision } : {}),
      ...(rec.feedback ? { feedback: rec.feedback } : {}),
      stepCount: rec.commands.length,
      diff,
      beforeElements,
      afterElements,
    };
  }

  /** A client decision applies only to its displayed proposal. An agent can
   * replace a proposal under the same id, even in the same millisecond. */
  async decide(id: string, reviewVersion: string, decision: ReviewDecision) {
    const rec = this.items.find(p => p.id === id);
    if (!rec || rec.reviewVersion !== reviewVersion) {
      return { ok: false, message: "The proposal changed. Review the current proposal before deciding." } as const;
    }
    if (this.deciding.has(id)) return { ok: false, message: "A decision is already in progress." } as const;
    this.deciding.add(id);
    try {
      switch (decision.action) {
        case "approve": return await this.approve(id, decision.actor);
        case "rebase": return await this.rebase(id, decision);
        case "return": return await this.returnForChanges(id, decision.note, decision.elementId);
        case "decline": return await this.decline(id);
      }
    } finally {
      this.deciding.delete(id);
    }
  }

  async rebase(
    id: string,
    options: { readonly overrideDeterminationIds?: readonly string[] } = {},
  ): Promise<{ readonly ok: true; readonly proposal: DevProposalView } | { readonly ok: false; readonly message: string; readonly conflicts?: readonly RebaseConflict[] }> {
    const rec = this.items.find((p) => p.id === id);
    if (!rec) return { ok: false, message: `Proposal "${id}" was not found.` };
    if (rec.status !== "pending") return { ok: false, message: `Proposal "${id}" is already ${rec.status}.` };
    const served = await this.host.open(rec.modelId);
    if (!served) return { ok: false, message: `Model "${rec.modelId}" is no longer available.` };
    const head = await served.sequencer.head();
    const rebased = withUpgradePolicy(() => true, () =>
      rebaseCommands(rec.baseSnapshot, head, rec.commands, {
        ...(options.overrideDeterminationIds ? { overrideDeterminationIds: options.overrideDeterminationIds } : {}),
      }),
    );
    if (rebased.status === "conflict") {
      return {
        ok: false,
        message: rebased.conflicts[0]?.message ?? "Could not rebase proposal onto current head.",
        conflicts: rebased.conflicts,
      };
    }
    rec.baseRevision = Number(head.revision);
    rec.baseSnapshot = head;
    rec.commands = rebased.rebasedCommands;
    rec.reviewVersion = randomUUID();
    const view = await this.describe(rec);
    return { ok: true, proposal: view! };
  }

  async approve(id: string, actorName = "Reviewer"): Promise<{ readonly ok: true; readonly revision: number; readonly proposal: DevProposalView } | { readonly ok: false; readonly message: string }> {
    const rec = this.items.find((p) => p.id === id);
    if (!rec) return { ok: false, message: `Proposal "${id}" was not found.` };
    if (rec.status !== "pending") return { ok: false, message: `Proposal "${id}" is already ${rec.status}.` };
    const served = await this.host.open(rec.modelId);
    if (!served) return { ok: false, message: `Model "${rec.modelId}" is no longer available.` };
    const head = await served.sequencer.head();
    // Auto-rebase safe changes (e.g. disjoint edits or refreshed note fingerprints) onto current head before committing.
    const rebased = withUpgradePolicy(() => true, () => rebaseCommands(rec.baseSnapshot, head, rec.commands));
    if (rebased.status === "conflict") {
      return { ok: false, message: `Rebase conflict at Rev ${head.revision}: ${rebased.conflicts[0]?.message ?? "Could not apply proposal."}` };
    }
    const cmds = rebased.rebasedCommands;
    const command: Command = cmds.length === 1
      ? cmds[0]!
      : ({ type: "batch_edits", commands: [...cmds] } as Command);
    const outcome = await withUpgradePolicy(() => true, () => served.sequencer.submit({
      idempotencyKey: `dev-proposal-${rec.reviewVersion}-${head.revision}`,
      baseRevision: asRevision(Number(head.revision)),
      actor: { id: `reviewer:${actorName}`, name: actorName, kind: "human" },
      clientSessionId: "dev-proposal-queue",
      command,
    }));
    if (outcome.status !== "committed") {
      return { ok: false, message: `Could not apply proposal: ${outcome.error.message}` };
    }
    rec.baseRevision = Number(head.revision);
    rec.baseSnapshot = head;
    rec.commands = cmds;
    rec.status = "approved";
    rec.landedRevision = Number(outcome.revision);
    const view = await this.describe(rec);
    return { ok: true, revision: Number(outcome.revision), proposal: view! };
  }

  async returnForChanges(id: string, note: string, elementId?: string): Promise<{ readonly ok: true; readonly proposal: DevProposalView } | { readonly ok: false; readonly message: string }> {
    const rec = this.items.find((p) => p.id === id);
    if (!rec) return { ok: false, message: `Proposal "${id}" was not found.` };
    if (rec.status !== "pending") return { ok: false, message: `Proposal "${id}" is already ${rec.status}.` };
    const cleanNote = note.trim();
    if (!cleanNote) return { ok: false, message: "Enter a review note describing what the agent should change." };
    rec.status = "returned";
    rec.feedback = { note: cleanNote.slice(0, 500), ...(elementId?.trim() ? { elementId: elementId.trim() } : {}), at: this.now() };
    const view = await this.describe(rec);
    return { ok: true, proposal: view! };
  }

  async headOf(modelId: string): Promise<ModelState | null> {
    const served = await this.host.open(modelId);
    return served ? served.sequencer.head() : null;
  }

  async decline(id: string): Promise<{ readonly ok: true; readonly proposal: DevProposalView } | { readonly ok: false; readonly message: string }> {
    const rec = this.items.find((p) => p.id === id);
    if (!rec) return { ok: false, message: `Proposal "${id}" was not found.` };
    if (rec.status !== "pending") return { ok: false, message: `Proposal "${id}" is already ${rec.status}.` };
    rec.status = "declined";
    const view = await this.describe(rec);
    return { ok: true, proposal: view! };
  }
}

export async function seedShowcaseProposals(queue: DevProposalQueue, mainModelId: string): Promise<readonly DevProposalRecord[]> {
  const made: DevProposalRecord[] = [];
  made.push(await queue.enqueue({
    id: "prop-mep-crah-standby",
    title: "Add standby CRAH-1B & update CRAH-1 cooling redundancy",
    summary: "Places standby 150 kW perimeter CRAH-1B across the cooling gallery from CRAH-1, pipes it to the primary chilled-water mains at the recorded 8'-2\" and 8'-9.5\" elevations, and records the N+1 redundancy basis on CRAH-1.",
    agent: "MEP Sizing Agent",
    modelId: mainModelId,
    publicNote: "Proposed N+1 cooling standby CRAH-1B for Data Hall 01 per Tier III redundancy review.",
    commands: [
      {
        type: "place_part",
        partId: "dc-crah-1b-proposed",
        typeId: "showcase:dc-crah-unit@1",
        levelId: "L1",
        discipline: "mechanical",
        position: { x: Math.round(146 * FT), y: Math.round(69 * FT) },
        offsetMm: 0,
        rotationDeg: 0,
        mark: "CRAH-1B",
        values: { serves: "Data Hall 01 (N+1 standby)", chw_loop: "Primary CHW" },
      } as Command,
      // Tap both mains in the gallery and end each branch at the front of the unit's coil section.
      // Both taps keep the elevations in the engineer's cooling separation basis, so the batch acknowledges it.
      {
        type: "batch_edits",
        label: "Pipe CRAH-1B to the primary chilled-water mains",
        overrideDeterminationIds: ["det-campus-b-cooling"],
        commands: [
          {
            type: "route_run",
            idPrefix: "dc-crah-1b-chws",
            levelId: "L1",
            domain: "pipe",
            discipline: "mechanical",
            size: { shape: "pipe", nominalMm: 50.8, material: "steel", spec: "sch40" },
            elevationMm: Math.round(FT * (8 + 2 / 12)),
            system: { id: "show-hall-supply", kind: "chilled_water_supply", name: "Data Hall Liquid Cooling Supply" },
            from: { kind: "run_branch", segmentId: "show-hall-supply-s2" },
            points: [{ x: Math.round(148 * FT), y: Math.round(66 * FT) }, { x: Math.round(148 * FT), y: CRAH_1B_FACE_Y }],
          },
          {
            type: "route_run",
            idPrefix: "dc-crah-1b-chwr",
            levelId: "L1",
            domain: "pipe",
            discipline: "mechanical",
            size: { shape: "pipe", nominalMm: 50.8, material: "steel", spec: "sch40" },
            elevationMm: Math.round(FT * (8 + 9.5 / 12)),
            system: { id: "show-hall-return", kind: "chilled_water_return", name: "Data Hall Liquid Cooling Return" },
            from: { kind: "run_branch", segmentId: "show-hall-return-s3" },
            points: [{ x: Math.round(154 * FT), y: Math.round(66.8 * FT) }, { x: Math.round(144 * FT), y: Math.round(66.8 * FT) }, { x: Math.round(144 * FT), y: CRAH_1B_FACE_Y }],
          },
          {
            type: "set_element_phases",
            ids: ["dc-crah-1b-proposed", "dc-crah-1b-chws-f1", "dc-crah-1b-chws-s1", "dc-crah-1b-chwr-f1", "dc-crah-1b-chwr-s1", "dc-crah-1b-chwr-f2", "dc-crah-1b-chwr-s2"],
            phaseCreated: "phase-2-data-center",
          },
        ],
      } as Command,
      {
        type: "add_drawing_item",
        shape: "tag",
        itemId: "tag-plant-dc-crah-1b",
        ownerId: "view-data-hall-mechanical",
        points: [{ x: Math.round(146 * FT), y: Math.round(73 * FT) }],
        tag: { elementId: "dc-crah-1b-proposed", template: "mark", textSizeMm: 2, leader: false, mask: true },
      } as Command,
      {
        type: "set_parameters",
        id: "dc-crah-1",
        scope: "instance",
        values: { serves: "Data Hall 01 (duty, CRAH-1B standby)" },
      } as Command,
      {
        type: "record_determination",
        determinationId: "det-prop-crah-1b",
        subject: { kind: "element", id: "dc-crah-1" },
        key: "cooling_redundancy_proposal",
        title: "Data Hall 01 N+1 Standby CRAH-1B",
        value: "Add CRAH-1B on the primary CHW loop",
        reasoning: "CRAH-1 and CRAH-2 carry Data Hall 01. A third equal unit across the gallery keeps full capacity with any one unit down (N+1).",
        publicNote: "Proposed by MEP Sizing Agent; pending EOR visual review.",
        decidedBy: "MEP Sizing Agent",
        confidence: "high",
      } as Command,
    ],
  }));

  made.push(await queue.enqueue({
    id: "prop-coord-rfi101-clearance",
    title: "Record 20\" busway clearance verification (RFI-101)",
    summary: "Updates CRAH-1 CHW loop hanger note and logs coordination determination verifying 20\" clearance above Data Hall 01 cold aisle containment.",
    agent: "Coordination Agent",
    modelId: mainModelId,
    publicNote: "Verified 20\" vertical clearance under 2N Overhead Busway A (10'-4\" AFF) to close RFI-101.",
    commands: [
      {
        type: "set_parameters",
        id: "dc-crah-1",
        scope: "instance",
        values: { chw_loop: "Primary CHW (20\" clearance verified — RFI-101)" },
      } as Command,
      {
        type: "record_determination",
        determinationId: "det-prop-rfi101-clearance",
        subject: { kind: "element", id: "dc-crah-1" },
        key: "rfi_101_busway_clearance",
        title: "RFI-101 Overhead Busway Clearance",
        value: "20 in. clear (>= 18 in. required)",
        reasoning: "Confirmed bottom of busway at 10'-4\" AFF clears revised CRAH coil top plenum by 20\".",
        publicNote: "Field clearance check ready for EOR sign-off.",
        decidedBy: "Coordination Agent",
        confidence: "high",
      } as Command,
    ],
  }));

  const head = await queue.headOf(mainModelId);
  const g706Note = head?.elements["note-g706-action-review"] as DrawingItem | undefined;
  const addendumCommands: Command[] = [
    {
      type: "set_parameters",
      id: "ef-1",
      scope: "type",
      values: { exhaust_cfm: 425, mca: 2.8 },
    } as Command,
    {
      type: "set_parameters",
      id: "ef-1",
      scope: "instance",
      values: { serves: "Restrooms 102, 202 & Janitor (Addendum 1)" },
    } as Command,
    ...(g706Note
      ? [
          {
            type: "edit_text_note",
            itemId: "note-g706-action-review",
            expectedContent: noteContentFingerprint(g706Note),
            // Kernel-level targeted text patch: revises one word in line 3 and appends line 6 without resending the full note.
            replace: [{ old: "The IFC export is excluded.", new: "The IFC export is verified." }],
            appendParagraphs: [
              {
                runs: [
                  {
                    text: "6. ADDENDUM 1 SPEC NOTE: EF-1 increased from 300 CFM to 425 CFM (2.8 A MCA); verify acoustic curb & balancing.",
                    bold: true,
                  },
                ],
              },
            ],
          } as Command,
        ]
      : []),
    {
      type: "create_text_note",
      itemId: "note-wh-addendum1-detail",
      ownerId: "view-detail-wh-assembly",
      at: { x: 1067, y: 760 },
      width: 68,
      textSize: 2.0,
      paragraphs: [
        {
          runs: [
            {
              text: 'ADDENDUM 1: ROUTE 1" THERMAL EXPANSION RELIEF INDIRECTLY TO FLOOR SINK WITH 2" AIR GAP.',
              bold: true,
            },
          ],
        },
      ],
    } as Command,
  ];

  made.push(await queue.enqueue({
    id: "prop-mep-schedule-notes-detail",
    title: "Addendum 1: Update EF-1 schedule (425 CFM), G-706 spec note & P-501 detail",
    summary: "Bumps EF-1 exhaust capacity on M-101 Exhaust Fan Schedule (300 → 425 CFM), appends Addendum 1 verification note on G-706, and adds relief-drain callout to P-501 Water Heater Detail.",
    agent: "MEP Documentation Agent",
    modelId: mainModelId,
    publicNote: "Addendum 1 schedule, specification note, and plumbing detail update.",
    commands: addendumCommands,
  }));

  return made;
}
