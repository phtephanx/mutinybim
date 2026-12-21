// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { valueOrThrow } from "@permitzip/bim-object-store/result";
import type { BucketSettings } from "./config";
import type { WebRest } from "./db-supabase";
import { openWith, sealWith, type LinkKeys } from "./linked-hosts";
import { openBucket } from "./s3-object-store";

const region = z.string().regex(/^[a-z]{2}(-[a-z]+){1,3}-[1-9]$/);
const input = z.object({
  bucket: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
  accessKeyId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  secretAccessKey: z.string().regex(/^[!-~]{8,512}$/),
  provider: z.enum(["aws", "r2", "supabase"]),
  region: z.string().optional(),
  account: z.string().optional(),
});

// The only user-controlled parts of a DNS name are single validated labels.
// Never fetch user URLs or follow redirects with credentials.
export function personalSettings(value: unknown): BucketSettings {
  const data = input.parse(value);
  const { bucket, accessKeyId, secretAccessKey, provider } = data;
  const location = provider === "r2" ? "auto" : region.parse(data.region);
  const hostname = provider === "r2"
    ? z.string().regex(/^[0-9a-f]{32}$/).parse(data.account) + ".r2.cloudflarestorage.com"
    : provider === "supabase"
      ? z.string().regex(/^[a-z]{20}$/).parse(data.account) + ".storage.supabase.co/storage/v1/s3"
      : "s3." + location + ".amazonaws.com";
  return { bucket, accessKeyId, secretAccessKey, endpoint: new URL("https://" + hostname),
    region: location, pathStyle: provider !== "aws", downloads: "stream" };
}

const record = z.object({ id: z.uuid(), label: z.string(), sealed: z.string(), user_id: z.string() });
export type PersonalBuckets = ReturnType<typeof personalBuckets>;
export function personalBuckets(db: WebRest, keys: LinkKeys) {
  return {
    async rotate() {
      if (!keys.previous) return;
      const stale = await db.selectRows("user_storage_buckets", {
        sealed: "like.lk1." + keys.previous.id + ".*", limit: "100",
      });
      for (const item of record.array().parse(stale)) {
        const opened = openWith(keys, item.sealed);
        if (opened?.stale) await db.request("/rest/v1/user_storage_buckets?id=eq." + item.id,
          { method: "PATCH", body: { sealed: sealWith(keys, opened.plain) } });
      }
    },
    async active(user: string) {
      const item = await db.selectOne("user_storage_buckets", { user_id: "eq." + user, active: "is.true", select: "id,label" });
      return item ? record.pick({ id: true, label: true }).parse(item) : null;
    },
    async store(id: string) {
      const item = record.parse(await db.selectOne("user_storage_buckets", { id: "eq." + z.uuid().parse(id) }));
      const opened = openWith(keys, item.sealed);
      if (!opened) throw new Error("Bucket unavailable.");
      const binding = z.object({ id: z.literal(id), user: z.literal(item.user_id), config: input }).parse(JSON.parse(opened.plain));
      if (opened.stale) await db.request("/rest/v1/user_storage_buckets?id=eq." + id,
        { method: "PATCH", body: { sealed: sealWith(keys, opened.plain) } });
      return valueOrThrow(await openBucket(personalSettings(binding.config), "uploads", false));
    },
    async configure(user: string, form: URLSearchParams) {
      const action = z.enum(["test", "save", "disconnect"]).parse(form.get("action"));
      if (action === "disconnect") {
        await db.rpc("web_select_bucket", { p_user: user, p_id: null, p_label: null, p_sealed: null });
        return action;
      }
      const config = input.parse(Object.fromEntries(form));
      valueOrThrow(await openBucket(personalSettings(config), "uploads", "personal"));
      if (action === "save") {
        const id = randomUUID();
        await db.rpc("web_select_bucket", { p_user: user, p_id: id, p_label: config.bucket,
          p_sealed: sealWith(keys, JSON.stringify({ id, user, config })) });
      }
      return action;
    },
  };
}
