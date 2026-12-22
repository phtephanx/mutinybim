import path from "node:path";
import { valueOrThrow } from "@permitzip/bim-object-store/result";
import { diskFileUrl, diskObjectStore } from "@permitzip/bim-object-store/disk";
import { builtinRegistry, type Registry } from "@permitzip/bim-kernel";
import type { LinkedModelIndex } from "@permitzip/bim-lint";
import { savedDrawingsApart } from "@permitzip/bim-mcp";
import type { SheetTitle } from "@permitzip/bim-editor/contracts/building-model/sheet-title";
import type { FirmClassesSource, LinkedModelsForFit, SheetImagesFor, StoreSheetPdf, ViewToolsHost } from "./capabilities";
import type { ResolveSheetTitle } from "./sheet-title";

/** A local file link does not expire; the tool still says how long it lasts, so a day is what it reports. */
export const LOCAL_LINK_SECONDS = 24 * 60 * 60;

/** Local downloads use file URLs and report a one-day lifetime. */
export function localFileLink(dir: string) {
  return (key: string) => ({ downloadUrl: valueOrThrow(diskFileUrl(dir, key)), expiresInSeconds: LOCAL_LINK_SECONDS });
}

/** A sheet print must use a new key, even when the bytes are identical. */
export function localSheetPdfStore(dir: string): StoreSheetPdf {
  const store = diskObjectStore(dir);
  const link = localFileLink(dir);
  return async (_extra, _projectId, key, bytes) => {
    const { existed } = valueOrThrow(await store.put(key, bytes, { contentType: "application/pdf", ifAbsent: true }));
    if (existed) throw new Error(`The PDF was drawn but "${key}" is already stored.`);
    return link(key);
  };
}

/** The same title-block fallback for every project (blank unless given). */
export function localSheetTitle(title: Partial<SheetTitle> = {}): ResolveSheetTitle {
  return async () => ({ projectName: title.projectName ?? "", projectNumber: title.projectNumber ?? "", firmName: title.firmName ?? "" });
}

/** The given class registry as the firm's classes (default: the built-in classes, so firm-class graphics print as their parent category). */
export function localFirmClasses(registry: Registry = builtinRegistry()): FirmClassesSource {
  return async () => ({ registry });
}

/** Load sheet pictures by file id from the host's image folder. */
export function localSheetImages(dir: string): SheetImagesFor {
  const store = diskObjectStore(dir);
  return () => ({
    async load(fileId) {
      const bytes = valueOrThrow(await store.getBytes(fileId));
      if (!bytes) throw new Error(`No picture "${fileId}" is stored here.`);
      return bytes;
    },
  });
}

/** The linked models a local server knows (none unless given), for a plan's fit. */
export function localLinkedModels(models: readonly LinkedModelIndex[] = []): LinkedModelsForFit {
  return async () => models;
}

/** The views and sheets host for a local server: drawn in a process apart, PDFs and pictures on disk under `dir`. */
export function localViewToolsHost(dir: string, overrides: Partial<ViewToolsHost> = {}): ViewToolsHost {
  return {
    storeSheetPdf: localSheetPdfStore(path.join(dir, "printed")),
    sheetTitle: localSheetTitle(),
    firmClasses: localFirmClasses(),
    sheetImages: localSheetImages(path.join(dir, "images")),
    linkedModels: localLinkedModels(),
    drawings: savedDrawingsApart,
    ...overrides,
  };
}
