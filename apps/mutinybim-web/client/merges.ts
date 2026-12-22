import { applyModelChange } from '@permitzip/bim-kernel'
import type { PullRequestPort, PullRequestResult } from '@permitzip/bim-sync'
import { z } from 'zod'
import type { EditorResponsibilitiesPort } from '@permitzip/bim-editor-host'
import { mergeResultWords } from '@permitzip/bim-editor/contracts/bim/merge/model'
import { jsonAnswer } from '@permitzip/bim-editor/host/local'

// The host reads the actual changes from the live model. Pin the reviewed
// parts without uploading every element, conflict or landing a second time.
const digests = z.array(z.object({ deltaDigest: z.string() })).transform(parts => parts.map(part => part.deltaDigest))
const proposal = z.object({
  branchId: z.string(), branchName: z.string(), baseRevision: z.number(),
  branchHead: z.number(), mainHead: z.number(), targetId: z.string().optional(), parts: digests,
})
/** A readable answer to a merge that left something out. Anything else may have landed unseen. */
const partial = z.object({
  allLanded: z.literal(false), landed: z.array(z.string()),
  waiting: z.array(z.object({ part: z.string(), words: z.string().min(1) })).min(1),
})
const receipt = z.object({ allLanded: z.boolean(), landed: digests })

/** Preview and apply use the editor's existing model socket. The web session
 * owns the review record. The header only detects a change of signed-in user. */
function mergeTransport(modelId: string, userId: string, send: typeof fetch) {
  return async (projectId: string, request: unknown, signal?: AbortSignal) => {
    if (projectId !== modelId) return jsonAnswer({ error: 'The open model changed. Reopen the merge.' }, 409)
    return send('/api/hosted/merges', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', 'X-Merge-User': userId },
      body: JSON.stringify({ projectId, request }),
    })
  }
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const modelHeader = (value: unknown) => record(value) && typeof value.modelId === 'string' &&
  Number.isSafeInteger(value.revision) && Array.isArray(value.connections) && record(value.settings)

// Check the transfer envelope without cloning or scanning every unchanged element a second time.
function isPullResult(body: unknown, viewerId: string): body is PullRequestResult {
  if (!record(body) || body.viewerId !== viewerId || !Array.isArray(body.pulls) ||
      !Array.isArray(body.candidates) || typeof body.canConfigure !== 'boolean') return false
  const pair = body.comparison
  if (pair === undefined) return true
  if (!record(pair) || !record(pair.before) || !modelHeader(pair.before) || !record(pair.before.elements)) return false
  if (pair.change === undefined) return record(pair.after) && modelHeader(pair.after) && record(pair.after.elements)
  const delta = pair.change
  return pair.after === undefined && record(delta) && modelHeader(delta.state) && record(delta.elements) &&
    Array.isArray(delta.removed) && delta.removed.every((id: unknown) => typeof id === 'string')
}

const errorText = (body: unknown, fallback: string) =>
  record(body) && typeof body.error === 'string' ? body.error : fallback

export function hostedPullRequests(modelId: string, userId: string, send: typeof fetch = fetch): PullRequestPort {
  const post = mergeTransport(modelId, userId, send)
  return {
    live: true,
    async land(pin) {
      const response = await post(modelId, { action: 'landReview', ...pin })
      const body: unknown = await response.json().catch(() => null)
      if (!response.ok || !record(body) || body.viewerId !== userId || body.allLanded !== true) {
        const left = response.ok && record(body) && body.viewerId === userId ? partial.safeParse(body) : undefined
        if (left?.success) throw new Error(mergeResultWords(left.data))
        const refusal = record(body) && body.viewerId !== undefined && body.viewerId !== userId ? null : body
        throw Object.assign(new Error(errorText(refusal,
          'The merge may be incomplete. Reload the review before trying again.')), { status: response.status })
      }
    },
    async request(action) {
      const response = await post(modelId, action.action === 'pullGet' ?
        { ...action, live: true, ...(action.compare ? { compare: { ...action.compare, changesOnly: true } } : {}) } : action)
      const body: unknown = await response.json().catch(() => null)
      if (!response.ok || !isPullResult(body, userId)) {
        throw Object.assign(new Error(errorText(body, 'Reopen this model to load pull requests for your account.')), { status: response.ok ? 403 : response.status })
      }
      const compared = body.comparison
      return compared?.change ? { ...body, comparison: { before: compared.before, after: applyModelChange(compared.before, compared.change) } } : body
    },
  }
}

export function hostedResponsibilities(modelId: string, userId: string, send: typeof fetch = fetch): EditorResponsibilitiesPort {
  const post = mergeTransport(modelId, userId, send)
  // Do not inherit local simulated assignments alongside real approvals.
  const unavailable = async () => jsonAnswer({ error: 'The model owner reviews these merges. Responsibility assignments are unavailable here.' }, 403)
  return {
    list: ({ projectId }, { signal }) => post(projectId, { action: 'responsibilities' }, signal),
    merges: ({ projectId }, { signal }) => post(projectId, { action: 'list' }, signal),
    proposeMerge: async ({ projectId, body }) => {
      const { parts, ...heads } = proposal.parse(body)
      return post(projectId, { action: 'propose', body: { ...heads, digests: parts } })
    },
    decideMergePart: ({ projectId, proposalId, input }) => post(projectId, { action: 'decide', proposalId, input }),
    recordLanded: async ({ projectId, proposalId, input }) => {
      const { allLanded, landed } = receipt.parse(input)
      return post(projectId, { action: 'record', proposalId, input: { allLanded, digests: landed } })
    },
    name: unavailable, take: unavailable, decideRequest: unavailable, remove: unavailable, accept: unavailable,
  }
}
