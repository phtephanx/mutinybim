import path from "node:path";
import type { ObjectStore } from "@permitzip/bim-object-store";
import { diskObjectStore } from "@permitzip/bim-object-store/disk";
import { listFolder } from "@permitzip/bim-object-store/list-folder";
import { valueOrThrow } from "@permitzip/bim-object-store/result";
import { savedDrawingsApart } from "@permitzip/bim-mcp";
import type { LinkedModelStoreys } from "@permitzip/bim-editor/contracts/building-model/linked-levels-contract";
import { localFileLink, localFirmClasses, localSheetTitle, localSheetImages, localSheetPdfStore } from "../views/local";
import { memoryBlockSnapshotStore, type BlockSnapshotStore } from "./block-snapshots";
import {
  NO_LINKED_BACKGROUNDS,
  type BlockSnapshotsFor,
  type DrawingSetFiles,
  type DrawingSetFilesFor,
  type DrawingSetToolsHost,
  type IssueApprovalCheck,
  type LinkedBackgroundsFor,
  type LinkedStoreysFor,
  type QuestionNotices,
  type RenderToolsHost,
  type StoreProjectFile,
} from "./capabilities";

export { memoryDrawingSetFiles } from "./memory";

/** Where a stored set file is downloaded from, and for how long the link works. */
export type DrawingSetLink = (key: string) => { readonly downloadUrl: string; readonly expiresInSeconds: number };

const NOT_FILED = "This server keeps issued sets in its output folder; there is no project Workspace to file them in. The download link still works.";

/**
 * Printed and issued sets kept in an object store, under the tools' own
 * project/model paths. There is no project Workspace to file an issue in.
 * DrawingSetFiles reports failures by rejecting, so a store's error is thrown
 * here as it is: the tool shows its message.
 *
 * @param store - Where the sets are kept.
 * @param link - Where each stored file is downloaded from.
 * @returns The set files the drawing-set tools write through.
 */
export function storeDrawingSetFiles(store: ObjectStore, link: DrawingSetLink): DrawingSetFiles {
  return {
    async put(key, bytes, contentType) {
      const { existed } = valueOrThrow(await store.put(key, bytes, { contentType, ifAbsent: true }));
      return { existed, ...link(key) };
    },
    async list(folder, limit) {
      const { objects } = valueOrThrow(await listFolder(store, folder.replace(/\/$/, "")));
      return [...objects]
        .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || b.name.localeCompare(a.name))
        .slice(0, limit)
        .map(({ name, modifiedAt }) => ({ name, createdAt: modifiedAt }));
    },
    read: async (key) => valueOrThrow(await store.getBytes(key)),
    link: async (key) => link(key),
    async fileInProject() {
      return { status: "not_filed", reason: NOT_FILED };
    },
  };
}

/** Printed and issued sets as files under `dir` (the tools' own project/model paths below it), linked as file URLs by default. */
export function localDrawingSetFiles(dir: string, link: DrawingSetLink = localFileLink(dir)): DrawingSetFilesFor {
  const files = storeDrawingSetFiles(diskObjectStore(dir), link);
  return () => files;
}

/** Project files and drawing sets share the same write-once retry behavior. */
export function localStoreProjectFile(dir: string): StoreProjectFile {
  const files = localDrawingSetFiles(dir);
  return (extra, projectId, key, bytes, contentType) => files(extra, projectId).put(key, bytes, contentType);
}

/** No linked-model backgrounds: drawings show only this model's work. */
export const noLinkedBackgrounds: LinkedBackgroundsFor = async () => NO_LINKED_BACKGROUNDS;

/** Issue snapshots of live blocks kept in memory for as long as the server runs (one store for every project). */
export function localBlockSnapshots(store: BlockSnapshotStore = memoryBlockSnapshotStore()): BlockSnapshotsFor {
  return async () => store;
}

/** No approvals check before an issue: nothing here records sign-offs against code rules. */
export const noIssueApprovalChecks: IssueApprovalCheck = async () => null;

/** No question notices: nobody here has a bell to tell. */
export const noQuestionNotices: QuestionNotices = async () => ({ written: 0 });

/** The linked models' storeys a local server knows (none unless given). */
export function localLinkedStoreys(models: readonly LinkedModelStoreys[] = []): LinkedStoreysFor {
  return async () => models;
}

/** Sets drawn in a process apart. Keep sets and images as separate disk roots: either directory may point to another volume. */
export function localDrawingSetToolsHost(
  dir: string,
  { link, ...overrides }: Partial<DrawingSetToolsHost> & { readonly link?: DrawingSetLink } = {},
): DrawingSetToolsHost {
  return {
    setFiles: localDrawingSetFiles(path.join(dir, "sets"), link),
    sheetTitle: localSheetTitle(),
    backgrounds: noLinkedBackgrounds,
    sheetImages: localSheetImages(path.join(dir, "images")),
    blockSnapshots: localBlockSnapshots(),
    issueCheck: noIssueApprovalChecks,
    questionNotices: noQuestionNotices,
    drawings: savedDrawingsApart,
    ...overrides,
  };
}

/** The pictures and view-PDF host for a local server: drawn in a process apart, PDFs and kept pictures on disk under `dir`. */
export function localRenderToolsHost(dir: string, overrides: Partial<RenderToolsHost> = {}): RenderToolsHost {
  return {
    storeSheetPdf: localSheetPdfStore(path.join(dir, "printed")),
    storeProjectFile: localStoreProjectFile(path.join(dir, "files")),
    backgrounds: noLinkedBackgrounds,
    sheetTitle: localSheetTitle(),
    firmClasses: localFirmClasses(),
    drawings: savedDrawingsApart,
    ...overrides,
  };
}
