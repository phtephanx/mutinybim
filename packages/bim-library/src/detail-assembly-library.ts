import { detailAssemblyDefProblems, isDetailAssemblyDef, type DetailAssemblyDef } from "@permitzip/bim-kernel";
import type { DetailAssemblyItem } from "./items/sheet-items";
import type { LibraryFileSystem } from "./file-provider";
import type { LibraryScope } from "./provider";

/**
 * Reusable typical details as library content, with no second registry: a
 * `detail_assembly` library item either names a pack's registered assembly
 * (`assemblyId`) or carries the drawing itself (`definition`). These helpers
 * are the one place that builds, reads and merges those items, so the editor,
 * the script kit and any later agent make and read details the same way.
 */

/** Where an entry comes from, as a person sees it. */
export type DetailSourceKind = "project" | "firm" | "file" | "builtin" | "pack";

export interface DetailLibraryEntry {
  /** The library item id (`assembly:<id>` for a pack's registered assembly with no item). */
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly category: string;
  readonly description?: string;
  readonly assembly: DetailAssemblyDef;
  readonly source: { readonly kind: DetailSourceKind; readonly scope: string; readonly scopeName: string };
  /** Absent for a pack's registered assembly that no library item wraps. */
  readonly item?: DetailAssemblyItem;
  readonly revision?: number;
  readonly contentHash?: string;
}

export interface DetailLibraryLayer {
  readonly scope: LibraryScope;
  readonly items: readonly DetailAssemblyItem[];
}

const KIND_ORDER: Readonly<Record<LibraryScope["kind"], number>> = { project: 0, firm: 1, file: 2, builtin: 3 };

/** `Grade beam step (typ.)` → `grade-beam-step-typ`. */
export function detailSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return slug || "detail";
}

/** A library item id for a new detail in a scope, never one already taken. */
export function newDetailItemId(scope: Pick<LibraryScope, "kind">, name: string, taken: ReadonlySet<string>): string {
  const base = `${scope.kind}:detail_assembly:${detailSlug(name)}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const id = `${base}-${n}`;
    if (!taken.has(id)) return id;
  }
}

export interface NewDetailItemInput {
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly category: string;
  readonly description?: string;
  readonly defaultScale?: number;
  /** The drawing; its own id and name are set to the item's. */
  readonly definition: DetailAssemblyDef;
}

/** A new library item (revision 1) carrying an inline drawing. Throws in words when the drawing is not valid. */
export function buildDetailAssemblyItem(input: NewDetailItemInput): DetailAssemblyItem {
  const definition: DetailAssemblyDef = { ...input.definition, id: input.id, name: input.name.trim(), discipline: input.discipline, category: input.category, ...(input.defaultScale !== undefined ? { defaultScale: input.defaultScale } : {}), ...(input.description ? { description: input.description } : {}) };
  const problems = detailAssemblyDefProblems(definition);
  if (problems.length > 0) throw new Error(`The detail drawing is not valid: ${problems[0]}`);
  return {
    id: input.id,
    revision: 1,
    key: input.id,
    name: input.name.trim(),
    discipline: input.discipline,
    category: input.category,
    ...(input.description ? { description: input.description } : {}),
    ...(input.defaultScale !== undefined ? { defaultScale: input.defaultScale } : {}),
    definition: { ...definition },
  };
}

/** The drawing a library item stands for: its inline one, or the pack's registered assembly it names. */
export function detailAssemblyOf(item: DetailAssemblyItem, registered: (id: string) => DetailAssemblyDef | undefined): DetailAssemblyDef | undefined {
  const base = item.assemblyId !== undefined ? registered(item.assemblyId) : undefined;
  const inline = isDetailAssemblyDef(item.definition) ? item.definition : undefined;
  const assembly = base ?? inline;
  if (!assembly) return undefined;
  return item.defaultScale !== undefined ? { ...assembly, defaultScale: item.defaultScale } : assembly;
}

/**
 * Every detail a person can place, once: library layers in precedence order
 * (project, then firm, then others, then built-in), then registered pack
 * assemblies no item already stands for. A detail visible through two sources
 * shows once, from the higher one. Deprecated items and items whose drawing
 * cannot be read are left out (the second kind are returned as `skipped`).
 */
export function mergeDetailEntries(
  layers: readonly DetailLibraryLayer[],
  packAssemblies: readonly DetailAssemblyDef[],
  registered: (id: string) => DetailAssemblyDef | undefined,
): { readonly entries: readonly DetailLibraryEntry[]; readonly skipped: readonly { readonly id: string; readonly scope: string; readonly reason: string }[] } {
  const entries: DetailLibraryEntry[] = [];
  const skipped: { id: string; scope: string; reason: string }[] = [];
  const seenIds = new Set<string>();
  const seenAssemblies = new Set<string>();
  const ordered = [...layers].sort((a, b) => KIND_ORDER[a.scope.kind] - KIND_ORDER[b.scope.kind]);
  for (const layer of ordered) {
    for (const item of layer.items) {
      if (item.deprecated || seenIds.has(item.id)) continue;
      const assembly = detailAssemblyOf(item, registered);
      if (!assembly) {
        skipped.push({ id: item.id, scope: layer.scope.id, reason: item.assemblyId !== undefined ? `it names "${item.assemblyId}", which no add-on in this project registers` : "its drawing is not valid" });
        continue;
      }
      seenIds.add(item.id);
      const description = item.description ?? assembly.description;
      // An item that only names a pack assembly hides that assembly's own entry; an inline drawing never does.
      if (item.assemblyId !== undefined) seenAssemblies.add(item.assemblyId);
      entries.push({
        id: item.id,
        name: item.name,
        discipline: item.discipline ?? assembly.discipline,
        category: item.category ?? assembly.category,
        ...(description ? { description } : {}),
        assembly,
        source: { kind: layer.scope.kind, scope: layer.scope.id, scopeName: layer.scope.name },
        item,
        revision: item.revision,
        ...(item.contentHash ? { contentHash: item.contentHash } : {}),
      });
    }
  }
  for (const assembly of packAssemblies) {
    if (seenAssemblies.has(assembly.id)) continue;
    seenAssemblies.add(assembly.id);
    entries.push({
      id: `assembly:${assembly.id}`,
      name: assembly.name,
      discipline: assembly.discipline,
      category: assembly.category,
      ...(assembly.description ? { description: assembly.description } : {}),
      assembly,
      source: { kind: "pack", scope: "pack", scopeName: "Add-on" },
    });
  }
  return { entries, skipped };
}

/** The text a search box matches an entry against. */
export function detailEntryHaystack(entry: DetailLibraryEntry): string {
  return `${entry.id} ${entry.name} ${entry.discipline} ${entry.category} ${entry.description ?? ""} ${entry.assembly.standardRef ?? ""} ${entry.source.scopeName}`.toLowerCase();
}

/** The part of `Storage` a library needs; a browser's `localStorage` fits, and so does a plain object in a test. */
export interface LibraryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  key(index: number): string | null;
  readonly length: number;
}

/**
 * A library file system over browser storage, so a firm or project library
 * lives in `.mutinylib.json` files the existing `FileLibraryProvider` already
 * reads, validates and writes (revisions, conflicts, content hashes), and
 * survives closing the tab.
 */
export function storageLibraryFileSystem(storage: LibraryStorage, prefix = "mutinybim.library:"): LibraryFileSystem {
  const snapshots = new Map<string, string>();
  const keyOf = (path: string): string => `${prefix}${path}`;
  const folderOf = (path: string): string => (path.endsWith("/") ? path : `${path}/`);
  return {
    async readText(path) {
      const text = storage.getItem(keyOf(path));
      if (text === null) throw new Error(`${path} is not saved on this computer.`);
      snapshots.set(path, text);
      return text;
    },
    async listDir(path) {
      const start = keyOf(folderOf(path));
      const names: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key?.startsWith(start) && !key.slice(start.length).includes("/")) names.push(key.slice(start.length));
      }
      return names;
    },
    async writeText(path, text) {
      // A folder write replaces the complete file. A stale provider must not
      // erase unrelated details another editor saved after this one loaded.
      if (storage.getItem(keyOf(path)) !== (snapshots.get(path) ?? null)) {
        throw new Error("This library changed. Reopen it before saving your detail.");
      }
      storage.setItem(keyOf(path), text);
      snapshots.set(path, text);
    },
    async canWrite() {
      return true;
    },
  };
}
