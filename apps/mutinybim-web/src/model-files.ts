import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/**
 * The files a model has stored (#30): one row per printed or issued set, so
 * the model's Files page can list them for everyone the model is shared with,
 * whoever's assistant made them. The bytes stay on disk under the data folder
 * (model-file-store.ts); a row says which model a file belongs to, who made
 * it and where its bytes are. Rows go with their model when it is deleted.
 */
export const SQLITE_MODEL_FILES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS model_files (
    id TEXT PRIMARY KEY,
    model_id TEXT NOT NULL REFERENCES models(id) ON DELETE CASCADE,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (length(kind) > 0),
    name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    sha256 TEXT NOT NULL,
    revision INTEGER,
    created_at TEXT NOT NULL,
    storage_key TEXT NOT NULL UNIQUE
  );
  CREATE INDEX IF NOT EXISTS model_files_model ON model_files(model_id, created_at);
`;

/** The kinds written today. The column is an open string, so later kinds (single sheets and views) need no schema change. */
export type ModelFileKind = "printed_set" | "issued_set" | "export_3d" | "export_ifc" | "export_render" | "export_pdf";

export function modelExportKind(target: string): ModelFileKind {
  // A script's presentation renders (rendering.renderStill / renderFlythrough): a PNG still or a ZIP of PNG frames.
  if (target === "still" || target === "flythrough") return "export_render";
  if (target === "pdf") return "export_pdf";
  return target === "ifc" || target.endsWith(".ifc") ? "export_ifc" : "export_3d";
}

/** Storage groups several formats under export_3d. Only GLB and IFC accept a model token; renders, like printed sets, open in the signed-in browser. */
export function isBearerExport(kind: string, contentType: string): boolean {
  return (kind === "export_3d" && contentType === "model/gltf-binary") ||
    (kind === "export_ifc" && (contentType === "application/x-step" || contentType === "model/ifc"));
}

export interface ModelFile {
  readonly id: string;
  readonly model_id: string;
  /** Null once the account that made the file is gone. */
  readonly created_by: string | null;
  readonly created_by_name: string | null;
  readonly kind: string;
  readonly name: string;
  readonly content_type: string;
  readonly size_bytes: number;
  readonly sha256: string;
  /** The model revision the file was drawn from. */
  readonly revision: number | null;
  readonly created_at: string;
  /** Where the bytes are, relative to the file store's folder. Pages never show it. */
  readonly storage_key: string;
}

export interface NewModelFile {
  readonly modelId: string;
  readonly createdBy: string | null;
  readonly kind: ModelFileKind;
  readonly name: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly revision: number | null;
  readonly createdAt: string;
  readonly storageKey: string;
}

/** "exists": this file was recorded before (a retry, or a second backfill). "no_model": its model is gone. */
export type RecordedFile = "saved" | "exists" | "no_model";

export interface ModelFiles {
  /** Saves a file's row once. Its id comes from where its bytes are, so recording it again changes nothing. */
  record(file: NewModelFile): Promise<RecordedFile>;
  /** A model's files, newest first. */
  of(modelId: string): Promise<readonly ModelFile[]>;
  byId(id: string): Promise<ModelFile | null>;
}

/** A file's id, fixed by where its bytes are: a download link can be given before the row is saved. */
export function modelFileId(storageKey: string): string {
  return `f-${createHash("sha256").update(storageKey).digest("hex").slice(0, 32)}`;
}

export const MODEL_FILE_ID = /^f-[0-9a-f]{32}$/;

function text(r: Record<string, unknown>, key: string): string {
  const v = r[key];
  if (typeof v !== "string") throw new Error(`Invalid model file field ${key}`);
  return v;
}

function whole(r: Record<string, unknown>, key: string): number {
  const v = typeof r[key] === "bigint" || typeof r[key] === "string" ? Number(r[key]) : r[key];
  if (typeof v !== "number" || !Number.isSafeInteger(v)) throw new Error(`Invalid model file field ${key}`);
  return v;
}

export function modelFileRow(value: unknown): ModelFile {
  if (!value || typeof value !== "object") throw new Error("Missing model file");
  const r = value as Record<string, unknown>;
  return {
    id: text(r, "id"),
    model_id: text(r, "model_id"),
    created_by: typeof r.created_by === "string" ? r.created_by : null,
    created_by_name: typeof r.created_by_name === "string" ? r.created_by_name : null,
    kind: text(r, "kind"),
    name: text(r, "name"),
    content_type: text(r, "content_type"),
    size_bytes: whole(r, "size_bytes"),
    sha256: text(r, "sha256"),
    revision: r.revision === null || r.revision === undefined ? null : whole(r, "revision"),
    created_at: text(r, "created_at"),
    storage_key: text(r, "storage_key"),
  };
}

export function recordedFile(value: unknown): RecordedFile {
  if (value === "saved" || value === "exists" || value === "no_model") return value;
  throw new Error("Invalid answer to recording a model file");
}

const LISTED = `SELECT f.*, u.display_name AS created_by_name FROM model_files f LEFT JOIN users u ON u.id = f.created_by`;

export function sqliteModelFiles(db: DatabaseSync, write: <T>(f: () => T) => T): ModelFiles {
  return {
    async record(file) {
      return write(() => {
        if (!db.prepare("SELECT 1 FROM models WHERE id = ?").get(file.modelId)) return "no_model";
        // An account that no longer exists leaves the file without a maker instead of refusing it.
        const saved = db.prepare(`INSERT INTO model_files (id, model_id, created_by, kind, name, content_type, size_bytes, sha256, revision, created_at, storage_key)
          VALUES (?, ?, (SELECT id FROM users WHERE id = ?), ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
          .run(modelFileId(file.storageKey), file.modelId, file.createdBy, file.kind, file.name, file.contentType, file.sizeBytes, file.sha256, file.revision, file.createdAt, file.storageKey);
        return saved.changes ? "saved" : "exists";
      });
    },
    async of(modelId) {
      return db.prepare(`${LISTED} WHERE f.model_id = ? ORDER BY f.created_at DESC, f.id`).all(modelId).map(modelFileRow);
    },
    async byId(id) {
      const row = db.prepare(`${LISTED} WHERE f.id = ?`).get(id);
      return row ? modelFileRow(row) : null;
    },
  };
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  printed_set: "Printed set",
  issued_set: "Issued set",
  export_3d: "3D export",
  export_ifc: "IFC export",
  export_render: "Render",
  export_pdf: "Sheet PDF",
};

/** A kind in words. A kind this release doesn't know is shown as it is stored. */
export function fileKindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind.replace(/_/g, " ");
}

/** What a kind means for the person reading the list, shown when they point at its label. */
export function fileKindHint(file: Pick<ModelFile, "kind" | "revision">): string {
  const at = file.revision === null ? "" : ` at Rev ${file.revision}`;
  if (file.kind === "issued_set") return `Issued set: drawn from a capture of the model${at} and kept as issued. Later edits never change it.`;
  if (file.kind === "printed_set") return `Printed set: a check print of the saved model${at}, for review. It has not been issued.`;
  if (file.kind === "export_3d") return `3D export: GLB, OBJ, or STL mesh exported from the model${at} for SketchUp, Blender, Rhino, or CAD.`;
  if (file.kind === "export_pdf") return `Review print of a single sheet${at}. It has not been issued.`;
  if (file.kind === "export_ifc") return `IFC export: IFC 4.3 coordination file exported from the model${at}.`;
  if (file.kind === "export_render") return `Render: a path-traced still (PNG) or flythrough frames (ZIP of PNG) made from the saved model${at}.`;
  return fileKindLabel(file.kind);
}

/** One sheet of a stored set, as its record names it. */
export interface ModelFileSheet {
  readonly number: string;
  /** Issued sets record each sheet's title; printed sets record the number only. */
  readonly title: string | null;
  /** The sheet's revision when it was issued; null when it had none or the record doesn't say. */
  readonly revision: string | null;
}

/** What a stored set's own record says beyond its row: its sheets, and the assistant that made it. */
export interface ModelFileDetail {
  readonly sheets: readonly ModelFileSheet[];
  readonly madeWith: string | null;
}

export interface ModelFileGroup {
  readonly kind: string;
  readonly title: string;
  readonly about: string;
  readonly files: readonly ModelFile[];
}

const GROUPS: readonly { readonly kind: string; readonly title: string; readonly about: string }[] = [
  { kind: "issued_set", title: "Issued sets", about: "The record of what went out. Each is drawn from a capture of the model and never changes." },
  { kind: "printed_set", title: "Printed sets", about: "Check prints of the saved model, for review. They are not issued." },
  { kind: "export_3d", title: "3D exports", about: "High-detail GLB, OBJ, and STL exports ready for SketchUp, Blender, Rhino, and CAD." },
  { kind: "export_pdf", title: "Sheet PDFs", about: "Single sheets printed for review." },
  { kind: "export_ifc", title: "IFC exports", about: "IFC 4.3 coordination exports for BIM software." },
  { kind: "export_render", title: "Renders", about: "Path-traced stills and flythrough frames a script made from the saved model." },
];

/** A model's files by kind, issued sets first, each group in the order given (newest first). Kinds with no file are left out. */
export function fileGroups(files: readonly ModelFile[]): ModelFileGroup[] {
  const known = GROUPS.map((group) => ({ ...group, files: files.filter((f) => f.kind === group.kind) }));
  const others = [...new Set(files.map((f) => f.kind))].filter((kind) => !GROUPS.some((group) => group.kind === kind)).sort();
  const rest = others.map((kind) => {
    const label = fileKindLabel(kind);
    return { kind, title: `${label.charAt(0).toUpperCase()}${label.slice(1)}`, about: "", files: files.filter((f) => f.kind === kind) };
  });
  return [...known, ...rest].filter((group) => group.files.length > 0);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  "application/pdf": "pdf",
  "application/json": "json",
  "image/png": "png",
  "model/gltf-binary": "glb",
  "model/obj": "obj",
  "model/stl": "stl",
  "application/x-step": "ifc",
  "model/ifc": "ifc",
  "application/zip": "zip",
};

/** The name a download is saved under: the model, the file and its revision, in characters every file system takes. */
export function downloadName(modelName: string, file: Pick<ModelFile, "name" | "revision" | "content_type">): string {
  // No leading dot or dash: the saved file is never hidden and never reads as a command's option.
  const extension = EXTENSIONS[file.content_type];
  const rawName = extension && file.name.toLowerCase().endsWith(`.${extension}`) ? file.name.slice(0, -(extension.length + 1)) : file.name;
  const part = (value: string) => value.normalize("NFKD").replace(/[^A-Za-z0-9._ -]/g, "").trim().replace(/\s+/g, "-").replace(/^[.-]+/, "").slice(0, 60);
  const stem = [part(modelName), part(rawName), file.revision === null ? "" : `rev${file.revision}`].filter(Boolean).join("-") || "file";
  return extension ? `${stem}.${extension}` : stem;
}
