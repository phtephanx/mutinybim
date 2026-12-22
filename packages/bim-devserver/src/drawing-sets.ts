import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ModelState } from '@permitzip/bim-kernel';
import { drawings, views } from '@permitzip/bim-mcp-packs';
import { NOTE_FONTS_DIR } from '@permitzip/bim-sheets';
import { AgentSession } from '@permitzip/bim-sync';
import { z } from 'zod';

const ROUTE = '/api/local/drawing-sets/';
const loopback = (ip: string | undefined) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const id = z.string().min(1).max(200);
const target = { projectId: id, modelId: id, byName: z.string().trim().min(1).max(60) };
const sheets = z.array(id).max(256).optional();
const request = z.discriminatedUnion('action', [
  z.object({ action: z.literal('history'), ...target }),
  z.object({ action: z.literal('status'), ...target, sheets }),
  z.object({ action: z.literal('print'), ...target, input: z.object({ sheets, title: z.string().trim().min(1).max(200).optional() }) }),
  z.object({ action: z.literal('issue'), ...target, input: z.object({
    sheets,
    name: z.string().trim().min(1).max(200),
    expectedRevision: z.number().int().min(0),
    acceptChangesSincePrint: z.boolean().optional(),
    addRevision: z.object({ number: z.string().trim().min(1).max(10), date: z.string().trim().min(1).max(20), description: z.string().trim().min(1).max(80) }).optional(),
  }) }),
]);

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  return true;
}

async function requestJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 64 * 1024) {
      req.resume();
      return null;
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { return null; }
}

/** Expose the stored PDFs and issue manifests, never snapshots or other local files. */
function fileType(projectId: string, file: string): string | null {
  const prefix = `projects/${projectId}/building-model/`;
  if (!file.startsWith(prefix)) return null;
  const rest = file.slice(prefix.length);
  if (rest.split('/').some((s) => s === '.' || s === '..')) return null;
  if (/^sets\/[A-Za-z0-9._-]+\/prints\/[A-Za-z0-9._-]+\.pdf$/.test(rest) || /^issues\/[a-f0-9-]{36}\/set-rev\d+-[a-f0-9]{8}\.pdf$/.test(rest)) return 'application/pdf';
  return /^issues\/[a-f0-9-]{36}\/manifest\.json$/.test(rest) ? 'application/json' : null;
}

/** Use the local host's storage layout and serve its files through this server. */
export function localDrawingSets(dir: string, projectId: string, openModel: (id: string) => Promise<{ sequencer: { head(): Promise<ModelState> } } | null>) {
  const host = drawings.localDrawingSetToolsHost(dir, {
    link: (file) => ({ downloadUrl: `${ROUTE}file?path=${encodeURIComponent(file)}`, expiresInSeconds: views.LOCAL_LINK_SECONDS }),
  });
  const files = host.setFiles({}, projectId);
  // Model revisions restart with the in-memory model, but the history on disk doesn't.
  const bootId = randomUUID();

  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (!url.pathname.startsWith(ROUTE)) return false;
    if (!loopback(req.socket.remoteAddress) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || (req.headers.origin && req.headers.origin !== url.origin) || req.headers['sec-fetch-site'] === 'cross-site') {
      return send(res, 403, { error: 'Open the editor on this computer to use its drawing sets.' });
    }
    const action = url.pathname.slice(ROUTE.length);
    if (action === 'file' && req.method === 'GET') {
      const file = url.searchParams.get('path') ?? '';
      const type = fileType(projectId, file);
      const bytes = type && await files.read(file);
      if (!type || !bytes) return send(res, 404, { error: 'This drawing set file was not found.' });
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(bytes);
      return true;
    }
    if (action !== 'history' && action !== 'status' && action !== 'print' && action !== 'issue') return send(res, 404, { error: 'No such drawing set action.' });
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
      return send(res, 415, { error: 'Send a drawing set request as JSON.' });
    }
    const body = await requestJson(req);
    const parsed = request.safeParse(typeof body === 'object' && body !== null && !Array.isArray(body) ? { ...body, action } : null);
    if (!parsed.success) return send(res, 400, { error: "The drawing set request couldn't be read." });
    const { byName, modelId } = parsed.data;
    const served = (parsed.data.projectId === projectId || parsed.data.projectId === modelId) ? await openModel(modelId) : null;
    if (!served) {
      return send(res, 404, { error: 'This model is not on the local editor server.' });
    }
    const userId = `local-${byName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const extra = {};
    // A print or a check stops when the page that asked for it is gone. An issue carries on.
    const gone = new AbortController();
    res.once('close', () => gone.abort());
    if (res.destroyed) gone.abort();
    const ctx: drawings.DrawingSetContext = {
      extra, files, projectId, modelId, byName,
      who: { userId, runId: `${bootId}/${userId}` },
      title: { projectName: 'Local demo', projectNumber: 'DEMO', firmName: '' },
      backgrounds: host.backgrounds,
      images: host.sheetImages(extra, projectId),
      blockSnapshots: await host.blockSnapshots(extra, projectId),
      renderer: 'mutinybim-devserver',
      noteFontsDir: NOTE_FONTS_DIR,
      ...(host.drawings ? { drawings: host.drawings } : {}),
      signal: gone.signal,
    };
    const open: drawings.OpenSession = async (work) => {
      const address = req.socket.localAddress === '::1' ? '[::1]' : '127.0.0.1';
      const session = await AgentSession.open({
        url: `ws://${address}:${req.socket.localPort}/sync`, token: 'local', modelId,
        actor: { id: userId, name: byName, kind: 'human' },
      });
      try { return await work(session); }
      finally { session.close(); }
    };
    try {
      if (parsed.data.action === 'history') return send(res, 200, await drawings.drawingSetHistory(ctx));
      if (parsed.data.action === 'issue') return send(res, 200, await drawings.issueDrawingSetFor(ctx, open, parsed.data.input));
      if (parsed.data.action === 'print') return send(res, 200, await drawings.printDrawingSet(ctx, open, parsed.data.input));
      // The local single-user host already owns this branch. Opening another
      // WebSocket just to check status exports and parses the entire project
      // on every branch switch. Use its committed snapshot for this read only.
      // Give the checker a live read for both sides of the render, just like an agent session.
      if (gone.signal.aborted) return true;
      const history = await drawings.drawingSetHistory(ctx);
      if (gone.signal.aborted) return true;
      const check = await drawings.checkDrawingSetIssue(ctx, (read) => read({ model: () => served.sequencer.head() }), { sheets: parsed.data.sheets });
      return gone.signal.aborted || send(res, 200, { check, history });
    } catch (error) {
      console.error('[bim-devserver] local drawing set request failed', { action, modelId, error });
      return send(res, 500, { error: 'The local drawing set could not be completed. Check the dev server log and try again.' });
    }
  };
}
