// SPDX-License-Identifier: Apache-2.0
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * How the hosted app and a machine of its own (the render machine, the
 * script machine) know each other: HMAC-SHA-384 under a secret both share
 * and never send (CNSA 2.0 hash and MAC; no public-key cryptography). Each
 * protocol signs its own text, which starts with its name and version, so
 * a request signed for one machine never reads as a request to the other
 * even when an operator gives both the same secret.
 */

/** The shortest shared secret either side accepts. */
export const MIN_MACHINE_SECRET_CHARS = 32;
/** How far apart the two machines' clocks may be on a signed request. */
export const MAX_MACHINE_CLOCK_SKEW_MS = 120_000;

/** A body's digest as it is signed and sent: SHA-384, base64url. */
export const sha384 = (data: Uint8Array | string): string => createHash("sha384").update(data).digest("base64url");

/** The MAC of one signed text under the shared secret. */
export const mac = (secret: string, text: string): Buffer => createHmac("sha384", secret).update(text).digest();

/** A signature matches: equal length (public), then the bytes in constant time. */
export function sameMac(expected: Buffer, given: string | undefined | null): boolean {
  if (!given) return false;
  const got = Buffer.from(given, "base64url");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** Why a shared secret can't be used (unset or too short), or null. Never repeats the secret. */
export function secretIssue(secret: string | undefined, name: string): string | null {
  if (!secret) return `${name} is not set.`;
  if (secret.length < MIN_MACHINE_SECRET_CHARS) return `${name} is ${secret.length} characters; use at least ${MIN_MACHINE_SECRET_CHARS} random ones (openssl rand -hex 32).`;
  return null;
}

/** The secret a request was signed with (the current one, else the previous one during a rotation), or null. */
export function signingSecret(text: string | null, signature: string | undefined, secret: string, previousSecret: string | undefined): string | null {
  if (!text) return null;
  if (sameMac(mac(secret, text), signature)) return secret;
  if (previousSecret && sameMac(mac(previousSecret, text), signature)) return previousSecret;
  return null;
}

/** Words for an error from fetch: the cause's code when there is one (ECONNREFUSED, ENOTFOUND), never a URL's secret. */
export function reasonOf(err: unknown): string {
  const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
  if (cause?.code) return cause.code;
  if (err instanceof Error && err.name === "TimeoutError") return "no answer in time";
  return err instanceof Error ? err.message : String(err);
}

/** Waits `ms`, or less when `signal` aborts. */
export const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  const done = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal?.addEventListener("abort", done, { once: true });
});

/** A byte count in words: "64 MB", "900 KB". */
export const sizeWords = (bytes: number) => (bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
