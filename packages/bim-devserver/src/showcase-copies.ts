// SPDX-License-Identifier: Apache-2.0
/**
 * Working copies on the Showcase Campus, so `npm run demo` shows sharing and
 * forking with real copies instead of an empty Copies list:
 *
 * - "MEP option: 2N CRAH study" is a private option (read: named only). The
 *   MEP engineer of record changes what CRAH-1 serves there; Main is untouched
 *   until the option is merged back.
 * - "GC busway coordination" is a coordination copy the general contractor
 *   uses to mark up the busway run without touching the design record.
 * - "Owner review (DD)" is a proposal copy with no edits: a clean view of the
 *   design record at the revision it was made from.
 * - "MEP test branch (carried into unified set)" is a finished test branch
 *   whose change was carried into the unified set. Sheet G-707 closes it with
 *   `branches.close` (#1244): it keeps its history and becomes read-only.
 * - "Unified construction set" is a branch of Main, and "Plumbing (condensate
 *   interface)" a branch started from it (#1339). Sheet G-708 merges the
 *   plumbing branch into the unified set with `branches.mergeInto`; Main only
 *   changes through the reviewed merge. "Levels rework (per building)", a
 *   branch of the unified set, removes a mezzanine the unified set drew a
 *   wall on afterwards: merging it is a conflict, never an orphan (#1402).
 *   "Facade rework (storefront)", another branch of the unified set, thickens
 *   the storefront wall the unified set pins afterwards: the merge preview
 *   names the pinned wall, and `ours` keeps it while the canopy wall lands.
 * - "Merge checks demo (CRAH relocation)" places a second CRAH on top of
 *   CRAH-1 and adds a sheet whose client line can't fit its title block.
 *   Sheet G-711 proposes it: the automated checks attach a clash and a Print
 *   Proof error to the proposal before anyone reviews it.
 * - "Access panels (stored material name)" stores a part type whose body names
 *   its material by a display name, as an older model server stored it before
 *   material ids were checked. Sheet G-712 rebases it after an unrelated Main
 *   change: the rebase keeps the record as stored and warns, never refuses.
 *
 * Every copy pins its parent's revision. Notes, privacy and access rules are
 * the same as on a hosted model: the copies carry the Campus's party-scoped
 * notes, and the audience projection decides who reads them.
 */
import { forkLineage, lineageModelId, ROOT_LINEAGE_ID, type LineageRoleId } from "@permitzip/bim-kernel/lineages";
import { asRevision, type BimElement, type Command, type ModelState } from "@permitzip/bim-kernel";
import type { InMemoryBranchHost } from "@permitzip/bim-sync";
import { SHOWCASE_CANOPY_WALL, SHOWCASE_CHECKS_BRANCH, SHOWCASE_CHECKS_PART, SHOWCASE_CHECKS_SHEET, SHOWCASE_CLOSABLE_BRANCH, SHOWCASE_FACADE_BRANCH, SHOWCASE_LEVELS_BRANCH, SHOWCASE_MEZZANINE_LEVEL, SHOWCASE_MEZZANINE_WALL, SHOWCASE_STOREFRONT_WALL, SHOWCASE_STORED_BRANCH, SHOWCASE_STORED_MATERIAL, SHOWCASE_STORED_TYPE, SHOWCASE_STORED_TYPE_DEFINITION, SHOWCASE_TRADE_BRANCH, SHOWCASE_UNIFIED_BRANCH } from "@permitzip/bim-first-party/seed";

export interface ShowcaseCopy {
  readonly name: string;
  readonly role: LineageRoleId;
  readonly party: string;
  readonly edits: readonly Command[];
  /** The copy it starts from, by name (absent: Main). Listed earlier in SHOWCASE_COPIES. */
  readonly parent?: string;
  /** Edits the parent makes after this copy starts (so they are on the parent only). */
  readonly parentEditsAfterFork?: readonly Command[];
  /**
   * Records as an older model server stored them, written after `edits` (read from the copy's head).
   * The model server lands them as stored records; no client command can.
   */
  readonly storedRecords?: (head: ModelState) => readonly BimElement[];
}

/** The access panel type with its body naming a display name, as an older server stored it (G-712). */
function storedAccessPanel(head: ModelState): readonly BimElement[] {
  const saved = head.elements[SHOWCASE_STORED_TYPE];
  if (saved?.kind !== "part_type") throw new Error(`showcase copies: ${SHOWCASE_STORED_TYPE} was not saved`);
  return [{ ...saved, definition: { ...saved.definition, geometry: saved.definition.geometry.map((g) => ({ ...g, material: SHOWCASE_STORED_MATERIAL })) } }];
}

export const SHOWCASE_COPIES: readonly ShowcaseCopy[] = [
  {
    name: "MEP option: 2N CRAH study",
    role: "private_option",
    party: "firm:mep-eor",
    edits: [
      { type: "set_parameters", id: "dc-crah-1", scope: "instance", values: { serves: "Data Hall 01 (2N option, study only)" } } as Command,
      {
        type: "place_part",
        partId: "dc-crah-2n-opt",
        typeId: "showcase:dc-crah-unit@1",
        levelId: "L1",
        discipline: "mechanical",
        position: { x: Math.round(146 * 304.8), y: Math.round(69 * 304.8) },
        offsetMm: 0,
        rotationDeg: 0,
        mark: "CRAH-1S",
        values: { serves: "Data Hall 01 (2N redundant study)", chw_loop: "Secondary CHW" },
      } as Command,
    ],
  },
  {
    name: "GC busway coordination",
    role: "coordination",
    party: "firm:gc",
    edits: [{ type: "set_parameters", id: "dc-crah-1", scope: "instance", values: { chw_loop: "Primary CHW (GC: confirm hanger spacing at busway)" } } as Command],
  },
  { name: "Owner review (DD)", role: "proposal", party: "owner", edits: [] },
  {
    name: SHOWCASE_CLOSABLE_BRANCH,
    role: "coordination",
    party: "firm:mep-eor",
    edits: [{ type: "set_parameters", id: "dc-crah-1", scope: "instance", values: { serves: "Data Hall 01 (test: carried into the unified set)" } } as Command],
  },
  {
    name: SHOWCASE_UNIFIED_BRANCH,
    role: "proposal",
    party: "firm:mep-eor",
    edits: [
      { type: "set_parameters", id: "dc-crah-1", scope: "instance", values: { serves: "Data Hall 01 (unified construction set)" } } as Command,
      // #1402: the mezzanine the levels branch removes (G-708 step 7).
      { type: "create_level", levelId: SHOWCASE_MEZZANINE_LEVEL, name: "G-708 Mezzanine (merge demo)", elevationMm: 2200 } as Command,
      // G-708 step 8: the storefront wall the facade branch thickens, pinned here after that branch starts.
      {
        type: "create_element", kind: "wall", elementId: SHOWCASE_STOREFRONT_WALL, levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: -9000 }, end: { x: 9000, y: -9000 } }, size: { thicknessMm: 150 },
      } as Command,
    ],
  },
  {
    name: SHOWCASE_TRADE_BRANCH,
    role: "proposal",
    party: "firm:mep-eor",
    parent: SHOWCASE_UNIFIED_BRANCH,
    edits: [{ type: "set_parameters", id: "dc-crah-1", scope: "instance", values: { chw_loop: "Primary CHW (condensate to floor sink, plumbing)" } } as Command],
  },
  {
    name: SHOWCASE_LEVELS_BRANCH,
    role: "proposal",
    party: "firm:architect",
    parent: SHOWCASE_UNIFIED_BRANCH,
    edits: [{ type: "delete_elements", ids: [SHOWCASE_MEZZANINE_LEVEL], policy: "refuse" } as Command],
    // After this branch starts, the unified set draws a wall on the mezzanine: merging the removal is a conflict (#1402).
    parentEditsAfterFork: [
      {
        type: "create_element", kind: "wall", elementId: SHOWCASE_MEZZANINE_WALL, levelId: SHOWCASE_MEZZANINE_LEVEL,
        placement: { kind: "line", start: { x: 0, y: -6000 }, end: { x: 6000, y: -6000 } }, size: { thicknessMm: 150 },
      } as Command,
    ],
  },
  {
    name: SHOWCASE_FACADE_BRANCH,
    role: "proposal",
    party: "firm:architect",
    parent: SHOWCASE_UNIFIED_BRANCH,
    edits: [
      { type: "set_element_thickness", elementIds: [SHOWCASE_STOREFRONT_WALL], thicknessMm: 300 } as Command,
      {
        type: "create_element", kind: "wall", elementId: SHOWCASE_CANOPY_WALL, levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: -10500 }, end: { x: 9000, y: -10500 } }, size: { thicknessMm: 150 },
      } as Command,
    ],
    // After this branch starts, the unified set pins the storefront wall: the merge preview names it (G-708 step 8).
    parentEditsAfterFork: [
      { type: "lock_elements", elementIds: [SHOWCASE_STOREFRONT_WALL], state: "existing", reason: "Pinned by user" } as Command,
    ],
  },
  {
    name: SHOWCASE_CHECKS_BRANCH,
    role: "proposal",
    party: "firm:mep-eor",
    edits: [
      {
        type: "place_part",
        partId: SHOWCASE_CHECKS_PART,
        typeId: "showcase:dc-crah-unit@1",
        levelId: "L1",
        discipline: "mechanical",
        // On top of CRAH-1 (146 ft, 57 ft): the clash check reports it.
        position: { x: Math.round(146.5 * 304.8), y: Math.round(57.5 * 304.8) },
        offsetMm: 0,
        rotationDeg: 180,
        mark: "CRAH-1R",
        values: { serves: "Data Hall 01 (relocation study)", chw_loop: "Primary CHW" },
      } as Command,
      // Revise eight existing sheets on this copy. The overflow on M-711
      // sorts after them, so the demo also exercises the second proof batch.
      ...[
        "sheet-g704-publication-review", "sheet-g706-action-review", "sheet-g707-branch-close",
        "sheet-g708-branch-merge-into", "sheet-g709-branch-proposals", "sheet-g710-source-intake",
        "sheet-g711-merge-checks", "sheet-g712-rebase-stored",
      ].map((sheetId): Command => ({
        type: "set_sheet_properties", sheetId,
        revisionPatch: { upsert: [{ number: "R1", date: "2026-12-05", description: "Relocation review" }] },
      })),
      {
        type: "create_sheet",
        sheetId: SHOWCASE_CHECKS_SHEET,
        number: "M-711",
        name: "CRAH RELOCATION STUDY",
        discipline: "general",
        // Too long for the title block's client slot even at its smallest text: Print Proof reports it.
        fields: { client: "Regional Data Center Operations, Mechanical Infrastructure and Facilities Planning Division" },
      } as Command,
    ],
  },
  {
    name: SHOWCASE_STORED_BRANCH,
    role: "proposal",
    party: "firm:architect",
    edits: [{ type: "save_part_types", types: [{ typeId: SHOWCASE_STORED_TYPE, definition: SHOWCASE_STORED_TYPE_DEFINITION }] } as Command],
    storedRecords: storedAccessPanel,
  },
];

/** Creates the Showcase copies once. Returns each copy's model id (for logs and tests). */
export async function seedShowcaseCopies(host: InMemoryBranchHost, now: () => string = () => new Date().toISOString()): Promise<readonly { readonly name: string; readonly modelId: string; readonly revision: number }[]> {
  const head = await host.main.sequencer.head();
  const base = head.modelId;
  const rows = await host.registry.rows(base);
  const root = rows.find((r) => r.lineage.id === ROOT_LINEAGE_ID)?.lineage;
  if (!root) throw new Error("showcase copies: Main has no copy row");
  const made: { name: string; modelId: string; revision: number }[] = [];
  // Seed two milestone Saved Versions on Main so the branch & history graph displays real tags alongside branches.
  const existingVersions = await host.registry.versions(base);
  if (!existingVersions.some((v) => v.name === "DD Coordination Freeze")) {
    await host.registry.saveVersion({
      modelId: base,
      revision: Number(head.revision),
      name: "DD Coordination Freeze",
      savedBy: "Project Lead",
    });
  }
  for (const spec of SHOWCASE_COPIES) {
    if (rows.some((r) => r.lineage.name === spec.name)) continue;
    const createdBy = { provider: "showcase", subject: spec.party, kind: "person" as const, displayName: spec.party };
    const parentRow = spec.parent ? (await host.registry.rows(base)).find((r) => r.lineage.name === spec.parent) : undefined;
    if (spec.parent && !parentRow) throw new Error(`showcase copies: ${spec.name}'s parent ${spec.parent} is missing`);
    const parent = parentRow?.lineage ?? root;
    const parentRevision = parentRow ? (await (await host.open(lineageModelId(base, parentRow.lineage)))!.sequencer.head()).revision : head.revision;
    const { id: _pending, ...lineage } = forkLineage({
      id: "pending", parent, revision: parentRevision, parentHead: parentRevision,
      role: spec.role, name: spec.name, createdBy, createdAt: now(),
      owner: { party: spec.party },
    });
    const row = await host.registry.createCopy({ baseModelId: base, lineage, editScope: "named" });
    const modelId = lineageModelId(base, row.lineage);
    const served = await host.open(modelId);
    if (!served) throw new Error(`showcase copies: ${spec.name} did not open`);
    let revision: number = (await served.sequencer.head()).revision;
    for (const [i, command] of spec.edits.entries()) {
      const outcome = await served.sequencer.submit({
        idempotencyKey: `showcase-copy-${row.lineage.id}-${i}`,
        baseRevision: asRevision(revision),
        actor: { id: spec.party, name: spec.party, kind: "human" },
        clientSessionId: "showcase-seed",
        command,
      });
      if (outcome.status !== "committed") throw new Error(`showcase copies: ${spec.name} edit ${i + 1} was not saved (${outcome.error.message})`);
      revision = outcome.revision;
    }
    if (spec.storedRecords) {
      const records = spec.storedRecords(await served.sequencer.head());
      const outcome = await served.sequencer.submit(
        {
          idempotencyKey: `showcase-copy-${row.lineage.id}-stored`,
          baseRevision: asRevision(revision),
          actor: { id: spec.party, name: spec.party, kind: "human" },
          clientSessionId: "showcase-seed",
          command: { type: "merge_branch_part", branchModelId: modelId, discipline: "showcase", label: "Records as an older model server stored them" },
        },
        { mergeLanding: { writes: records.map((record) => ({ elementId: record.id, record })), add: [], remove: [], asStored: records.map((r) => r.id) } },
      );
      if (outcome.status !== "committed") throw new Error(`showcase copies: ${spec.name} stored records were not saved (${outcome.error.message})`);
      revision = outcome.revision;
    }
    made.push({ name: spec.name, modelId, revision });
    if (spec.parentEditsAfterFork?.length && parentRow) {
      const parentModelId = lineageModelId(base, parentRow.lineage);
      const parentServed = await host.open(parentModelId);
      if (!parentServed) throw new Error(`showcase copies: ${spec.parent} did not open`);
      let parentRevision: number = (await parentServed.sequencer.head()).revision;
      for (const [i, command] of spec.parentEditsAfterFork.entries()) {
        const outcome = await parentServed.sequencer.submit({
          idempotencyKey: `showcase-copy-${row.lineage.id}-parent-${i}`,
          baseRevision: asRevision(parentRevision),
          actor: { id: spec.party, name: spec.party, kind: "human" },
          clientSessionId: "showcase-seed",
          command,
        });
        if (outcome.status !== "committed") throw new Error(`showcase copies: ${spec.parent} edit after ${spec.name} started was not saved (${outcome.error.message})`);
        parentRevision = outcome.revision;
      }
    }
  }
  return made;
}
