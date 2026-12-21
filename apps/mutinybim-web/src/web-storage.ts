// SPDX-License-Identifier: Apache-2.0
import { existsSync } from "node:fs";
import { mkdir, statfs } from "node:fs/promises";
import path from "node:path";
import { parseBranchModelId } from "@permitzip/bim-kernel";
import type { ObjectStore } from "@permitzip/bim-object-store";
import { diskFileUrl, diskObjectStore } from "@permitzip/bim-object-store/disk";
import { valueOrThrow } from "@permitzip/bim-object-store/result";
import type { SyncHub } from "@permitzip/bim-sync";
import type { WebConfig } from "./config";
import type { ifcReferences } from "./ifc-references";
import type { HostedUploads } from "./uploads";
import type { Db } from "./db";
import { createJsonFileLibraryAssetRepository, createLibraryAssetStore, type LibraryAssetStore, type LibraryCatalog, type LibraryBlobStore } from "./library-asset-store";
import { ModelCreator } from "./model-creation";
import { createModelFileStore, type ModelFileStore } from "./model-file-store";
import { ModelStore } from "./models";
import type { NotePublicationModels } from "./note-publication";

/**
 * The model operations used by the web routes, without requiring a disk store.
 * A replicated host must route hubFor to its shared model owner; independent
 * per-process authorities would allow conflicting writes to the same model.
 */
export type WebModelHub = Pick<SyncHub, "join" | "handle" | "leave">;

export interface WebModels extends Pick<ModelStore,
  "head" | "headFor" | "copyAdmission" | "copySharing" | "changeCopyShare" |
  "filesCanPublishFrom" | "keepExactCopyRevision" | "confirmSavedRevision" | "remove"
>, NotePublicationModels {
  /** A custom model authority may omit hosted branch review. */
  mergesFor?: ModelStore["mergesFor"];
  hubFor(baseModelId: string, requested: string | null): Promise<WebModelHub | null>;
  /**
   * #1401: the changes on Main or one branch since `revision` (ids only are
   * read), so a waiting approval can tell later work that touches none of
   * its records from a conflict. Absent, or null: any later change reads as
   * stale, as before.
   */
  changesSinceOn?(baseModelId: string, modelId: string, revision: number): Promise<readonly { readonly revision: number; readonly elements: readonly { readonly id: string }[]; readonly removedIds?: readonly string[] }[] | null>;
}

export type WebModelCreator = Pick<ModelCreator, "create" | "fork" | "forkReceipt" | "recover" | "cancel">;

/** One cohesive backend. A host must supply every member; no local fallback is mixed in. */
export interface WebStorage<Models extends WebModels = WebModels> {
  readonly models: Models;
  readonly creator: WebModelCreator;
  readonly files: ModelFileStore;
  readonly library: LibraryAssetStore;
  readonly uploads?: HostedUploads;
  readonly ifc?: ReturnType<typeof ifcReferences>;
  /** Signal pending operations to stop retrying. Keep all resources usable until close. */
  beginShutdown?(): void | Promise<void>;
  /** Drain writes and release only resources owned by this bundle. The app closes db afterwards. */
  close(): Promise<void>;
}

export interface WebStorageContext {
  readonly config: WebConfig;
  /** The app owns this records store and its lifetime. */
  readonly db: Db;
}

/** Called once during app construction. The host prepares any async connections beforehand. */
export type WebStorageFactory<Models extends WebModels = WebModels> = (context: WebStorageContext) => WebStorage<Models>;

/** The existing personal/self-hosted storage layout and durability behavior. */
export function createLocalWebStorage({ config, db }: WebStorageContext, bucket?: ObjectStore,
  hosted?: { uploads: HostedUploads; ifc?: ReturnType<typeof ifcReferences>; library?: ObjectStore | { blobs: LibraryBlobStore }; catalog?: LibraryCatalog }): WebStorage<ModelStore> {
  const touches = new Set<Promise<void>>();
  const models = new ModelStore(path.join(config.dataDir, "models"), (modelId) => {
    const touch: Promise<void> = db.touchModel(modelId)
      .catch((err: unknown) => console.error("[mutinybim-web] touching model updated_at failed", { modelId, err }))
      .finally(() => touches.delete(touch));
    touches.add(touch);
  }, undefined, db);
  const creator = new ModelCreator(db, path.join(config.dataDir, "models"));
  const filesRoot = path.join(config.dataDir, "assistant-files");
  const files = createModelFileStore({
    store: bucket ?? diskObjectStore(filesRoot), files: db.files, origin: config.origin,
    localFileUrl: bucket ? undefined : (key) => valueOrThrow(diskFileUrl(filesRoot, key)),
    canPublishFrom: (modelId, legacy) => models.filesCanPublishFrom(modelId, legacy),
    canExportCopy: async ({ personId, modelId, approvedWrite, revision }) => {
      const baseId = parseBranchModelId(modelId)?.baseModelId;
      if (!baseId) return false;
      const found = await db.accessTo(personId, baseId);
      const copy = found ? await models.copyAdmission(baseId, modelId, personId, found.access !== "view") : null;
      if (!copy || (approvedWrite && !copy.canWrite)) return false;
      return (await models.headFor(baseId, modelId))?.revision === revision;
    },
  });
  // Do not hide a pre-existing disk catalog when enabling managed uploads.
  const index = path.join(config.dataDir, "library-index.json");
  const legacy = hosted?.library && "blobs" in hosted.library && existsSync(index);
  if (legacy) console.warn("Keeping the existing disk library until its catalog is migrated.");
  const library = createLibraryAssetStore(!legacy && hosted?.library && hosted.catalog ? {
    store: hosted.library, repo: hosted.catalog, claims: hosted.uploads,
  } : {
    store: diskObjectStore(path.join(config.dataDir, "library-blobs")),
    async hasSpace(bytes) {
      await mkdir(config.dataDir, { recursive: true });
      const { bavail, bsize } = await statfs(config.dataDir);
      // Keep at least 1 GiB available for accounts, models and exports.
      return bavail * bsize >= bytes + 1024 ** 3;
    },
    repo: createJsonFileLibraryAssetRepository(index),
  });
  return {
    models, creator, files, library, ...(hosted && { uploads: hosted.uploads, ifc: hosted.ifc }),
    beginShutdown: () => models.beginShutdown(),
    async close() {
      try { await models.flush(); }
      finally { await Promise.all(touches); }
    },
  };
}
