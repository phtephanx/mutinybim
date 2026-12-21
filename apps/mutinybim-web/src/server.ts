/**
 * Starts the hosted MutinyBIM web app (see README.md for settings).
 *
 *   node --import tsx apps/mutinybim-web/src/server.ts      # http://127.0.0.1:3100
 */
import { valueOrThrow } from "@permitzip/bim-object-store/result";
import { createLocalWebStorage } from "./web-storage";
import { createApp } from "./app";
import { startWebApp } from "./host-adapter";
import { watchLoopDelay } from "./loop-delay";
import { prepareStarterTemplates } from "./models";
import { configuredReviews } from "./review-provider";
import { parseStorage, readConfig, senderDomain } from "./config";

const config = readConfig();
const settings = valueOrThrow(parseStorage(process.env));
// Disk deployments never load the S3 adapter.
const bucket = settings
  ? valueOrThrow(await import("./s3-object-store").then(({ openBucket }) => openBucket(settings)))
  : undefined;
async function hostedStorage() {
  const id = process.env.MUTINYBIM_WEB_UPLOAD_BACKEND;
  if (!id) return;
  if ((!settings && id !== "managed-v1") || !config.supabase?.secretKey || !/^[a-z0-9-]{1,64}$/.test(id)) {
    throw new Error("Hosted uploads require a stable backend ID, a private bucket and Supabase records.");
  }
  const { webRest } = await import("./db-supabase");
  const { createUploads } = await import("./uploads");
  const { postgresLibrary } = await import("./library-postgres");
  const { openBucket } = await import("./s3-object-store");
  const db = webRest({ url: config.supabase.url, secretKey: config.supabase.secretKey });
  const { readLinkKeys } = await import("./linked-hosts");
  const { personalBuckets } = await import("./personal-buckets");
  const keys = readLinkKeys();
  const personal = keys ? personalBuckets(db, keys) : undefined;
  if (id === "managed-v1") {
    const { managedFiles } = await import("./managed-files");
    const managed = managedFiles({ url: config.supabase.url, secretKey: config.supabase.secretKey });
    // A storage outage must not take the editor or existing issued files offline.
    void managed.ensure().catch(() => console.error("Private uploads unavailable. The next upload will retry."));
    const uploads = createUploads(db, { id, managed }, [], personal);
    const { ifcReferences } = await import("./ifc-references");
    return { uploads, library: { blobs: managed.blobs }, catalog: postgresLibrary(db), ifc: ifcReferences(db, uploads, managed) };
  }
  if (!settings) throw new Error("Missing storage configuration.");
  const store = valueOrThrow(await openBucket(settings, "uploads"));
  const library = valueOrThrow(await openBucket(settings, "library-blobs"));
  const uploads = createUploads(db, { id, store, origin: settings.endpoint.origin }, [], personal);
  await uploads.reap();
  return { uploads, library, catalog: postgresLibrary(db) };
}
const hosted = await hostedStorage();
let cleanup: Promise<void> | undefined;
const timer = hosted && setInterval(() => {
  cleanup ??= hosted.uploads.reap().then(() => hosted.ifc?.reap()).catch(() => console.error("Upload cleanup failed. Will retry."))
    .finally(() => { cleanup = undefined; });
}, 60_000).unref();
const app = await startWebApp(createApp, config, {
  storage: (context) => createLocalWebStorage(context, bucket, hosted),
  reviews: configuredReviews(config.origin),
});

let stopping = false;
let loopTimer: NodeJS.Timeout | undefined;
async function stop(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`[mutinybim-web] ${signal}: saving open models and stopping`);
  try {
    clearInterval(timer);
    clearInterval(loopTimer);
    await cleanup;
    await app.close();
    process.exit(0);
  } catch (err) {
    console.error("[mutinybim-web] stopping cleanly failed", err);
    process.exit(1);
  }
}
process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));

// Build the sample starter before listening: the first model made from it is
// then a copy, not a full Showcase build that would hold up every other request.
// Starter cards never need it (they read the outline the seed declares).
const starterTemplatesMs = prepareStarterTemplates();

app
  .listen()
  .then(() => {
    if (!stopping) loopTimer = watchLoopDelay();
    console.log(`[mutinybim-web] MutinyBIM at ${config.origin} (listening on ${config.host}:${config.port})`, {
      data: config.dataDir,
      storage: settings ? { bucket: settings.bucket, host: settings.endpoint.host, downloads: settings.downloads } : "disk",
      store: config.supabase?.secretKey ? "supabase-postgres" : "sqlite",
      auth: config.supabase ? (config.supabase.google ? ["supabase-email", "google"] : ["supabase-email"]) : ["email"],
      providers: config.providers.map((p) => p.id),
      trustProxy: Boolean(config.trustProxy),
      quote: config.quote ? config.quote.provider : "off",
      signup: config.signupOpen ? "open" : "closed",
      scripts: (config.scripts?.mode ?? "sealed") !== "sealed" || !config.scriptMachine ? config.scripts?.mode ?? "sealed"
        : "issue" in config.scriptMachine ? "refused: the script machine isn't set up" : `sealed, on the script machine at ${new URL(config.scriptMachine.url).host}${config.scriptMachine.fallback === "local" ? ", else this machine" : ""}`,
      mail: config.mail ? { kind: config.mail.kind, from: senderDomain(config.mail) } : "off",
      renders: !config.render ? "this machine" : "issue" in config.render ? "refused: the render machine isn't set up" : `render machine at ${new URL(config.render.url).host}${config.render.fallback === "local" ? ", else this machine" : ""}`,
      starterTemplatesMs,
    });
  })
  .catch((err: unknown) => {
    console.error("[mutinybim-web] failed to start", err);
    process.exit(1);
  });
