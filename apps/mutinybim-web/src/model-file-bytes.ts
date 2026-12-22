// SPDX-License-Identifier: Apache-2.0
import type { FileHandle } from "node:fs/promises";
import type { Changeset, ModelState } from "@permitzip/bim-kernel";
import type { InMemoryHostSnapshot } from "@permitzip/bim-sync";

const COMMA = Buffer.from(",");
/** Encoding lets other work in after this long. */
const PAUSE_AFTER_MS = 12;
/**
 * Most that all models of a process keep together. These bytes are outside the
 * JavaScript heap, so its limit does not count them, and the hosted machine
 * also has to hold a script and a picture being made.
 */
export const BYTES_KEPT = 256 * 1024 * 1024;

/** One limit for every model: the one saved longest ago gives up its bytes first, and encodes everything on its next save. */
export class KeptBytes {
  /** The model saved longest ago first. */
  private readonly models = new Map<ModelFileBytes, number>();
  private retained = 0;

  constructor(readonly limit = BYTES_KEPT) {}

  get total(): number { return this.retained; }

  /** Charge the new snapshot once. A model that kept nothing needs no slot. */
  saved(model: ModelFileBytes): void {
    this.forget(model);
    if (model.keptBytes === 0) return;
    this.models.set(model, model.keptBytes);
    this.retained += model.keptBytes;
    for (const oldest of this.models.keys()) {
      if (this.retained <= this.limit) break;
      oldest.release();
    }
  }

  forget(model: ModelFileBytes): void {
    this.retained -= this.models.get(model) ?? 0;
    this.models.delete(model);
  }
}

const allModels = new KeptBytes();

/**
 * The bytes of a saved model file, exactly as `JSON.stringify` writes it.
 *
 * Every save writes Main, its history and the history of every branch, and
 * almost all of that is what the last save wrote: a changeset never changes
 * once it is made, and a head is replaced, not edited. So the bytes the last
 * save wrote are kept, and a save encodes the new changeset, the head if it
 * moved, and the small records. What is not kept is encoded again: losing any
 * of these bytes costs time, never data.
 *
 * A save writes the bytes from where they are instead of joining them first.
 */
export class ModelFileBytes {
  /** What the last save wrote, by the record it is of. */
  private kept: ReadonlyMap<Changeset | ModelState, Buffer> = new Map();
  /** Bytes kept, never more than the limit all models share. */
  keptBytes = 0;
  /** Changesets and heads encoded so far, for tests and measurements. */
  encodedCount = 0;

  constructor(private readonly shared = allModels) {}

  private bytesOf(record: Changeset | ModelState): Buffer {
    const kept = this.kept.get(record);
    if (kept) return kept;
    this.encodedCount += 1;
    // A short Buffer.from(string) can pin a whole slab for one small edit.
    // Keep exactly the bytes charged to the shared limit, including UTF-8.
    const text = JSON.stringify(record);
    const bytes = Buffer.alloc(Buffer.byteLength(text));
    bytes.write(text);
    return bytes;
  }

  private keep(written: ReadonlyMap<Changeset | ModelState, Buffer>): void {
    const kept = new Map<Changeset | ModelState, Buffer>();
    let size = 0;
    for (const [record, bytes] of written) {
      if (size + bytes.length > this.shared.limit) continue;
      kept.set(record, bytes);
      size += bytes.length;
    }
    this.kept = kept;
    this.keptBytes = size;
    this.shared.saved(this);
  }

  /** Lets go of everything kept: the model is no longer served, or others need the room. */
  release(): void {
    this.kept = new Map();
    this.keptBytes = 0;
    this.shared.forget(this);
  }

  /**
   * `format`, then the host's snapshot, then `rest` in its own order. The first save after a model opens encodes all of
   * its history: this pauses for other work as it goes, and reads only what `host` and `rest` held when it was called.
   */
  async encode(format: string, host: InMemoryHostSnapshot, rest: Readonly<Record<string, unknown>>): Promise<readonly Buffer[]> {
    const parts: Buffer[] = [];
    const written = new Map<Changeset | ModelState, Buffer>();
    const add = (record: Changeset | ModelState) => {
      const bytes = this.bytesOf(record);
      written.set(record, bytes);
      parts.push(bytes);
    };
    const text = (words: string) => parts.push(Buffer.from(words));
    const registry = JSON.stringify(host.registry);
    const after = Object.entries(rest).flatMap(([name, value]) => value === undefined ? [] : [`,${JSON.stringify(name)}:${JSON.stringify(value)}`]);
    let since = performance.now();
    const list = async (history: readonly Changeset[]) => {
      text("[");
      for (const [i, changeset] of history.entries()) {
        if (i > 0) parts.push(COMMA);
        add(changeset);
        if (performance.now() - since < PAUSE_AFTER_MS) continue;
        await new Promise<void>(resume => setImmediate(resume));
        since = performance.now();
      }
      text("]");
    };
    text(`{"format":${JSON.stringify(format)},"host":{"main":{"head":`);
    add(host.main.head);
    text(`,"history":`);
    await list(host.main.history);
    text(`},"registry":${registry},"copies":{`);
    for (const [i, [modelId, own]] of Object.entries(host.copies).entries()) {
      text(`${i > 0 ? "," : ""}${JSON.stringify(modelId)}:`);
      await list(own);
    }
    text(`}}${after.join("")}}`);
    this.keep(written);
    return parts;
  }
}

/** Buffers given to the system in one call. */
const PARTS_PER_WRITE = 1024;

/** Writes every byte of `parts`, in order, at the handle's position. */
export async function writeParts(handle: Pick<FileHandle, "write" | "writev">, parts: readonly Buffer[]): Promise<void> {
  for (let start = 0; start < parts.length; start += PARTS_PER_WRITE) {
    const group = parts.slice(start, start + PARTS_PER_WRITE);
    const size = group.reduce((sum, part) => sum + part.length, 0);
    const { bytesWritten } = await handle.writev(group);
    if (bytesWritten === size) continue;
    // The system may take only part of a write.
    // Continue in the original buffers. Concatenating the group could double
    // the memory needed for a large model just when the filesystem is full.
    let skip = bytesWritten;
    for (const part of group) {
      if (skip >= part.length) {
        skip -= part.length;
        continue;
      }
      for (let at = skip; at < part.length;) {
        const more = await handle.write(part, at, part.length - at);
        if (more.bytesWritten === 0) throw new Error("[mutinybim-web] the model file could not be written in full");
        at += more.bytesWritten;
      }
      skip = 0;
    }
  }
}
