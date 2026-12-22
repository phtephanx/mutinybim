import type { z } from "zod"
import { readAnswer } from "../../read-answer"
import type { CodeChangeNoticesResponse, CodeChangeRecordedResponse, ModelSignoffsResponse, OverrideRecordedResponse } from "./api"
import type { CodeChangeBody, OverrideBody } from "./requests"
import { codeChangeNoticesSchema, codeChangeRecordedSchema, modelSignoffsSchema, noticesReadSchema, overrideRecordedSchema } from "./schemas"
import type { EditorDataAnswer, EditorDataHost } from "@permitzip/bim-editor-host"
import { EditorServiceUnavailableError } from "@permitzip/bim-editor/host/unavailable"

/** Browser side of code changes (round 10, C10; the host's `codeChange` port). Errors carry the server's words. */

type CodeChangePort = EditorDataHost["codeChange"]

async function call<T>(port: CodeChangePort, send: (port: NonNullable<CodeChangePort>) => Promise<EditorDataAnswer>, schema: z.ZodType<T>, what: string): Promise<T> {
  if (!port) throw new EditorServiceUnavailableError("Code changes and the approvals that relied on them")
  return readAnswer(send(port), schema, what)
}

export function fetchCodeChangeNoticesFrom(port: CodeChangePort, signal?: AbortSignal): Promise<CodeChangeNoticesResponse> {
  return call(port, (p) => p.notices({ signal }), codeChangeNoticesSchema, "load code changes")
}

export function markCodeChangeNoticesReadFrom(port: CodeChangePort, ids: readonly string[]): Promise<{ readonly read: number }> {
  return call(port, (p) => p.markRead({ ids }), noticesReadSchema, "mark it read")
}

export function fetchModelSignoffsFrom(port: CodeChangePort, projectId: string, modelId: string, signal?: AbortSignal): Promise<ModelSignoffsResponse> {
  const requestedLog = modelSignoffsSchema.refine((log) => log.modelId === modelId, { path: ["modelId"] })
  return call(port, (p) => p.signoffs({ projectId, modelId }, { signal }), requestedLog, "load the approvals")
}

/** After the code-of-record change is saved in the model: tell the people whose approvals relied on the old code. */
export function postCodeChangeFrom(port: CodeChangePort, projectId: string, body: CodeChangeBody): Promise<CodeChangeRecordedResponse> {
  return call(port, (p) => p.record({ projectId, body }), codeChangeRecordedSchema, "tell the people who signed")
}

export function postOverrideFrom(port: CodeChangePort, projectId: string, body: OverrideBody): Promise<OverrideRecordedResponse> {
  return call(port, (p) => p.override({ projectId, body }), overrideRecordedSchema, "record the override")
}
