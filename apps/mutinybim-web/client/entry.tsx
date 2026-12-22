/**
 * The editor page of the hosted app: the full Building Model editor against
 * this app's model server, with a model menu with the way back to the model
 * list, Ask AI (the person's own key, browser to provider) and, when the
 * deployment has one, the quote link. Package imports only.
 */
import { StrictMode, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
import { Badge, Button, Card, CardDescription, CardTitle, MutinyThemeProvider, Spinner, Textarea, isMutinyColorScheme, useMutinyPortalContainer, type ColorSchemeAdapter, type MutinyColorScheme } from '@permitzip/bim-ui'
import { Ellipsis, Sparkles } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@permitzip/bim-editor/ui/dropdown-menu'
import { hostedReferences } from './ifc-references'
import { uploadFile } from './upload'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { EditorHostProvider } from '@permitzip/bim-editor/host'
import { editorIfcExport } from '../../../packages/bim-editor/demo/browser-exports'
import { createLocalEditorHost, createLocalShellHost } from '@permitzip/bim-editor/host/local'
import { PortalContainerProvider } from '@permitzip/bim-editor/ui/overlay-boundary'
import { TooltipProvider } from '@permitzip/bim-editor/ui/tooltip'
import { BuildingModelSurface, type BuildingModelView } from '@permitzip/bim-editor/editor/BuildingModelSurface'
import { mutinyToShadcnVars } from '../../../packages/bim-editor/demo/theme'
import { registerOptInAddOns } from '../../../packages/bim-editor/demo/opt-in-addons'

registerOptInAddOns()
import { AiError, providerName, readAiSettings } from './ai'
import { askAboutModel } from './ask-model'
import { ApprovalNotices } from './ApprovalNotices'
import { hostedPullRequests, hostedResponsibilities } from './merges'
import { Reviews, type ActiveCopy, type ReviewComparisonSession } from './Reviews'

interface PageData {
  readonly modelId: string
  readonly modelName: string
  readonly userId: string
  readonly displayName: string
  readonly quoteLabel: string | null
  readonly ifc: boolean
  readonly uploads: boolean
  readonly reviewsEnabled?: boolean
  /** owner, edit or view (view: the model server refuses edits). */
  readonly access: 'owner' | 'edit' | 'view'
  /** Whose model it is, when it was shared with this person. */
  readonly owner: string | null
  readonly colorScheme: MutinyColorScheme
}

function readPageData(): PageData {
  const el = document.getElementById('mutinybim-page')
  if (!el?.textContent) throw new Error('[mutinybim-web] the editor page has no page data')
  const parsed: unknown = JSON.parse(el.textContent)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('[mutinybim-web] the editor page data is not an object')
  const p = parsed as Record<string, unknown>
  const text = (key: string) => {
    const value = p[key]
    if (typeof value !== 'string') throw new Error(`[mutinybim-web] the editor page data has no ${key}`)
    return value
  }
  const access = p.access === 'edit' || p.access === 'view' ? p.access : 'owner'
  return {
    modelId: text('modelId'),
    modelName: text('modelName'),
    userId: text('userId'),
    displayName: text('displayName'),
    quoteLabel: typeof p.quoteLabel === 'string' ? p.quoteLabel : null,
    ifc: p.ifc === true,
    uploads: p.uploads === true,
    reviewsEnabled: p.reviewsEnabled === true,
    access,
    owner: typeof p.owner === 'string' ? p.owner : null,
    colorScheme: isMutinyColorScheme(p.colorScheme) ? p.colorScheme : 'system',
  }
}

const data = readPageData()
const params = new URLSearchParams(window.location.search)
const viewParam = params.get('view')
const initialView: BuildingModelView = viewParam === '3d' || viewParam === 'sheet' ? viewParam : 'plan'
const authorityUrl = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/sync`
const editor = createLocalEditorHost({
  authorityUrl,
  linked: data.ifc ? hostedReferences(data.modelId, data.access !== 'view') : undefined,
  userId: data.userId,
  partPreview: true,
  displayName: data.displayName,
  // Export IFC writes the file in this browser from the saved model, as Export 3D does: anyone who can open the model can download it, view-only included.
  ifcExport: editorIfcExport(data.displayName),
  token: 'session',
})
const filesBase = `/api/models/${encodeURIComponent(data.modelId)}/uploads/`
const uploadPorts: Partial<EditorDataHost> = data.uploads ? {
  ...(data.ifc ? { viewBackgrounds: {
    cut: ({ request }) => (request && typeof request === 'object' && 'kind' in request && request.kind === 'plan') ? fetch(filesBase + 'ifc?plan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request), cache: 'no-store',
    }) : Promise.resolve(Response.json({ backgrounds: [], skipped: [] })),
  } } : {}),
  saveRender: data.access === 'view' ? undefined : async (file, signal) => {
    await uploadFile(data.modelId, file, signal)
  },
  drawingFiles: {
    async list(_project, signal) {
      // An older upload is still a valid sheet source after the first 100 files.
      const drawings = new Map<string, { id: string; name: string }>()
      for (let page = 0; ; page++) {
        const reply = await fetch(filesBase.slice(0, -1) + '?page=' + page, { signal })
        if (!reply.ok) throw new Error('Unable to list model drawings.')
        const { files, more } = await reply.json() as { more: boolean; files: { id: string; name: string; category: string; sizeBytes: number }[] }
        for (const file of files) if (file.category === 'drawing' && file.sizeBytes <= 150 * 1024 ** 2) drawings.set(file.id, file)
        if (!more) return [...drawings.values()]
      }
    },
    async read(_project, id) {
      if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid file.')
      const reply = await fetch(filesBase + id)
      if (!reply.ok || Number(reply.headers.get('content-length')) > 150 * 1024 ** 2) throw new Error('Unable to open this drawing.')
      return reply.blob()
    },
  },
  sheetImages: {
    async link({ fileId }) {
      return /^[0-9a-f-]{36}$/.test(fileId) ? Response.json({ download_url: filesBase + fileId }) : Response.json({}, { status: 404 })
    },
    async bytes({ url }) {
      if (!url.startsWith(filesBase) || !/^[0-9a-f-]{36}$/.test(url.slice(filesBase.length))) return new Response(null, { status: 404 })
      return fetch(url)
    },
    async upload({ file }) {
      if (!(file instanceof File) || new URLSearchParams(location.search).has('branch')) return Response.json({ error: 'Add pictures on the main model.' }, { status: 403 })
      try {
        const id = await uploadFile(data.modelId, file, new AbortController().signal)
        return Response.json({ results: [{ ok: true, id }] })
      } catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : 'Upload failed.' }, { status: 409 })
      }
    },
  },
} : {}
const localHost = { ...editor, data: { ...editor.data, ...uploadPorts } }
const host = {
  ...localHost,
  data: {
    ...localHost.data,
    responsibilities: hostedResponsibilities(data.modelId, data.userId),
    ...(data.access === 'view' ? {} : { pullRequests: hostedPullRequests(data.modelId, data.userId) }),
  },
  shell: createLocalShellHost({ connectAgentHref: '/connect' }),
  capabilities: { ...localHost.capabilities, hostName: 'MutinyBIM' },
}

/** The theme choice is kept in the account, so the model list and the editor agree. */
const schemeAdapter: ColorSchemeAdapter = {
  get: () => data.colorScheme,
  set: async (scheme) => {
    const response = await fetch('/settings/scheme', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scheme }) })
    if (!response.ok) throw new Error(response.status === 401 ? 'You are signed out, so the theme was not saved.' : 'The theme could not be saved. Try again.')
    document.documentElement.setAttribute('data-mutiny-scheme', scheme)
  },
}

type AskState =
  | { kind: 'idle' }
  | { kind: 'asking'; text: string }
  | { kind: 'answer'; text: string; stopped: boolean }
  | { kind: 'error'; text: string; partial: string }

function AskAiPanel({ onClose }: { readonly onClose: () => void }) {
  const [settings] = useState(() => readAiSettings())
  const [question, setQuestion] = useState('')
  const [state, setState] = useState<AskState>({ kind: 'idle' })
  const abort = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    input.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      abort.current?.abort()
    }
  }, [onClose])

  const submit = useCallback(async () => {
    if (!settings || !question.trim()) return
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    let soFar = ''
    setState({ kind: 'asking', text: '' })
    try {
      const text = await askAboutModel(settings, {
        modelId: data.modelId,
        modelName: data.modelName,
        question: question.trim(),
        signal: controller.signal,
        onText: (_delta, all) => {
          soFar = all
          if (abort.current === controller) setState({ kind: 'asking', text: all })
        },
      })
      if (abort.current === controller) setState({ kind: 'answer', text, stopped: false })
    } catch (err) {
      if (abort.current !== controller && controller.signal.aborted) return
      if (err instanceof DOMException && err.name === 'AbortError') {
        setState(soFar ? { kind: 'answer', text: soFar, stopped: true } : { kind: 'idle' })
        return
      }
      if (!(err instanceof AiError)) console.error('[mutinybim-web] Ask AI failed', err)
      setState({ kind: 'error', text: err instanceof AiError ? err.message : 'Asking failed for a reason this page can\'t name. Try again.', partial: soFar })
    }
  }, [question, settings])

  const shown = state.kind === 'asking' || state.kind === 'answer' ? state.text : state.kind === 'error' ? state.partial : ''

  return (
    <Card role="dialog" aria-label="Ask AI" data-testid="ask-ai-panel" className="fixed top-13 right-3 z-[2147483000] max-h-[calc(100dvh-70px)] w-[min(420px,calc(100vw-24px))] gap-3 overflow-auto shadow-xl">
      <div className="flex items-center">
        <CardTitle className="text-base">Ask AI</CardTitle>
        <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={onClose} aria-label="Close Ask AI">
          Close
        </Button>
      </div>
      {!settings ? (
        <CardDescription>
          No AI key in this browser yet. This app pays for no AI: add your own Claude, ChatGPT, Grok or OpenRouter key in <a className="underline" href="/settings#ai">Settings → Your AI</a> (it stays in this browser), or <a className="underline" href="/connect">connect your assistant app</a>.
        </CardDescription>
      ) : (
        <>
          <CardDescription>This browser sends your key, question and a summary of Main directly to {providerName(settings)}, even when a copy is open.</CardDescription>
          <Textarea
            ref={input}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit()
            }}
            rows={4}
            placeholder="What should I check before sizing these ducts?"
            aria-label="Your question"
          />
          <div className="flex items-center gap-2">
            <Button type="button" disabled={state.kind === 'asking' || !question.trim()} onClick={() => void submit()}>
              {state.kind === 'asking' ? <Spinner /> : null}
              {state.kind === 'asking' ? 'Answering…' : 'Ask'}
            </Button>
            {state.kind === 'asking' ? (
              <Button type="button" variant="outline" onClick={() => abort.current?.abort()}>
                Stop
              </Button>
            ) : null}
            {!question.trim() && state.kind !== 'asking' ? <span className="text-sm text-(--mutiny-muted)">Type a question first.</span> : null}
          </div>
          <div role="status" aria-live="polite" aria-busy={state.kind === 'asking'} className="text-sm">
            {state.kind === 'asking' && !state.text ? <p className="text-(--mutiny-muted)">Waiting for {providerName(settings)}…</p> : null}
            {shown ? <div data-testid="ask-ai-answer" className="rounded-(--mutiny-radius) bg-(--mutiny-subtle) p-2.5 whitespace-pre-wrap">{shown}</div> : null}
            {state.kind === 'answer' && state.stopped ? <p className="mt-1 text-(--mutiny-muted)">Stopped. The answer above is cut short.</p> : null}
            {state.kind === 'error' ? <p className="mt-1 text-(--mutiny-danger)">{state.text}</p> : null}
          </div>
        </>
      )}
    </Card>
  )
}

/** Use the existing session check even when cross-window messaging is unavailable.
 * Unmount the dialog and any pending decisions together on a confirmed sign-out. */
function HostedEditor() {
  const [activeCopy, setActiveCopy] = useState<ActiveCopy>(null)
  const [comparison, setComparison] = useState<ReviewComparisonSession | null>(null)
  const [signedOut, setSignedOut] = useState(false)
  const onSignedOut = useCallback(() => setSignedOut(true), [])
  if (signedOut) return <p role="alert" className="px-3 py-2 text-sm">You are signed out. Log in again and reopen this model.</p>
  return <>
    <ApprovalNotices modelId={data.modelId} modelName={data.modelName} onSignedOut={onSignedOut} />
    <EditorHostProvider host={host}>
      <BuildingModelSurface compareMergeItems projectId={data.modelId} projectName={data.modelName} projectNumber="" userId={data.userId} userName={data.displayName} initialView={initialView} initialSheetNumber={new URLSearchParams(location.search).get('sheet') ?? undefined}
        workspaceActions={<HostedBar activeCopy={activeCopy} onComparison={setComparison} />}
        publishedReview={comparison?.review} onClosePublishedReview={comparison?.close} onPublishedReviewDetails={comparison?.details}
        publishedReviewDetailsLabel={comparison?.detailsLabel}
        onBranchChange={data.reviewsEnabled ? setActiveCopy : undefined} />
    </EditorHostProvider>
  </>
}

function HostedBar({ activeCopy, onComparison }: { readonly activeCopy: ActiveCopy; readonly onComparison: (session: ReviewComparisonSession | null) => void }) {
  const [askOpen, setAskOpen] = useState(false)
  const close = useCallback(() => setAskOpen(false), [])
  return (
    <div className="flex h-[37px] max-w-[46%] shrink-0 items-center gap-1 overflow-x-auto border-b border-l border-(--mutiny-border) px-2 [scrollbar-width:none]" data-testid="hosted-bar">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Model menu" title="Model menu"><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="break-words">{data.modelName}</DropdownMenuLabel>
          {data.owner && <p className="px-2 pb-2 text-xs text-(--mutiny-muted)">Owned by {data.owner}</p>}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild><a href="/models">My models</a></DropdownMenuItem>
          <DropdownMenuItem asChild><a href="/connect">Connect an assistant</a></DropdownMenuItem>
          <DropdownMenuItem asChild><a href={`/models/${encodeURIComponent(data.modelId)}/copy-access`}>Private copies</a></DropdownMenuItem>
          {data.quoteLabel && <DropdownMenuItem asChild><a href={`/quote?model=${encodeURIComponent(data.modelId)}`}>{data.quoteLabel}</a></DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {data.access === 'view' && <Badge variant="secondary" title="The owner shared this model to view. Edits are refused.">View only</Badge>}
      {data.reviewsEnabled ? <Reviews onComparison={onComparison} activeCopy={activeCopy} router={host.router} modelId={data.modelId} modelName={data.modelName} userId={data.userId} onOpen={close} /> : null}
      <Button type="button" variant={askOpen ? 'outline' : 'default'} size="sm" onClick={() => setAskOpen((v) => !v)} aria-expanded={askOpen}>
        <Sparkles aria-hidden /> Ask AI
      </Button>
      {askOpen ? createPortal(<AskAiPanel onClose={close} />, document.body) : null}
    </div>
  )
}

/** Menus, selects and dialogs mount inside the Mutiny root so they wear its palette. */
function Overlays({ children }: { children: ReactNode }) {
  const root = useMutinyPortalContainer()
  return <PortalContainerProvider container={root}>{children}</PortalContainerProvider>
}

const mount = document.getElementById('app')
if (!mount) throw new Error('[mutinybim-web] the page has no #app element')

createRoot(mount).render(
  <StrictMode>
    <MutinyThemeProvider presentation="standalone" initialStudioPreset="mutiny" hostVars={mutinyToShadcnVars} colorSchemeAdapter={schemeAdapter} initialColorScheme={data.colorScheme} applyToDocument className="flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-(--mutiny-surface)" data-testid="mutiny-root">
      <TooltipProvider>
        <Overlays>
          <HostedEditor />
        </Overlays>
      </TooltipProvider>
      <Toaster />
    </MutinyThemeProvider>
  </StrictMode>,
)
