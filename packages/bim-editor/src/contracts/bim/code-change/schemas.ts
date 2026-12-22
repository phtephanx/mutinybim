import { z } from "zod"
import type { BimJson } from "../json"
import type { CodeChangeNoticesResponse, CodeChangeRecordedResponse, ModelSignoffsResponse, OverrideRecordedResponse } from "./api"

/** What the code-change answers must hold before a sheet's approvals are worked out from them. */

export const codeChangeNoticesSchema: z.ZodType<CodeChangeNoticesResponse> = z.looseObject({
  notices: z.array(z.looseObject({
    id: z.string(),
    projectId: z.string(),
    projectLabel: z.string(),
    modelId: z.string(),
    discipline: z.string(),
    words: z.string(),
    rules: z.array(z.string()),
    recordIds: z.array(z.string()),
    createdAt: z.string(),
    readAt: z.string().nullable(),
  })),
})

export const noticesReadSchema = z.looseObject({ read: z.number() })

const signoffs = z.array(z.looseObject({
  id: z.string().min(1),
  seq: z.number().int(),
  recordKind: z.string(),
  subjectId: z.string(),
  actorUserId: z.string(),
  actorName: z.string(),
  /** Present, but not looked into: the kernel's own readers check it. */
  payload: z.custom<BimJson>((v) => v !== undefined, "missing"),
  createdAt: z.string(),
}))

/** `departed` is required: without it, the approvals of people who left would look like they can still be renewed. */
export const modelSignoffsSchema: z.ZodType<ModelSignoffsResponse> = z.looseObject({
  modelId: z.string(),
  records: signoffs,
  dispositions: signoffs,
  departed: z.array(z.string()),
})

export const codeChangeRecordedSchema: z.ZodType<CodeChangeRecordedResponse> = z.looseObject({ written: z.number() })

export const overrideRecordedSchema: z.ZodType<OverrideRecordedResponse> = z.looseObject({ id: z.string(), seq: z.number().int() })
