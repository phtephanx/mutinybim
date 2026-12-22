import { z } from "zod"
import type { BimJson } from "../json"
import type { AttachResponse, CodeCheckView, EnrolmentOptions, SignoffEntriesResponse, SigningKeysResponse, SigningKeyView, TotpConfirmView, TotpEnrolmentView } from "./api"

/** What the signing answers must hold before a screen says a decision is signed or verified. */

/** Present, but not looked into: `verify.ts` re-checks payloads and signatures against their hashes. */
const json = z.custom<BimJson>((v) => v !== undefined, "missing")
const minutes = z.number().nonnegative()

export const signingKeySchema: z.ZodType<SigningKeyView> = z.looseObject({
  id: z.string(),
  credentialId: z.string(),
  label: z.string(),
  createdAt: z.string(),
  retiredAt: z.string().nullable(),
  usableHere: z.boolean(),
})

export const signingKeysSchema: z.ZodType<SigningKeysResponse> = z.looseObject({
  keys: z.array(signingKeySchema),
  rpId: z.string(),
  totp: z.looseObject({
    state: z.enum(["none", "active", "locked"]),
    addedAt: z.string().nullable(),
    lastUsedAt: z.string().nullable(),
    lockedUntil: z.string().nullable(),
  }),
  attachWindowMinutes: minutes,
})

export const enrolmentOptionsSchema: z.ZodType<EnrolmentOptions> = z.looseObject({
  challengeId: z.string(),
  expiresAt: z.string(),
  publicKey: z.looseObject({
    challenge: z.string().min(1),
    rp: z.looseObject({ id: z.string(), name: z.string() }),
    user: z.looseObject({ id: z.string(), name: z.string(), displayName: z.string() }),
    excludeCredentialIds: z.array(z.string()),
    timeoutMs: z.number(),
  }),
})

export const signoffEntriesSchema: z.ZodType<SignoffEntriesResponse> = z.looseObject({
  entries: z.array(z.looseObject({
    id: z.string().min(1),
    seq: z.number().int(),
    projectId: z.string(),
    baseModelId: z.string(),
    recordKind: z.string(),
    subjectId: z.string(),
    actorUserId: z.string(),
    payload: json,
    prevHash: z.string(),
    recordHash: z.string(),
    createdAt: z.string(),
    signatureEnvelope: json,
    verifiedAt: z.string().nullable(),
    verification: json,
    signableByViewer: z.boolean(),
  })),
  attachWindowMinutes: minutes,
  keyLogs: z.array(z.looseObject({
    subject: z.string(),
    events: z.array(z.looseObject({
      seq: z.number().int(),
      subject: z.string(),
      eventKind: z.string(),
      keyId: z.string(),
      payload: json,
      prevHash: z.string(),
      eventHash: z.string(),
      createdAt: z.string(),
    })),
  })),
})

/** A well-shaped receipt for another decision or method proves nothing about this one. */
export function attachSchema(entry: Pick<AttachResponse, "id" | "seq">, method: "code" | "passkey"): z.ZodType<AttachResponse> {
  return z.looseObject({
    id: z.literal(entry.id),
    seq: z.literal(entry.seq),
    signerKeyId: method === "code" ? z.null() : z.string().regex(/\S/),
  })
}

export const totpEnrolmentSchema: z.ZodType<TotpEnrolmentView> = z.looseObject({
  factorId: z.string(),
  otpauthUri: z.string(),
  manualKey: z.string(),
})

/** A wrong or paused code: refused in words. */
export const codeRefusalSchema = z.looseObject({ ok: z.literal(false), reason: z.string(), locked: z.boolean() })
export const codeCheckSchema: z.ZodType<CodeCheckView> = z.union([z.looseObject({ ok: z.literal(true), grantId: z.string().min(1) }), codeRefusalSchema])
export const totpConfirmSchema: z.ZodType<TotpConfirmView> = z.union([z.looseObject({ ok: z.literal(true), recoveryCodes: z.array(z.string()) }), codeRefusalSchema])
export const totpRemovedSchema = z.union([z.looseObject({ ok: z.literal(true) }), codeRefusalSchema])
