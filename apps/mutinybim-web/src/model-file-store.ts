/**
 * Where the hosted app keeps a model's stored files (#30). The tool families
 * write printed and issued sets under one person's folder, in their own
 * project and model paths (`@permitzip/bim-mcp-packs`, drawings/set-printing):
 *
 *   <person>/sets/projects/<project>/building-model/
 *     sets/<model>/prints/<stamp>.pdf + .json   a printed set and its record
 *     sets/<model>/issues/<issue>.json          an issue's summary
 *     issues/<issue>/<name>.pdf, manifest…      the issued set itself
 *
 * This store is the pack's own local store with one addition: when a print
 * record or an issue summary is written, the set it describes gets a row in
 * `model_files` (model-files.ts). That is the moment the pack itself treats a
 * set as printed or issued, and the record carries what a row needs. The same
 * reading backfills sets stored before the table existed, and a model's
 * folders are removed when the model is deleted.
 *
 * Everything is kept in one ObjectStore (@permitzip/bim-object-store): a disk
 * folder by default (`<data>/assistant-files`).
 */
import { createHash } from "node:crypto";
import { parseBranchModelId } from "@permitzip/bim-kernel";
import type { ObjectStore, StoredObject } from "@permitzip/bim-object-store";
import type { ObjectStoreError } from "@permitzip/bim-object-store/errors";
import { listFolder } from "@permitzip/bim-object-store/list-folder";
import { isObjectKey, parseObjectKey } from "@permitzip/bim-object-store/object-key";
import { ok, valueOrThrow, type Result } from "@permitzip/bim-object-store/result";
import { scopedObjectStore } from "@permitzip/bim-object-store/scoped";
import { storeDrawingSetFiles } from "@permitzip/bim-mcp-packs/drawings/local";
import type { DrawingSetFiles, DrawingSetFilesFor } from "@permitzip/bim-mcp-packs/drawings/capabilities";
import { modelExportKind, modelFileId, type ModelFile, type ModelFileDetail, type ModelFileKind, type ModelFiles, type ModelFileSheet, type RecordedFile } from "./model-files";
import { copyExportDirectory, createCopyExportStore, type SavedCopyFile } from "./copy-export-store";

const BASE = String.raw`projects/[^/]+/building-model`;
const SET_MODEL_FOLDER = new RegExp(String.raw`^${BASE}/sets/([^/]+)/`);
const PRINT_RECORD = new RegExp(String.raw`^${BASE}/sets/([^/]+)/prints/[^/]+\.json$`);
const ISSUE_SUMMARY = new RegExp(String.raw`^${BASE}/sets/([^/]+)/issues/[^/]+\.json$`);
const PRINT_PDF = new RegExp(String.raw`^${BASE}/sets/[^/]+/prints/[^/]+\.pdf$`);
const ISSUE_PDF = new RegExp(String.raw`^${BASE}/issues/[^/]+/[^/]+\.pdf$`);
/** A stored set's key: the person, then where its folders start, then which kind of folder it is in. */
const STORED_SET = new RegExp(String.raw`^([^/]+)/sets/(${BASE})/(?:sets/[^/]+/prints|issues/([^/]+))/[^/]+$`);
const isSetPdf = (relative: string) => PRINT_PDF.test(relative) || ISSUE_PDF.test(relative);
/** A stored 3D/BIM export's key: `<person>/exports/<model>/<file>`. */
const STORED_EXPORT = /^([^/]+)\/exports\/([^/]+)\/[^/]+$/;

/** A download link is checked against the person's access every time, so it doesn't expire; the tools still say how long it lasts. */
const LINK_SECONDS = 24 * 60 * 60;
/** Written once every set stored before the table existed has a row, so later starts don't read them again. */
const BACKFILL_MARKER = ".model-files-backfilled-v1";

/** A stored object's length and SHA-256, read as a stream so a large PDF is never held whole. */
async function digestOf(stored: StoredObject): Promise<{ readonly sizeBytes: number; readonly sha256: string }> {
  const hash = createHash("sha256");
  let sizeBytes = 0;
  const reader = stored.body.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    hash.update(next.value);
    sizeBytes += next.value.byteLength;
  }
  return { sizeBytes, sha256: hash.digest("hex") };
}

/** A read's value, where a key the store can't hold names nothing stored; any other failure rejects. */
function storedOrNull<T, E extends Error & { readonly _tag: string }>(result: Result<T | null, E>): T | null {
  return !result.ok && result.error._tag === "InvalidObjectKey" ? null : valueOrThrow(result);
}

/** What a model file store is built on. */
export interface ModelFileStoreOptions {
  /** Where the files are kept: one folder per person, plus `copy-exports/`. */
  readonly store: ObjectStore;
  readonly files: ModelFiles;
  /** The app's address, for download links. */
  readonly origin: string;
  /** Disk-only links for set files without model_files rows. */
  readonly localFileUrl?: (storageKey: string) => string;
  /** Files are listed on Main. Do not write an artifact from a narrower branch audience. */
  readonly canPublishFrom?: (modelId: string, legacy: boolean) => Promise<boolean>;
  readonly canExportCopy?: (input: Pick<SaveModelExportInput, "personId" | "modelId" | "approvedWrite" | "revision">) => Promise<boolean>;
}

export interface BackfillResult {
  /** Records read. */
  readonly found: number;
  /** Rows newly saved. */
  readonly saved: number;
  /** Records that couldn't be read or saved; the next start tries again while there are any. */
  readonly failed: number;
}

export interface SaveModelExportInput {
  readonly personId: string;
  readonly modelId: string;
  readonly target: string;
  readonly label?: string;
  readonly fileName: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly revision: number | null;
  readonly createdAt?: string;
  /** A saved edit or part write still requires write access to this destination. */
  readonly approvedWrite?: boolean;
  /** Recheck any source guard after writing bytes, before a copy receipt becomes visible. */
  readonly verifySource?: () => Promise<boolean>;
}

export interface SavedModelExport {
  readonly fileId: string;
  readonly downloadUrl: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

/** Where the hosted app keeps a model's stored files, and their `model_files` rows. */
export interface ModelFileStore {
  /** Remote files use authenticated manifest routes and may support signed downloads. */
  readonly remoteDownloads?: Pick<ObjectStore, "head" | "signReadUrl">;
  /** The drawing-set store the tool families write through, for one person. */
  setFilesFor(personId: string): DrawingSetFilesFor;
  /** Stores one 3D/BIM export under `<person>/exports/<model>/`, records it in `model_files`, and returns its authenticated download link. */
  saveExport(input: SaveModelExportInput): Promise<SavedModelExport>;
  /** Call these only after checking the exact copy, never with a base-model grant alone. */
  copyExports(modelId: string): Promise<readonly ModelFile[]>;
  copyExport(modelId: string, fileId: string): Promise<SavedCopyFile | null>;
  /** Gives every set stored before the table existed its row. Runs once per data folder. */
  backfill(): Promise<BackfillResult | "done_before">;
  /** A file's bytes, to stream to someone already allowed to read them; null when they are no longer stored. Cancel `body` when it isn't sent. */
  open(file: Pick<ModelFile, "storage_key">): Promise<Result<StoredObject | null, ObjectStoreError>>;
  /** What each set's own record says of it (its sheets, the assistant that made it), by file id. A file whose record can't be read is left out. Never throws. */
  describe(files: readonly Pick<ModelFile, "id" | "kind" | "model_id" | "storage_key">[]): Promise<Map<string, ModelFileDetail>>;
  /** Removes a deleted model's stored sets. Never throws: what couldn't be removed is logged. */
  removeStored(modelId: string, files: readonly Pick<ModelFile, "storage_key">[]): Promise<void>;
  downloadUrl(fileId: string): string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The model a sets folder belongs to. The pack names the folder after the
 * model id with anything outside `A-Za-z0-9._-` replaced by `_`; this app's
 * model ids have no `_`, so one only appears where a branch id followed
 * (`<model>~<branch>`), and a branch's sets belong to its model.
 */
function modelOfFolder(segment: string): string {
  return segment.split("_")[0] ?? segment;
}

/** Undo the drawing set folder's encoding of the model/branch separator. */
function sourceOfFolder(segment: string): string {
  return segment.replace("_", "~");
}

interface SetRecord {
  readonly kind: ModelFileKind;
  readonly name: string;
  readonly revision: number;
  readonly createdAt: string;
  /** The set's PDF, relative to the person's sets folder. */
  readonly pdfFile: string;
}

/** What a print record or an issue summary says about its set; null when it isn't one this app can list. */
function readSetRecord(relative: string, bytes: Uint8Array): SetRecord | null {
  const print = PRINT_RECORD.test(relative);
  if (!print && !ISSUE_SUMMARY.test(relative)) return null;
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!isRecord(parsed)) return null;
  const at = print ? parsed.printedAt : parsed.issuedAt;
  const { modelRevision, pdfFile, name } = parsed;
  if (typeof at !== "string" || Number.isNaN(Date.parse(at)) || typeof modelRevision !== "number" || !Number.isSafeInteger(modelRevision) || typeof pdfFile !== "string") return null;
  if (!(print ? PRINT_PDF : ISSUE_PDF).test(pdfFile)) return null;
  if (print) return { kind: "printed_set", name: "Printed set", revision: modelRevision, createdAt: new Date(at).toISOString(), pdfFile };
  if (typeof name !== "string" || name.trim() === "") return null;
  return { kind: "issued_set", name: name.trim().slice(0, 200), revision: modelRevision, createdAt: new Date(at).toISOString(), pdfFile };
}

/** The most sheets of one set the Files page names. */
const SHEETS_SHOWN = 500;

/** A short line of text from a record, or null. */
function words(value: unknown, limit: number): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, limit) : null;
}

/** What a set's record says beyond its row. Unknown shapes are read as far as they go. */
function detailOf(parsed: unknown): ModelFileDetail | null {
  if (!isRecord(parsed)) return null;
  const sheets: ModelFileSheet[] = [];
  for (const sheet of Array.isArray(parsed.sheets) ? parsed.sheets.slice(0, SHEETS_SHOWN) : []) {
    const number = isRecord(sheet) ? words(sheet.number, 60) : null;
    if (!isRecord(sheet) || !number) continue;
    const revision = typeof sheet.revision === "number" ? String(sheet.revision) : words(sheet.revision, 40);
    sheets.push({ number, title: words(sheet.title, 200), revision });
  }
  return { sheets, madeWith: words(parsed.printedByName, 120) ?? words(parsed.issuedByName, 120) };
}

/**
 * The hosted app's model file store over one object store.
 *
 * @param options - The object store, the rows table, the app's address and its publication checks.
 * @returns The store.
 */
export function createModelFileStore(options: ModelFileStoreOptions): ModelFileStore {
  const { store } = options;
  const copies = createCopyExportStore(store, options.origin, options.canExportCopy);
  /** The folders directly under `folder`; none when it isn't there or can't be a folder. */
  const folders = async (folder: string) => (isObjectKey(folder) ? valueOrThrow(await listFolder(store, folder)).folders : []);

  const keyOf = (personId: string, relative: string) => `${personId}/sets/${relative}`;
  const downloadUrl = (fileId: string) => `${options.origin}/files/${fileId}`;
  const publishable = (source: string, legacy = false) => options.canPublishFrom?.(source, legacy) ?? Promise.resolve(true);
  const NOT_PUBLISHABLE = "Files for this copy are not published to Main. Use an approved shared copy to publish files.";

  /** Saves the row for the set a record describes. "skipped": not a set record, or its PDF isn't stored. */
  async function index(personId: string, relative: string, bytes: Uint8Array, legacy = false): Promise<RecordedFile | "skipped"> {
    const record = readSetRecord(relative, bytes);
    const folder = (PRINT_RECORD.exec(relative) ?? ISSUE_SUMMARY.exec(relative))?.[1];
    if (!record || !folder) return "skipped";
    const pdfFolder = SET_MODEL_FOLDER.exec(record.pdfFile)?.[1];
    if (!await publishable(sourceOfFolder(folder), legacy) || (pdfFolder && !await publishable(sourceOfFolder(pdfFolder), legacy))) return "skipped";
    const storageKey = keyOf(personId, record.pdfFile);
    const stored = storedOrNull(await store.get(storageKey));
    if (!stored) {
      console.warn("[mutinybim-web] a set's record names a PDF that isn't stored; it isn't listed", { personId, record: relative });
      return "skipped";
    }
    const pdf = await digestOf(stored);
    const recorded = await options.files.record({
      modelId: modelOfFolder(folder),
      createdBy: personId,
      kind: record.kind,
      name: record.name,
      contentType: "application/pdf",
      sizeBytes: pdf.sizeBytes,
      sha256: pdf.sha256,
      revision: record.revision,
      createdAt: record.createdAt,
      storageKey,
    });
    if (recorded === "no_model") console.warn("[mutinybim-web] a stored set belongs to no model here (deleted?); it isn't listed", { personId, record: relative });
    return recorded;
  }

  return {
    downloadUrl,
    remoteDownloads: options.localFileUrl ? undefined : store,
    copyExports: copies.list,
    copyExport: copies.get,

    async saveExport(input) {
      if (parseBranchModelId(input.modelId)) {
        if (!options.canExportCopy) throw new Error(NOT_PUBLISHABLE);
        // The script renderer already produced this exact safe download name.
        return copies.save(input, input.fileName);
      }
      const safeFile =
        input.fileName
          .normalize("NFKD")
          .replace(/[^A-Za-z0-9._-]/g, "-")
          .replace(/^[.-]+/, "")
          .slice(0, 100) || "export.glb";
      if (input.modelId.includes("~") || !await publishable(input.modelId)) throw new Error(NOT_PUBLISHABLE);
      const baseModelId = input.modelId;
      const safePerson = input.personId.replace(/[^A-Za-z0-9._-]/g, "_");
      const safeModel = baseModelId.replace(/[^A-Za-z0-9._-]/g, "_");
      const createdAt = input.createdAt ?? new Date().toISOString();
      const stamp = createdAt.replace(/[:.]/g, "-");
      const storageKey = `${safePerson}/exports/${safeModel}/${stamp}-${input.sha256.slice(0, 8)}-${safeFile}`;
      if (!isObjectKey(storageKey)) throw new Error("The export's file name can't be stored.");
      valueOrThrow(await store.put(storageKey, input.bytes, { contentType: input.mime }));
      const kind: ModelFileKind = modelExportKind(input.target);
      const fileId = modelFileId(storageKey);
      const recorded = await options.files.record({
        modelId: baseModelId,
        createdBy: input.personId,
        kind,
        name: (input.label?.trim() || safeFile).slice(0, 200),
        contentType: input.mime,
        sizeBytes: input.bytes.byteLength,
        sha256: input.sha256,
        revision: input.revision,
        createdAt,
        storageKey,
      });
      if (recorded === "no_model") {
        console.warn("[mutinybim-web] an exported file belongs to no model here (deleted?); it isn't listed", { personId: input.personId, modelId: baseModelId });
      }
      return {
        fileId,
        downloadUrl: downloadUrl(fileId),
        sizeBytes: input.bytes.byteLength,
        sha256: input.sha256,
      };
    },

    setFilesFor(personId) {
      // A set PDF's link is its /files/<id> address, checked against the reader's access on each download.
      // Only PDFs get rows. Bucket manifests download through the issued PDF’s row.
      // Person ids are this app's own (UUIDs); one that can't be a folder name is a defect.
      const sets = valueOrThrow(parseObjectKey(`${personId}/sets`));
      const files = storeDrawingSetFiles(scopedObjectStore(store, sets), (relative) => {
        const key = keyOf(personId, relative);
        const url = isSetPdf(relative) ? downloadUrl(modelFileId(key)) : options.localFileUrl?.(key);
        // Internal snapshot and index writes have no public download.
        return { downloadUrl: url ?? "", expiresInSeconds: url ? LINK_SECONDS : 0 };
      });
      const hosted: DrawingSetFiles = {
        ...files,
        async put(relative, bytes, contentType) {
          const folder = SET_MODEL_FOLDER.exec(relative)?.[1];
          if (folder && !await publishable(sourceOfFolder(folder))) throw new Error(NOT_PUBLISHABLE);
          const stored = await files.put(relative, bytes, contentType);
          if (!options.localFileUrl && ISSUE_PDF.test(relative)) return { ...stored, manifestUrl: `${stored.downloadUrl}/manifest` };
          // A retry can repair a failed index, but only from the write-once
          // record that actually landed, never the losing caller's bytes.
          if (PRINT_RECORD.test(relative) || ISSUE_SUMMARY.test(relative)) {
            const record = stored.existed ? await files.read(relative) : bytes;
            if (!record) throw new Error("Cannot read the saved set record to list it.");
            await index(personId, relative, record);
          }
          return stored;
        },
        async fileInProject() {
          return { status: "not_filed", reason: "It is on the model's Files page (My models › Files), where anyone the model is shared with can download it." };
        },
      };
      return () => hosted;
    },

    async backfill() {
      if (valueOrThrow(await store.head(BACKFILL_MARKER))) return "done_before";
      let found = 0;
      let saved = 0;
      let failed = 0;
      const top = valueOrThrow(await listFolder(store, ""));
      for (const personId of top.folders) {
        const projects = `${personId}/sets/projects`;
        for (const project of await folders(projects)) {
          const sets = `${projects}/${project}/building-model/sets`;
          for (const folder of await folders(sets)) {
            for (const records of ["prints", "issues"]) {
              for (const { name, key } of valueOrThrow(await listFolder(store, `${sets}/${folder}/${records}`)).objects) {
                if (!name.endsWith(".json")) continue;
                const relative = `projects/${project}/building-model/sets/${folder}/${records}/${name}`;
                found += 1;
                try {
                  // Read whole, as before: an issue summary grows with the sheets it lists, with no set bound.
                  const bytes = valueOrThrow(await store.getBytes(key));
                  if (bytes && (await index(personId, relative, bytes, true)) === "saved") saved += 1;
                } catch (err) {
                  failed += 1;
                  console.error("[mutinybim-web] a stored set couldn't be listed; the next start tries again", { personId, record: relative, err });
                }
              }
            }
          }
        }
      }
      if (failed === 0 && (top.folders.length > 0 || top.objects.length > 0)) {
        valueOrThrow(await store.put(BACKFILL_MARKER, new TextEncoder().encode(`${new Date().toISOString()}\n`)));
      }
      return { found, saved, failed };
    },

    async open(file) {
      const stored = await store.get(file.storage_key);
      // A key this store can't hold names nothing stored here.
      return !stored.ok && stored.error._tag === "InvalidObjectKey" ? ok(null) : stored;
    },

    async describe(files) {
      const details = new Map<string, ModelFileDetail>();
      /** A record's contents when it is the one naming this file's PDF. */
      const recordAt = async (key: string, pdfFile: string): Promise<ModelFileDetail | null> => {
        const bytes = storedOrNull(await store.getBytes(key));
        if (!bytes) return null;
        const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
        return isRecord(parsed) && parsed.pdfFile === pdfFile ? detailOf(parsed) : null;
      };
      await Promise.all(files.map(async (file) => {
        try {
          const stored = STORED_SET.exec(file.storage_key);
          if (!stored?.[1] || !stored[2] || !file.storage_key.endsWith(".pdf")) return;
          const base = `${stored[1]}/sets/${stored[2]}`;
          const pdfFile = file.storage_key.slice(`${stored[1]}/sets/`.length);
          let detail: ModelFileDetail | null = null;
          if (file.kind === "printed_set") {
            detail = await recordAt(`${file.storage_key.slice(0, -".pdf".length)}.json`, pdfFile);
          } else if (file.kind === "issued_set" && stored[3]) {
            // The summary is under the model's own sets folder, or a branch's.
            for (const folder of await folders(`${base}/sets`)) {
              if (modelOfFolder(folder) !== file.model_id) continue;
              detail = await recordAt(`${base}/sets/${folder}/issues/${stored[3]}.json`, pdfFile);
              if (detail) break;
            }
          }
          if (detail) details.set(file.id, detail);
        } catch (err) {
          console.warn("[mutinybim-web] a stored set's record couldn't be read; it is listed without its sheets", { file: file.id, err });
        }
      }));
      return details;
    },

    async removeStored(modelId, files) {
      const scopeDirectory = copyExportDirectory(modelId);
      const doomed = new Set<string>(scopeDirectory ? [scopeDirectory] : []);
      const bases = new Set<string>();
      for (const file of files) {
        const exp = STORED_EXPORT.exec(file.storage_key);
        if (exp?.[1] && exp[2]) {
          doomed.add(`${exp[1]}/exports/${exp[2]}`);
          continue;
        }
        const stored = STORED_SET.exec(file.storage_key);
        if (!stored?.[1] || !stored[2]) continue;
        bases.add(`${stored[1]}/sets/${stored[2]}`);
        if (stored[3]) doomed.add(`${stored[1]}/sets/${stored[2]}/issues/${stored[3]}`);
      }
      try {
        // The model's own sets folders (Main's, and one per branch), with its print records and issue summaries.
        for (const base of bases) {
          for (const folder of await folders(`${base}/sets`)) {
            if (modelOfFolder(folder) === modelId) doomed.add(`${base}/sets/${folder}`);
          }
        }
        for (const folder of doomed) {
          if (isObjectKey(folder)) valueOrThrow(await store.deletePrefix(folder));
        }
      } catch (err) {
        console.error("[mutinybim-web] a deleted model's stored files couldn't all be removed", { modelId, err });
      }
    },
  };
}
