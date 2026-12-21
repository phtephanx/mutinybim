import type { PullRequestPort } from '@permitzip/bim-sync'
import { z } from 'zod'
import type { EditorResponsibilitiesPort } from '@permitzip/bim-editor-host'
import { jsonAnswer } from '@permitzip/bim-editor/host/local'

// The host reads the actual changes from the live model. Pin the reviewed
// parts without uploading every element, conflict or landing a second time.
const digests = z.array(z.object({ deltaDigest: z.string() })).transform(parts => parts.map(part => part.deltaDigest))
const proposal = z.object({
  branchId: z.string(), branchName: z.string(), baseRevision: z.number(),
  branchHead: z.number(), mainHead: z.number(), targetId: z.string().optional(), parts: digests,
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

export function hostedPullRequests(modelId: string, userId: string, send: typeof fetch = fetch): PullRequestPort {
  const post = mergeTransport(modelId, userId, send)
  return {
    live: true,
    async land(pin) {
      const response = await post(modelId, { action: 'landReview', ...pin })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.viewerId !== userId || body?.allLanded !== true) {
        throw Object.assign(new Error(typeof body?.error === 'string' ? body.error :
          'The merge may be incomplete. Reload the review before trying again.'), { status: response.status })
      }
    },
    async request(action) {
      const response = await post(modelId, action.action === 'pullGet' ? { ...action, live: true } : action)
      const body = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(body?.pulls) || body.viewerId !== userId) {
        throw Object.assign(new Error(typeof body?.error === 'string' ? body.error : 'Reopen this model to load pull requests for your account.'), { status: response.ok ? 403 : response.status })
      }
      return body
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
