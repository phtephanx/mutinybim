// SPDX-License-Identifier: Apache-2.0
import { InvalidObjectKey, ObjectStoreUnavailable, ObjectTooLarge, type ObjectStoreError } from "./errors";
import { parseObjectKey, type ObjectKey } from "./object-key";
import type { ObjectInfo, ObjectRange, ObjectStore, SignReadUrlOptions } from "./object-store";
import { err, ok, type Result } from "./result";
import { discard } from "./streams";

/** The same failure, told with the caller's own key. */
function rekeyed(error: ObjectStoreError, key: string): ObjectStoreError;
function rekeyed(error: ObjectStoreError | ObjectTooLarge, key: string): ObjectStoreError | ObjectTooLarge;
function rekeyed(error: ObjectStoreError | ObjectTooLarge, key: string): ObjectStoreError | ObjectTooLarge {
  switch (error._tag) {
    case "InvalidObjectKey":
      return new InvalidObjectKey(key, error.reason);
    case "ObjectStoreUnavailable":
      return new ObjectStoreUnavailable(error.operation, key, error.backend, error.detail, error.cause);
    case "ObjectTooLarge":
      return new ObjectTooLarge(key, error.sizeBytes, error.maxBytes);
  }
}

/**
 * The part of `store` under `folder`, as a store of its own: its keys are
 * relative to the folder, and none can reach outside it. Failures name the
 * caller's key, not the whole store's. The folder's name counts towards a
 * key's length limit.
 *
 * @param store - The whole store.
 * @param folder - The folder the view is rooted at.
 * @returns The view.
 */
export function scopedObjectStore(store: ObjectStore, folder: ObjectKey): ObjectStore {
  const prefix = `${folder}/`;
  const outer = <T extends ObjectInfo>(info: T): T => ({ ...info, key: info.key.slice(prefix.length) });
  const signPut = store.signPutUrl?.bind(store);
  const range = store.getRange?.bind(store);
  const sign = store.signReadUrl?.bind(store);

  /** The whole store's key for a caller's key, or why the caller's key can't be one. */
  function inner(rawKey: string): Result<ObjectKey, InvalidObjectKey> {
    const key = parseObjectKey(rawKey);
    if (!key.ok) return key;
    const joined = parseObjectKey(`${prefix}${key.value}`);
    return joined.ok ? joined : err(new InvalidObjectKey(rawKey, `inside "${folder}" ${joined.error.reason}`));
  }
  const forCaller = <T>(result: Result<T, ObjectStoreError>, rawKey: string): Result<T, ObjectStoreError> => (result.ok ? result : err(rekeyed(result.error, rawKey)));

  return {
    async put(rawKey, body, options) {
      const key = inner(rawKey);
      if (key.ok) return forCaller(await store.put(key.value, body, options), rawKey);
      await discard(body);
      return key;
    },
    async head(rawKey) {
      const key = inner(rawKey);
      if (!key.ok) return key;
      const info = forCaller(await store.head(key.value), rawKey);
      return info.ok && info.value ? ok(outer(info.value)) : info;
    },
    async get(rawKey) {
      const key = inner(rawKey);
      if (!key.ok) return key;
      const got = forCaller(await store.get(key.value), rawKey);
      return got.ok && got.value ? ok({ info: outer(got.value.info), body: got.value.body }) : got;
    },
    async getBytes(rawKey, options) {
      const key = inner(rawKey);
      if (!key.ok) return key;
      const read = await store.getBytes(key.value, options);
      return read.ok ? read : err(rekeyed(read.error, rawKey));
    },
    async list(sub, options) {
      let folderKey: string = folder;
      if (sub !== "") {
        const key = inner(sub);
        if (!key.ok) return key;
        folderKey = key.value;
      }
      const listed = forCaller(await store.list(folderKey, options), sub);
      return listed.ok ? ok({ ...listed.value, objects: listed.value.objects.map(outer) }) : listed;
    },
    async delete(rawKey) {
      const key = inner(rawKey);
      return key.ok ? forCaller(await store.delete(key.value), rawKey) : key;
    },
    async deletePrefix(sub) {
      const key = inner(sub);
      return key.ok ? forCaller(await store.deletePrefix(key.value), sub) : key;
    },
    ...(range && {
      async getRange(rawKey: string, slice: ObjectRange) {
        const key = inner(rawKey);
        if (!key.ok) return key;
        const got = forCaller(await range(key.value, slice), rawKey);
        return got.ok && got.value ? ok({ info: outer(got.value.info), body: got.value.body }) : got;
      },
    }),
    ...(signPut && {
      async signPutUrl(rawKey: string, sizeBytes: number, seconds: number) {
        const key = inner(rawKey);
        return key.ok ? forCaller(await signPut(key.value, sizeBytes, seconds), rawKey) : key;
      },
    }),
    ...(sign
      ? {
          async signReadUrl(rawKey: string, options: SignReadUrlOptions) {
            const key = inner(rawKey);
            return key.ok ? forCaller(await sign(key.value, options), rawKey) : key;
          },
        }
      : {}),
  };
}
