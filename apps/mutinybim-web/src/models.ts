/**
 * The models this app serves. Each model runs in this process behind the
 * same sync protocol the model server speaks (bim-sync's in-memory host:
 * sequencer, hub, branches and versions), opened on first use. After every
 * change the whole model is written to one file: Main and its history, every
 * branch with its own edits, and every saved version. It is read back when
 * the model is next opened, so all of it survives a restart.
 *
 * "Saved" means "in that file". Other people see an edit at once; its author
 * is answered, and pages are told its revision is durable, only when the
 * write holding it has landed. Changes that arrive during a write share the
 * next one.
 *
 * This is the single-machine store. A deployment that outgrows it points the
 * editor at a model server with a Postgres commit store instead.
 */
import { randomBytes } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Db } from "./db";
import { HostedMerges, type MergeRecords } from "./hosted-merges";
import { ModelFileBytes, writeParts } from "./model-file-bytes";
import { canonicalJson, DEFAULT_SETTINGS, executeCommand, parseBranchModelId, type ModelState } from "@permitzip/bim-kernel";
import { lineageChain, lineageModelId, lineageRole, mergeTarget, type Lineage } from "@permitzip/bim-kernel/lineages";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { copyOfShowcase, prepareShowcaseCopies, SHOWCASE_OUTLINE, starterOutlineOf, type StarterOutline } from "@permitzip/bim-first-party/seed";
import { InMemoryBranchHost, type InMemoryHostSnapshot, type PrincipalLineage, type SyncHub } from "@permitzip/bim-sync";
import { lineageRights, rightsOn, type LineageGrantRecord } from "@permitzip/bim-sync/lineages";

/** A model with one level, the same start the tool server gives a new model. */
export function blankModel(modelId: string): ModelState {
  const empty: ModelState = { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = executeCommand(empty, { type: "create_level", levelId: "level-1", name: "Level 1", elevationMm: 0 });
  if (!made.ok) throw new Error(`[mutinybim-web] the blank model couldn't be made: ${made.error.message}`);
  return { ...made.model, revision: 0 as ModelState["revision"] };
}

// The installed sample is the same for every new model: a detached copy of
// the Showcase, built once per process (copyOfShowcase), so a customer's live
// model can neither change the template nor share records with the next one.
const sampleModel = (modelId: string): ModelState => copyOfShowcase(modelId);

/**
 * The hosted app's two registered starters, used for both creation and discovery.
 * `outline` is what the "Start from" card shows. The sample's is the outline the
 * Showcase seed declares (checked against its real build in bim-first-party), so
 * drawing My models never builds the campus inside a request.
 */
const STARTERS = {
  blank: { label: "A blank model", build: blankModel, outline: () => starterOutlineOf(blankModel("starter-preview-blank")) },
  sample: { label: "The sample building showcase", build: sampleModel, outline: () => SHOWCASE_OUTLINE },
} as const;

export type StarterKind = keyof typeof STARTERS;
export const DEFAULT_STARTER: StarterKind = "blank";

export function isStarterKind(value: string): value is StarterKind {
  return Object.hasOwn(STARTERS, value);
}

export function starterModel(modelId: string, kind: StarterKind): ModelState {
  if (!isStarterKind(kind)) throw new Error("[mutinybim-web] that model starter is not registered");
  return STARTERS[kind].build(modelId);
}

/**
 * Build the sample template now, so the first model made from it is a copy
 * of a cached template rather than a full Showcase build that holds up every
 * other request. The server calls this before it listens. Returns the time
 * it took; a failure is logged and left to the first creation to report.
 */
export function prepareStarterTemplates(): number {
  const started = performance.now();
  try {
    prepareShowcaseCopies();
  } catch (error) {
    console.error("[mutinybim-web] the sample starter could not be prepared; the first model made from it will try again", { error });
  }
  return Math.round(performance.now() - started);
}

export interface StarterPreview extends StarterOutline {
  readonly kind: StarterKind;
  readonly label: string;
}

const starterPreviews = new Map<StarterKind, StarterPreview | null>();

/** Each starter's card, read once per process. No account, reservation or model volume is touched, and no starter is built. */
export function previewOfStarter(kind: StarterKind): StarterPreview | null {
  const cached = starterPreviews.get(kind);
  if (cached !== undefined) return cached;
  try {
    const { levels, sheets, pins } = STARTERS[kind].outline();
    const preview: StarterPreview = { kind, label: STARTERS[kind].label, levels, sheets, pins };
    starterPreviews.set(kind, preview);
    return preview;
  } catch (error) {
    console.error("[mutinybim-web] starter preview could not read its outline", { kind, error });
    starterPreviews.set(kind, null);
    return null;
  }
}

export function previewsOfStarters(): readonly StarterPreview[] {
  return (Object.keys(STARTERS) as StarterKind[]).map(previewOfStarter).filter((preview) => preview !== null);
}

/** Available in every model on this host. These are not starter-specific model pins. */
export const HOST_STARTER_ADDONS = FIRST_PARTY_ADDONS.map(({ manifest: { id, name, version } }) => ({ id, name, version }));

/** The file's shape. A bare model (the first files this app wrote) still opens, with no branches or history. */
const FILE_FORMAT = "mutinybim-web/model@2";
interface ModelFile {
  readonly format: typeof FILE_FORMAT;
  readonly host: InMemoryHostSnapshot;
  readonly privateCopyShares?: unknown;
  readonly mergeRecords?: MergeRecords;
}

export type CopyShareCapability = "read" | "edit";

interface CopyShare extends LineageGrantRecord {
  readonly lineageId: string;
  readonly userId: string;
  readonly grantedBy: string;
  readonly capability: CopyShareCapability;
}

export interface PrivateCopySharing {
  readonly id: string;
  readonly name: string;
  readonly open: boolean;
  readonly shares: readonly Pick<CopyShare, "userId" | "capability">[];
}

function readCopyShares(raw: unknown): readonly CopyShare[] {
  return Array.isArray(raw) ? raw.flatMap((row: unknown) => {
    if (typeof row !== "object" || row === null || !("lineageId" in row) || !("userId" in row) || !("grantedBy" in row) || !("capability" in row)
      || typeof row.lineageId !== "string" || typeof row.userId !== "string" || typeof row.grantedBy !== "string"
      || (row.capability !== "read" && row.capability !== "edit")) return [];
    return [{ lineageId: row.lineageId, userId: row.userId, grantedBy: row.grantedBy, capability: row.capability }];
  }) : [];
}

function isModelFile(value: unknown): value is ModelFile {
  if (typeof value !== "object" || value === null || !("format" in value) || value.format !== FILE_FORMAT || !("host" in value)) return false;
  const host = value.host;
  return typeof host === "object" && host !== null && "main" in host && "registry" in host && "copies" in host && typeof host.main === "object" && host.main !== null && "head" in host.main && isModelState(host.main.head);
}

function isModelState(value: unknown): value is ModelState {
  return typeof value === "object" && value !== null && "modelId" in value && typeof value.modelId === "string" && "elements" in value && typeof value.elements === "object" && "revision" in value && typeof value.revision === "number";
}

export interface ModelSummary {
  readonly revision: number;
  readonly elements: number;
  readonly byKind: Readonly<Record<string, number>>;
  readonly levels: readonly string[];
  readonly connections: number;
}

export function summarize(model: ModelState): ModelSummary {
  const byKind: Record<string, number> = {};
  const levels: string[] = [];
  for (const element of Object.values(model.elements)) {
    byKind[element.kind] = (byKind[element.kind] ?? 0) + 1;
    if (element.kind === "level" && "name" in element && typeof element.name === "string") levels.push(element.name);
  }
  return { revision: model.revision, elements: Object.keys(model.elements).length, byKind, levels, connections: model.connections.length };
}

/** Writes a model's file so that a reader has the old file or the new one, never part of one. */
export type ModelFileWriter = (target: string, data: readonly Buffer[]) => Promise<void>;

function tempPath(target: string): string {
  return `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
}

/** The stamp comes from the handle we wrote, never from a replacement at the same path. */
async function writeThenRename(
  target: string,
  data: readonly Buffer[],
  stillCurrent?: () => Promise<boolean>,
): Promise<BigIntStats | null | false> {
  const temp = tempPath(target);
  const handle = await open(temp, "wx");
  let installed = false;
  try {
    try {
      await writeParts(handle, data);
      if (stillCurrent) {
        await handle.sync();
        if (!(await stillCurrent())) return false;
      }
      await rename(temp, target);
      installed = true;
      return await handle.stat({ bigint: true }).catch(() => null);
    } finally { await handle.close(); }
  } finally {
    if (!installed) await unlink(temp).catch(() => {});
  }
}

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/** A failed write is tried again after this long, doubling up to the cap. */
const RETRY_FIRST_MS = 250;
const RETRY_MAX_MS = 5_000;

/** One model's file writes, one at a time. */
class Saver {
  /** Settles when the write under way has ended, either way. */
  private writing: Promise<void> = Promise.resolve();
  /** The write that starts when that one ends. */
  private next: Promise<void> | null = null;
  private stopped: "deleted" | "stopping" | null = null;
  private wake: (() => void) | null = null;

  constructor(
    private readonly modelId: string,
    private readonly write: () => Promise<void>,
  ) {}

  /**
   * Resolves once a write that began after this call has landed, so whatever
   * was in memory at the call is in the file. Calls made while a write is out
   * share the next one. A write that fails is tried again until it lands;
   * this rejects only for a model that was deleted, or when the app is
   * stopping and the write still fails.
   */
  save(): Promise<void> {
    if (this.stopped === "deleted") return Promise.reject(new Error(`[mutinybim-web] model ${this.modelId} was deleted; it is not saved again`));
    if (this.next) return this.next;
    const next = this.writing.then(() => {
      // From here the write reads the model: a later call needs a write of its own.
      this.next = null;
      return this.untilWritten();
    });
    this.next = next;
    this.writing = next.catch(() => {});
    return next;
  }

  private async untilWritten(): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      if (this.stopped === "deleted") throw new Error(`[mutinybim-web] model ${this.modelId} was deleted; it is not saved again`);
      try {
        await this.write();
        return;
      } catch (err) {
        const again = this.stopped === null;
        console.error(`[mutinybim-web] saving a model failed; ${again ? "it stays in memory, nobody is told it is saved, and the write is tried again" : "the app is stopping, so its last changes are not on disk"}`, { modelId: this.modelId, attempt: attempt + 1, err });
        if (!again) throw err;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** attempt));
          this.wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        this.wake = null;
      }
    }
  }

  /** `deleted`: nothing more is written. `stopping`: a write that fails is not tried again. */
  stop(why: "deleted" | "stopping"): void {
    if (this.stopped !== "deleted") this.stopped = why;
    this.wake?.();
  }

  /** Nothing is being written and nothing is waiting to be. */
  async idle(): Promise<void> {
    for (;;) {
      const waiting = this.next;
      if (waiting) await waiting.catch(() => {});
      await this.writing;
      if (!this.next) return;
    }
  }
}

/** The file the last write left, and the Main revision it holds. */
interface WrittenFile {
  readonly revision: number;
  readonly stamp: BigIntStats;
}

interface Open {
  readonly host: InMemoryBranchHost;
  readonly saver: Saver;
  readonly stopSaving: () => void;
  copyShares: readonly CopyShare[];
  records: MergeRecords;
  readonly merges: HostedMerges | null;
  saving: Promise<void>;
  readonly bytes: ModelFileBytes;
  written: WrittenFile | null;
}

export class ModelStore {
  private readonly open = new Map<string, Promise<Open>>();
  private readonly removing = new Set<string>();
  private stopping = false;

  constructor(
    private readonly dir: string,
    private readonly onSaved: (modelId: string) => void = () => {},
    private readonly writeFileSafely?: ModelFileWriter,
    private readonly db?: Db,
  ) {}

  private file(modelId: string): string {
    if (!/^[a-z0-9-]{8,64}$/.test(modelId)) throw new Error(`[mutinybim-web] "${modelId}" is not a model id this app made`);
    return path.join(this.dir, `${modelId}.json`);
  }

  /** Writes a new model's first snapshot. */
  async create(modelId: string, kind: StarterKind): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.file(modelId), canonicalJson(starterModel(modelId, kind)), { flag: "wx" });
  }

  private async load(modelId: string): Promise<{ readonly head: ModelState; readonly host: InMemoryHostSnapshot | null; readonly copyShares: readonly CopyShare[]; readonly records?: MergeRecords }> {
    const raw = await readFile(this.file(modelId), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isModelFile(parsed)) return { head: parsed.host.main.head, host: parsed.host, ...(parsed.mergeRecords ? { records: parsed.mergeRecords } : {}), copyShares: readCopyShares(parsed.privateCopyShares) };
    if (isModelState(parsed)) return { head: parsed, host: null, copyShares: [] };
    throw new Error(`[mutinybim-web] the saved file for model ${modelId} is not a model`);
  }

  private async persist(modelId: string, opened: Open, copyShares = opened.copyShares, recordActivity = true, requiredRevision?: number, nextRecords?: MergeRecords): Promise<boolean> {
    const main = opened.host.main.sequencer;
    // A merge may decide while a snapshot reads several copies. If so,
    // recapture the copies together with the receipt and the registry state.
    let records, host;
    do {
      records = opened.records;
      host = await opened.host.snapshot();
    } while (records !== opened.records);
    records = nextRecords ?? records;
    const revision = host.main.head.revision;
    if (requiredRevision !== undefined && revision !== requiredRevision) return false;
    const target = this.file(modelId);
    const body = await opened.bytes.encode(FILE_FORMAT, host, {
      ...(records.reviews.length || records.protection ? { mergeRecords: records } : {}),
      ...(copyShares.length > 0 ? { privateCopyShares: copyShares } : {}) } satisfies Omit<ModelFile, "format" | "host">);
    opened.written = null;
    if (requiredRevision === undefined && this.writeFileSafely) {
      // A custom writer does not provide a handle to prove which file it wrote.
      await this.writeFileSafely(target, body);
    } else {
      const stamp = await writeThenRename(target, body, requiredRevision === undefined ? undefined :
        async () => (await main.head()).revision === requiredRevision);
      if (stamp === false) return false;
      if (requiredRevision !== undefined && (!stamp || !sameFile(stamp, await stat(target, { bigint: true })))) return false;
      if (stamp) opened.written = { revision, stamp };
    }
    if (recordActivity) this.onSaved(modelId);
    return requiredRevision === undefined || (await main.head()).revision === requiredRevision;
  }

  /** All file writes for this model share one queue. A concurrent confirmation cannot replace a newer snapshot with old bytes. */
  private queueSave(modelId: string, opened: Open, requiredRevision?: number): Promise<boolean> {
    const pending = opened.saving.then(() => this.persist(modelId, opened, opened.copyShares, true, requiredRevision));
    opened.saving = pending.then(() => undefined, () => undefined);
    return pending;
  }

  /** Prove this exact Main revision reached the saved model file, or give no receipt. */
  async confirmSavedRevision(modelId: string, revision: number): Promise<boolean> {
    const opening = this.served(modelId);
    const opened = await opening;
    // Drain the sequencer BEFORE entering the shared disk write queue so Saver's pending write can finish without deadlock.
    await opened.host.main.sequencer.settled();
    // Removal waits for the queue, but this request has not joined it yet.
    // Do not recreate the archived file or overwrite a replacement model.
    if (this.open.get(modelId) !== opening) return false;
    const pending = opened.saving.then(async () => await this.syncWritten(modelId, opened, revision) ||
      this.persist(modelId, opened, opened.copyShares, true, revision));
    opened.saving = pending.then(() => undefined, () => undefined);
    return pending;
  }

  /**
   * The edit's own save usually wrote this revision a moment ago. Then the file only needs to reach the disk itself,
   * not to be written a second time. False when the file is not the one that write left, or either revision moved on.
   */
  private async syncWritten(modelId: string, opened: Open, revision: number): Promise<boolean> {
    const { written, host } = opened;
    const main = host.main.sequencer;
    if (written?.revision !== revision || (await main.head()).revision !== revision) return false;
    let handle;
    try {
      const target = this.file(modelId);
      handle = await open(target, "r+");
      if (!sameFile(written.stamp, await handle.stat({ bigint: true }))) return false;
      await handle.sync();
      // Syncing an unlinked file does not make a new file at this path durable.
      if (!sameFile(written.stamp, await stat(target, { bigint: true }))) return false;
    } catch {
      // Not readable as the file we wrote: write it again, which reports what is wrong.
      return false;
    } finally { await handle?.close(); }
    return (await main.head()).revision === revision;
  }

  private async openModel(modelId: string): Promise<Open> {
    const saved = await this.load(modelId);
    const started: { opened: Open | null } = { opened: null };
    const saver = new Saver(modelId, async () => {
      // Share the same per-model write queue as confirmSavedRevision and copy-share updates so no two writes race on disk.
      if (started.opened) await this.queueSave(modelId, started.opened);
    });
    const merges = this.db ? new HostedMerges(this.db, this, modelId, () => opened.records, async records => {
      const writing = opened.saving.then(async () => {
        if (await this.open.get(modelId) !== opened) throw new Error("This model is no longer available.");
        await this.persist(modelId, opened, opened.copyShares, true, undefined, records);
        opened.records = records;
      });
      opened.saving = writing.then(() => {}, () => {});
      return writing;
    }, records => { opened.records = records; }) : null;
    // An edit is durable, and its author answered, once the write that holds it has landed (#519).
    const host = await InMemoryBranchHost.start(saved.head, {}, merges?.bind ?? null, {
      pullRules: () => opened.records.protection,
    }, saved.host ?? undefined, { save: () => saver.save() });
    const stopSaving = host.onChange((what) => {
      if (what === "records") void saver.save().catch(() => {});
    });
    const opened: Open = { host, saver, stopSaving, merges, records: saved.records ?? { sequence: 0, reviews: [] }, copyShares: saved.copyShares, saving: Promise.resolve(), bytes: new ModelFileBytes(), written: null };
    started.opened = opened;
    if (this.stopping) saver.stop("stopping");
    return opened;
  }

  async mergesFor(modelId: string): Promise<HostedMerges | null> {
    return (await this.served(modelId)).merges;
  }

  private served(modelId: string): Promise<Open> {
    if (this.removing.has(modelId)) return Promise.reject(new Error("This model is no longer available."));
    let opened = this.open.get(modelId);
    if (!opened) {
      opened = this.openModel(modelId);
      this.open.set(modelId, opened);
      opened.catch((err: unknown) => {
        console.error("[mutinybim-web] a model couldn't be opened", { modelId, err });
        this.open.delete(modelId);
      });
    }
    return opened;
  }

  /** One lineage index per request, even for a list containing many proposals.
   * Call only for accounts whose project edit access was just verified. */
  async mergeScopes(baseModelId: string) {
    const opened = await this.served(baseModelId);
    const rows = new Map((await opened.host.registry.rows(baseModelId)).map(row => [row.lineage.id, row]));
    const merged = (lineage: Lineage) => opened.host.registry.stateOf(lineageModelId(baseModelId, lineage)) === "merged";
    return (branchId: string, userId: string) => {
      if (!rows.has(branchId)) return null;
      const links = lineageChain(id => rows.get(id)?.lineage, branchId);
      const chain = links.map(({ lineage }) => rows.get(lineage.id)!);
      const rights = lineageRights({ userId, model: { read: true, edit: true }, chain, grants: opened.copyShares });
      const source = chain[0]?.lineage;
      // An open branch whose parent already merged goes where the parent went (re-parent on merge).
      const target = source?.state === "open" ? mergeTarget(links, merged)?.lineage : chain[1]?.lineage;
      return { source, parent: chain[1]?.lineage, target: target ?? chain[1]?.lineage, ancestors: chain.slice(1).map(row => row.lineage), rights };
    };
  }

  /** Existing project grants reach the root; the shared lineage rules decide each copy. */
  async copyAdmission(baseModelId: string, modelId: string, personId: string, canEditRoot: boolean): Promise<{ readonly lineage: PrincipalLineage; readonly canWrite: boolean; readonly role: string; readonly name: string; readonly openProposalLine?: boolean } | null> {
    const opened = await this.served(baseModelId);
    const chain = await opened.host.chainOf(modelId);
    const here = chain?.[0];
    if (!chain || !here) return null;
    const rightsOf: PrincipalLineage["rightsOf"] = (on) => lineageRights({
      userId: personId, model: { read: true, edit: canEditRoot }, chain: on, grants: opened.copyShares,
    });
    const rights = rightsOf(chain);
    const mine = rightsOn(rights, here.lineage.id);
    const branch = parseBranchModelId(modelId);
    // Every copy from this one up to Main is an open proposal, each made from the next. A proposal
    // of a proposal reaches Main's linked models the way a direct one does, never around a private or closed copy.
    const root = chain[chain.length - 1]?.lineage;
    const openProposalLine = branch?.baseModelId === baseModelId && branch.branchId === here.lineage.id &&
      chain.length >= 2 && root?.parent === null && root.state === "open" &&
      chain.slice(0, -1).every(({ lineage }, i) => lineage.state === "open" && lineage.role === "proposal" &&
        lineage.parent?.lineageId === chain[i + 1]?.lineage.id);
    return mine.has("read") ? { ...(openProposalLine ? { openProposalLine } : {}), lineage: { lineageId: here.lineage.id, personId, rights, rightsOf }, canWrite: mine.has("edit"), role: here.lineage.role, name: here.lineage.name } : null;
  }

  /** Copy access settings are visible only to each private working copy's creator. */
  async copySharing(baseModelId: string, creatorId: string): Promise<readonly PrivateCopySharing[]> {
    const opened = await this.served(baseModelId);
    return (await opened.host.registry.rows(baseModelId))
      .filter(({ lineage }) => lineage.parent !== null && lineage.role === "private_option" && lineage.createdBy.kind === "person" && lineage.createdBy.subject === creatorId)
      .map(({ lineage }) => ({
        id: lineage.id, name: lineage.name, open: lineage.state === "open",
        shares: opened.copyShares.filter((row) => row.lineageId === lineage.id && row.grantedBy === creatorId)
          .map(({ userId, capability }) => ({ userId, capability })),
      }));
  }

  /** Only the creator may name another person. This never changes the model's own grants. */
  async changeCopyShare(baseModelId: string, input: { readonly copyId: string; readonly creatorId: string; readonly userId: string; readonly capability: CopyShareCapability | null }): Promise<boolean> {
    const opened = await this.served(baseModelId);
    const saved = opened.saving.then(async () => {
      const owned = (await this.copySharing(baseModelId, input.creatorId)).find((copy) => copy.id === input.copyId);
      if (!owned || input.userId === input.creatorId || (input.capability !== null && !owned.open)) return false;
      const previous = opened.copyShares.find((r) => r.lineageId === input.copyId && r.userId === input.userId);
      if ((previous?.capability ?? null) === input.capability) return true;
      const next = opened.copyShares.filter((r) => !(r.lineageId === input.copyId && r.userId === input.userId));
      if (input.capability !== null) next.push({
        lineageId: input.copyId, userId: input.userId, grantedBy: input.creatorId, capability: input.capability,
      });
      // A setting is visible to the authorizer only after its snapshot was saved.
      await this.persist(baseModelId, opened, next);
      opened.copyShares = next;
      return true;
    });
    opened.saving = saved.then(() => undefined, () => undefined);
    return saved;
  }

  /** Files currently publish to all readers of Main. A named-only copy or its descendants cannot use that destination. */
  async filesCanPublishFrom(modelId: string, legacy = false): Promise<boolean> {
    const branch = parseBranchModelId(modelId);
    if (!branch) return !modelId.includes("~");
    const { host } = await this.served(branch.baseModelId);
    const chain = await host.chainOf(modelId);
    // Older printing indexed every branch on the base, even after its
    // metadata was deleted. Retain those existing files, not new writes.
    return chain === null ? legacy : chain.every(({ lineage }) => lineage.parent === null || lineageRole(lineage.role)?.read === "parent_readers");
  }

  /** The hub for Main or one of its branches (`<model>~<branch>`); null for a branch this process doesn't have. */
  async hubFor(baseModelId: string, requested: string | null): Promise<SyncHub | null> {
    const opened = await this.served(baseModelId);
    if (requested === null || requested === baseModelId) return opened.host.main.hub;
    const branch = await opened.host.open(requested);
    if (branch) return branch.hub;
    return parseBranchModelId(requested) ? null : opened.host.main.hub;
  }

  /** The branch may release only an exact revision present in the hosted saved snapshot. */
  async keepExactCopyRevision(baseModelId: string, modelId: string, revision: number): Promise<boolean> {
    const opened = await this.served(baseModelId);
    const saved = opened.saving.then(async () => {
      const copy = await opened.host.open(modelId);
      if (!copy || (await copy.sequencer.head()).revision !== revision) return false;
      // Saving the current state for a read-only export is not a model edit.
      await this.persist(baseModelId, opened, opened.copyShares, false);
      return (await copy.sequencer.head()).revision === revision;
    });
    opened.saving = saved.then(() => undefined, () => undefined);
    return saved;
  }

  /** #1401: Main's or one branch's changes since `revision`; null when that branch doesn't exist. */
  async changesSinceOn(baseModelId: string, modelId: string, revision: number) {
    const served = await (await this.host(baseModelId)).open(modelId);
    return served ? served.store.changesSince(revision) : null;
  }

  /** Main, its branches and saved versions for one model, opened if it isn't already. */
  async host(modelId: string): Promise<InMemoryBranchHost> {
    return (await this.served(modelId)).host;
  }

  async head(modelId: string): Promise<ModelState> {
    const opened = this.open.get(modelId);
    if (opened) return (await opened).host.main.sequencer.head();
    return (await this.load(modelId)).head;
  }

  /** Head state for Main or one of its branches (`<model>~<branch>`); null when a requested branch does not exist. */
  async headFor(baseModelId: string, requested: string | null): Promise<ModelState | null> {
    if (requested === null || requested === baseModelId) return this.head(baseModelId);
    const opened = await this.served(baseModelId);
    const branch = await opened.host.open(requested);
    if (branch) return branch.sequencer.head();
    return parseBranchModelId(requested) ? null : opened.host.main.sequencer.head();
  }

  /** Stops serving a deleted model and sets its file aside (renamed, not erased, so a mistake can be undone by hand). */
  async remove(modelId: string): Promise<void> {
    if (this.removing.has(modelId)) throw new Error("This model is no longer available.");
    this.removing.add(modelId);
    try {
      const pending = this.open.get(modelId);
      this.open.delete(modelId);
      if (pending) {
        const opened = await pending;
        opened.stopSaving();
        // A page still connected can no longer save: its edits are refused as not saved, and the file is not written again.
        opened.saver.stop("deleted");
        await opened.saver.idle();
        await opened.saving;
        opened.bytes.release();
      }
      await rename(this.file(modelId), `${this.file(modelId)}.deleted-${Date.now()}`);
    } finally {
      this.removing.delete(modelId);
    }
  }

  /** Persist an explicit release before telling the person it was saved. */
  async saveNow(modelId: string): Promise<void> {
    const opened = await this.served(modelId);
    const writing = opened.saving.then(async () => { await this.persist(modelId, opened); });
    opened.saving = writing.catch((err: unknown) => console.error("[mutinybim-web] explicit model save failed", { modelId, err }));
    await writing;
  }

  /** Wake failed writes even when the socket or request being drained is awaiting one. */
  beginShutdown(): void {
    this.stopping = true;
    for (const pending of this.open.values()) {
      // A failed open already reports its error and has no active saver.
      void pending.then(({ saver }) => saver.stop("stopping"), () => {});
    }
  }

  /** Waits until every open model's changes are in its file (shutdown). A write that fails now is not tried again. */
  async flush(): Promise<void> {
    for (const [modelId, pending] of this.open) {
      const opened = await pending;
      opened.saver.stop("stopping");
      await opened.host.drain().catch((err: unknown) => console.error("[mutinybim-web] a model's last edits could not be saved before stopping", { modelId, err }));
      await opened.saver.idle();
      await opened.saving;
    }
  }
}
