// SPDX-License-Identifier: Apache-2.0
/**
 * Where a host keeps stored files: printed and issued sets, exports, kept
 * pictures, underlays. One small interface, so the same code runs on a disk
 * folder (`./disk`), in memory (`./memory`, for tests), or on a bucket (an
 * adapter a host supplies). Live models are not stored here: they are
 * rewritten on every change and belong to the model store or the model server.
 *
 * Every operation parses its key (`./object-key`), so a key can never reach
 * outside its store, and returns its known failures as values
 * (`./errors`); a store rejects only for a defect. A folder is a key prefix:
 * `list("a/b")` names what is directly under `a/b/`, one page at a time in
 * key order, as a bucket lists; `listFolder` (`./list-folder`) reads every page.
 *
 * A store keeps bytes, not digests. A bucket's ETag is not a content digest;
 * callers compute and record their own (`<alg>:<hex>`, docs/CRYPTOGRAPHY.md).
 */
import type { ObjectStoreError, ObjectTooLarge } from "./errors";
import type { Result } from "./result";

/** What a store says about one stored object. */
export interface ObjectInfo {
  /** The object's key in the store that answered. */
  readonly key: string;
  /** Its length in bytes. */
  readonly sizeBytes: number;
  /** When the bytes were last written (ISO 8601). For write-once objects, when they were stored. */
  readonly modifiedAt: string;
  /** The content type the object was stored with, where the backend keeps one (a disk store doesn't). */
  readonly contentType?: string;
}

/** One object in a folder listing. */
export interface ListedObject extends ObjectInfo {
  /** The last segment of the key. */
  readonly name: string;
}

/** What is directly under one folder. */
export interface ObjectListing {
  /** Objects directly under the folder, in key order. */
  readonly objects: readonly ListedObject[];
  /** Folder names directly under the folder, in key order. */
  readonly folders: readonly string[];
}

/** One page of a folder listing. */
export interface ObjectPage extends ObjectListing {
  /** Where the next page starts; absent on the last page. */
  readonly nextCursor?: string;
}

/** Which page of a folder listing to read. */
export interface ListOptions {
  /** The most objects and folders, together, on one page (default and maximum 1000). */
  readonly limit?: number;
  /** The `nextCursor` of the page before; absent for the first page. */
  readonly cursor?: string;
}

/** How much of an object to read whole. */
export interface GetBytesOptions {
  /** Refuse an object larger than this many bytes: before reading it when its size says so, and while reading it if it grew. */
  readonly maxBytes?: number;
}

/** Bytes to store: whole, or as a stream. */
export type ObjectBody = Uint8Array | ReadableStream<Uint8Array>;

/** How to store an object. */
export interface PutOptions {
  /** Sent with the object where the backend keeps it (a bucket); a disk store ignores it. */
  readonly contentType?: string;
  /** Write once: when the key is already stored, leave it and report `existed`. */
  readonly ifAbsent?: boolean;
}

/**
 * What a signed read link says to the browser. A store that signs links must
 * serve the download as an attachment (`Content-Disposition: attachment`,
 * with the name reduced to safe characters), never inline, so a stored file
 * can't run as a page on the bucket's address.
 */
export interface SignReadUrlOptions {
  /** How long the link works, in seconds (1 to 604800). */
  readonly expiresInSeconds: number;
  /** The file name the browser saves the download as. */
  readonly downloadName?: string;
  /** The content type the download is served with. */
  readonly contentType?: string;
}

/** A stored object's bytes as a stream, with what the store says about it. */
export interface StoredObject {
  /** What the store says about the object. */
  readonly info: ObjectInfo;
  /** Its bytes. Cancel the stream when they won't be read. */
  readonly body: ReadableStream<Uint8Array>;
}

/** Inclusive byte offsets, against a known immutable representation. */
export interface ObjectRange {
  readonly start: number;
  readonly end: number;
  readonly total: number;
}

/** Send exactly sizeBytes with the returned headers. The link cannot replace an existing object. */
export interface SignedPut {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** Where a host keeps stored files. */
export interface ObjectStore {
  /** Store bytes under `key`. With `ifAbsent`, an existing object is kept and `existed` is true. A failed write leaves `key` as it was. */
  put(key: string, body: ObjectBody, options?: PutOptions): Promise<Result<{ readonly existed: boolean }, ObjectStoreError>>;
  /** What is stored under `key`; null when nothing is. */
  head(key: string): Promise<Result<ObjectInfo | null, ObjectStoreError>>;
  /** The stored bytes as a stream; null when nothing is stored under `key`. */
  get(key: string): Promise<Result<StoredObject | null, ObjectStoreError>>;
  /** A partial stream with info.sizeBytes equal to the length of the returned slice. */
  getRange?(key: string, range: ObjectRange): Promise<Result<StoredObject | null, ObjectStoreError>>;
  /** A create-only direct upload for a host-chosen key. Verify the object before publishing. */
  signPutUrl?(key: string, sizeBytes: number, expiresInSeconds: number): Promise<Result<SignedPut, ObjectStoreError>>;
  /** The stored bytes, read whole (records and other small files); null when nothing is stored under `key`. */
  getBytes(key: string, options?: GetBytesOptions): Promise<Result<Uint8Array | null, ObjectStoreError | ObjectTooLarge>>;
  /** One page of what is directly under a folder (`""` is the store's top), in key order. A folder that isn't there lists empty. */
  list(folder: string, options?: ListOptions): Promise<Result<ObjectPage, ObjectStoreError>>;
  /** Remove one object. Removing a key that isn't stored is not an error. */
  delete(key: string): Promise<Result<void, ObjectStoreError>>;
  /** Remove everything under a folder, however many pages it holds (never the store's top). Removing a folder that isn't there is not an error. */
  deletePrefix(folder: string): Promise<Result<void, ObjectStoreError>>;
  /**
   * A short-lived link that reads `key` straight from the backend, for a host
   * to redirect to after its own access check. Only backends that can sign
   * links have it; never a public or long-lived URL.
   */
  signReadUrl?(key: string, options: SignReadUrlOptions): Promise<Result<string, ObjectStoreError>>;
}
