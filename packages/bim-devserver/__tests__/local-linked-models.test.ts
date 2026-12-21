/** @jest-environment node */
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { exportIfc } from '@permitzip/bim-ifc';
import { createDemoLinkedModels } from '../../bim-editor/demo/local-linked-models';
import { PROJECT_ID, TIME_STAMP, syntheticModel } from '../../bim-ifc/__tests__/c5i-model';
import { LocalLinkedModels, childProcessConverter, looksLikeIfc, placementRows, type LinkedConverter } from '../src/linked-models';

const projectId = 'local-demo';
const IFC = Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n');
const IFC_SHA = createHash('sha256').update(IFC).digest('hex');
const files = async (dir: string) => (await readdir(path.join(dir, 'files'))).sort();

/** Stands in for the real conversion: writes a small file, or fails like an unreadable model. */
const fakeConverter = (fail = false): LinkedConverter => ({ fragPath }) => ({
  result: (async () => {
    if (fail) throw new (await import('../src/linked-models')).ConvertFailed("This file couldn't be read as an IFC model.");
    await writeFile(fragPath, Buffer.from('FRAG'));
    return { fragBytes: 4 };
  })(),
  cancel: () => undefined,
});

async function serve(dir: string, convert: LinkedConverter, uploadStartGraceMs?: number) {
  const store = new LocalLinkedModels({ dir, servesProject: (id) => id === projectId, convert, ...(uploadStartGraceMs === undefined ? {} : { uploadStartGraceMs }) });
  const handle = store.handler();
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
    void handle(req, res, url).then((done) => { if (!done) res.writeHead(404).end(); });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (href: string, init?: RequestInit) => fetch(new URL(href, origin), init);
  const demo = createDemoLinkedModels('Priya', (href, init) => get(String(href), init));
  return { store, get, demo, close: async (settle = true) => { server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r())); if (settle) await store.idle(); } };
}

async function waitFor<T>(read: () => Promise<T>, done: (v: T) => boolean): Promise<T> {
  for (let i = 0; i < 300; i++) {
    const v = await read();
    if (done(v)) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
}

type ListBody = { references: Array<{ id: string; currentVersionId: string | null; adjustment: unknown; versions: Array<{ id: string; status: string; error: string | null; placementBasis: string | null; originalFileName: string }> }> };

async function link(demo: ReturnType<typeof createDemoLinkedModels>, bytes: Buffer, fileName = 'House.ifc') {
  const ports = demo.linkedModels;
  const started = await ports.startUpload!({ projectId, request: { fileName, bytes: bytes.length, label: 'House', discipline: 'architecture' } });
  const body = await started.json() as { referenceId: string; versionId: string; sourcePath: string; error?: string };
  if (!started.ok) return { started: body, uploadError: null as string | null };
  const handle = await ports.putFile!({ sourcePath: body.sourcePath, file: new Blob([new Uint8Array(bytes)]) }, () => undefined);
  const uploadError = await handle.done.then(() => null, (err: Error) => err.message);
  if (!uploadError) await ports.convert!({ projectId, versionId: body.versionId });
  return { started: body, uploadError };
}

const list = async (demo: ReturnType<typeof createDemoLinkedModels>) =>
  (await (await demo.linkedModels.list({ projectId }, {})).json()) as ListBody;

describe('local linked models', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'mutiny-linked-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('links, converts, shows, moves and unlinks a file kept only in its own folder', async () => {
    const s = await serve(dir, fakeConverter());
    try {
      expect(await list(s.demo)).toEqual(expect.objectContaining({ canEdit: true, references: [] }));
      const { started } = await link(s.demo, IFC, '../../etc/Evil\u0007House.ifc');
      const ready = await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'ready');
      const version = ready.references[0]!.versions[0]!;
      // Only the file's own name is kept, without folders or control characters.
      expect(version).toMatchObject({ originalFileName: 'EvilHouse.ifc', placementBasis: 'file_origin', error: null });
      expect(ready.references[0]!.currentVersionId).toBe(started.versionId);

      const refs = await s.demo.sessionReferences(projectId);
      expect(refs).toEqual([expect.objectContaining({ id: started.referenceId, label: 'House', discipline: 'architecture', bytes: 4, ifcPlacement: null, source: 'linked' })]);
      // Converted elements name this version; the editor matches them to this link only.
      expect(refs[0]!.versionIds).toEqual([started.versionId]);
      const file = await s.demo.references.bytes({ url: refs[0]!.url });
      expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('FRAG');
      // The 3D port fetches nothing outside these routes.
      expect((await s.demo.references.bytes({ url: 'https://example.com/x.frag' })).ok).toBe(false);

      const moved = await s.demo.linkedModels.update({ projectId, referenceId: started.referenceId, patch: { adjustment: { x: 2, y: 0, z: 0, rotationDeg: 90 } } });
      expect(moved.ok).toBe(true);
      const [placed] = await s.demo.sessionReferences(projectId);
      expect(placed!.ifcPlacement).toEqual(placementRows({ x: 2, y: 0, z: 0, rotationDeg: 90 }));
      const badTurn = await s.demo.linkedModels.update({ projectId, referenceId: started.referenceId, patch: { adjustment: { x: 0, y: 0, z: 0, rotationDeg: 400 } } });
      expect(badTurn.status).toBe(400);

      expect((await s.demo.linkedModels.unlink({ projectId, referenceId: started.referenceId })).ok).toBe(true);
      expect((await list(s.demo)).references).toEqual([]);
      expect(await s.demo.sessionReferences(projectId)).toEqual([]);
      expect((await s.get(refs[0]!.url)).status).toBe(404);
      // The editor tells people an unlinked model's files are kept, so linking it again is quick.
      expect(await files(dir)).toEqual([`${IFC_SHA}.frag`, `${IFC_SHA}.ifc`]);
    } finally { await s.close(); }
  });

  it('links the same file again without converting it again, and keeps it once on disk', async () => {
    let conversions = 0;
    const counting: LinkedConverter = (input) => { conversions += 1; return fakeConverter()(input); };
    const s = await serve(dir, counting);
    try {
      const first = await link(s.demo, IFC);
      await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'ready');
      await s.demo.linkedModels.unlink({ projectId, referenceId: first.started.referenceId });
      const again = await link(s.demo, IFC);
      const ready = await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'ready');
      expect(ready.references.map((r) => r.id)).toEqual([again.started.referenceId]);
      expect(conversions).toBe(1);
      await link(s.demo, IFC, 'Copy of House.ifc');
      await waitFor(() => list(s.demo), (l) => l.references.length === 2 && l.references.every((r) => r.versions[0]?.status === 'ready'));
      expect(conversions).toBe(1);
      expect(await files(dir)).toEqual([`${IFC_SHA}.frag`, `${IFC_SHA}.ifc`]);
      const [shown] = await s.demo.sessionReferences(projectId);
      expect(Buffer.from(await (await s.demo.references.bytes({ url: shown!.url })).arrayBuffer()).toString()).toBe('FRAG');
    } finally { await s.close(); }
  });

  it('refuses empty, oversized, non-IFC and unreadable files in words, and nothing else is kept', async () => {
    const s = await serve(dir, fakeConverter(true));
    try {
      const empty = await link(s.demo, Buffer.alloc(0));
      expect(empty.started.error).toBe('That file is empty.');
      const huge = await s.demo.linkedModels.startUpload!({ projectId, request: { fileName: 'Big.ifc', bytes: 151 * 1024 * 1024, label: 'Big', discipline: 'architecture' } });
      expect(huge.status).toBe(413);
      const notIfc = await s.demo.linkedModels.startUpload!({ projectId, request: { fileName: 'notes.txt', bytes: 3, label: 'Notes', discipline: 'architecture' } });
      expect(notIfc.status).toBe(400);

      const text = await link(s.demo, Buffer.from('hello, I am not a model'));
      expect(text.uploadError).toMatch(/isn't an IFC file/);
      // A refused upload leaves nothing in the panel: the dialog said why.
      expect((await list(s.demo)).references).toEqual([]);

      const unreadable = await link(s.demo, IFC);
      const refused = await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'abandoned');
      // Converting the same file again can't help, so the panel offers Upload again, not Try again.
      expect(refused.references[0]!.versions[0]!.error).toMatch(/couldn't be read/);
      expect(refused.references[0]!.currentVersionId).toBeNull();
      expect((await s.demo.linkedModels.convert!({ projectId, versionId: unreadable.started.versionId })).status).toBe(409);
      expect(await s.demo.sessionReferences(projectId)).toEqual([]);
      expect((await files(dir)).filter((f) => f.endsWith('.frag') || f.endsWith('.part'))).toEqual([]);
    } finally { await s.close(); }
  });

  it('takes ids only in its own shape, answers only on this computer, and only for its project', async () => {
    const s = await serve(dir, fakeConverter());
    try {
      expect((await s.get('/api/local/linked-models/upload/..%2F..%2Fescape', { method: 'PUT', body: 'x' })).status).not.toBe(200);
      expect((await s.get('/api/local/linked-models/file/..%2Flinked-models.json')).status).toBe(404);
      expect((await s.get('/api/local/linked-models/list?projectId=other')).status).toBe(404);
      expect((await s.get('/api/local/linked-models/list?projectId=local-demo', { headers: { origin: 'https://evil.example' } })).status).toBe(403);
      await expect(s.demo.linkedModels.putFile!({ sourcePath: '../../etc/passwd', file: new Blob(['x']) }, () => undefined)).rejects.toThrow(/upload address/);
      // An upload lands once: a second file for the same version is refused.
      const { started } = await link(s.demo, IFC);
      const again = await s.get(`/api/local/linked-models/upload/${started.versionId}`, { method: 'PUT', body: IFC });
      expect(again.status).toBe(409);
    } finally { await s.close(); }
  });

  it('keeps links across a restart, and a conversion cut off by it can be tried again', async () => {
    let s = await serve(dir, () => ({ result: new Promise(() => undefined), cancel: () => undefined }));
    const { started } = await link(s.demo, IFC);
    await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'converting');
    // The server stops mid-conversion: nothing settles.
    await s.close(false);
    s = await serve(dir, fakeConverter());
    try {
      const after = await list(s.demo);
      expect(after.references[0]!.versions[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/stopped while this converted/) });
      await s.demo.linkedModels.convert!({ projectId, versionId: started.versionId });
      await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'ready');
    } finally { await s.close(); }
  });

  it('takes one upload per version: a second at the same time is refused and the server carries on', async () => {
    const s = await serve(dir, fakeConverter());
    try {
      const started = await (await s.demo.linkedModels.startUpload!({ projectId, request: { fileName: 'House.ifc', bytes: IFC.length, label: 'House', discipline: 'architecture' } })).json() as { versionId: string };
      const address = `/api/local/linked-models/upload/${started.versionId}`;
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      let sentHalf!: () => void;
      const halfSent = new Promise<void>((r) => { sentHalf = r; });
      const slow = new ReadableStream<Uint8Array>({
        async start(c) {
          c.enqueue(new Uint8Array(IFC.subarray(0, 10)));
          sentHalf();
          await held;
          c.enqueue(new Uint8Array(IFC.subarray(10)));
          c.close();
        },
      });
      const first = s.get(address, { method: 'PUT', body: slow, duplex: 'half' } as RequestInit);
      await halfSent;
      await new Promise((r) => setTimeout(r, 50));
      const second = await s.get(address, { method: 'PUT', body: IFC });
      expect(second.status).toBe(409);
      release();
      expect((await first).status).toBe(200);
      await s.demo.linkedModels.convert!({ projectId, versionId: started.versionId });
      await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'ready');
    } finally { await s.close(); }
  });

  it("answers in words when the file can't be written, keeps nothing half-made, and carries on", async () => {
    const s = await serve(dir, fakeConverter());
    try {
      expect((await list(s.demo)).references).toEqual([]);
      await chmod(path.join(dir, 'files'), 0o500);
      const failed = await link(s.demo, IFC);
      expect(failed.uploadError).toMatch(/couldn't be saved on this computer/);
      await chmod(path.join(dir, 'files'), 0o700);
      expect((await list(s.demo)).references).toEqual([]);
      expect(await files(dir)).toEqual([]);
      await link(s.demo, IFC);
      await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'ready');
    } finally {
      await chmod(path.join(dir, 'files'), 0o700);
      await s.close();
    }
  });

  it('clears what a stopped server left: half-written files and uploads that never arrived', async () => {
    let s = await serve(dir, fakeConverter());
    const ports = s.demo.linkedModels;
    await ports.startUpload!({ projectId, request: { fileName: 'Never.ifc', bytes: IFC.length, label: 'Never', discipline: 'architecture' } });
    expect((await list(s.demo)).references).toHaveLength(1);
    await s.close();
    await writeFile(path.join(dir, 'files', '0b0e1c9e-4a8e-4f61-9f0a-2d7c5f1e3b11.part'), 'half');
    await writeFile(path.join(dir, 'files', `${IFC_SHA}.frag.part`), 'half');
    s = await serve(dir, fakeConverter());
    try {
      expect((await list(s.demo)).references).toEqual([]);
      expect(await files(dir)).toEqual([]);
      await link(s.demo, IFC);
      await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'ready');
    } finally { await s.close(); }
  });

  it('drops only the incomplete replacement after a declared length mismatch', async () => {
    const s = await serve(dir, fakeConverter());
    try {
      const { started } = await link(s.demo, IFC);
      await s.store.idle();
      const replacement = await s.demo.linkedModels.startUpload!({ projectId, request: {
        referenceId: started.referenceId, fileName: 'Short.ifc', bytes: IFC.length + 1, label: 'House', discipline: 'architecture',
      } });
      const { sourcePath } = await replacement.json() as { sourcePath: string };
      expect((await s.get(`/api/local/linked-models/${sourcePath}`, { method: 'PUT', body: IFC })).status).toBe(413);
      const [house] = (await list(s.demo)).references;
      expect(house?.versions.map((v) => v.id)).toEqual([started.versionId]);
      expect(house?.currentVersionId).toBe(started.versionId);
    } finally { await s.close(); }
  });

  it('keeps a working link in place when moving or unlinking cannot be saved', async () => {
    const s = await serve(dir, fakeConverter());
    try {
      const { started } = await link(s.demo, IFC);
      await s.store.idle();
      const referenceId = started.referenceId;
      const before = await s.demo.sessionReferences(projectId);
      expect(before).toHaveLength(1);
      await chmod(dir, 0o500);
      const move = await s.store.update({ projectId, referenceId, patch: { adjustment: { x: 9, y: 0, z: 0, rotationDeg: 90 } } });
      expect(move.status).toBe(500);
      expect(await s.demo.sessionReferences(projectId)).toEqual(before);
      expect((await s.store.unlink(projectId, referenceId)).status).toBe(500);
      expect(await s.demo.sessionReferences(projectId)).toEqual(before);
      await chmod(dir, 0o700);
      expect((await s.store.unlink(projectId, referenceId)).status).toBe(200);
    } finally {
      await chmod(dir, 0o700);
      await s.close();
    }
  });

  it('refuses late bytes after unlinking an upload that never began', async () => {
    const s = await serve(dir, fakeConverter());
    try {
      const started = await s.demo.linkedModels.startUpload!({ projectId, request: { fileName: 'Late.ifc', bytes: IFC.length, label: 'Late', discipline: 'architecture' } });
      const { referenceId, sourcePath } = await started.json() as { referenceId: string; sourcePath: string };
      expect((await s.demo.linkedModels.unlink({ projectId, referenceId })).ok).toBe(true);
      expect((await s.get(`/api/local/linked-models/${sourcePath}`, { method: 'PUT', body: IFC })).status).toBe(409);
      expect(await files(dir)).toEqual([]);
    } finally { await s.close(); }
  });

  it('does not replace a damaged stored link list with an empty project', async () => {
    await mkdir(path.join(dir, 'files'));
    await writeFile(path.join(dir, 'files', 'unrelated.part'), 'keep');
    await writeFile(path.join(dir, 'linked-models.json'), '{');
    const s = await serve(dir, fakeConverter());
    try {
      expect(await s.store.available()).toBe(false);
      expect(await files(dir)).toEqual(['unrelated.part']);
      expect((await s.demo.linkedModels.list({ projectId }, {})).status).toBe(503);
    } finally { await s.close(); }
  });

  it('takes no second file once the first has arrived, and keeps the first', async () => {
    const s = await serve(dir, fakeConverter());
    try {
      const started = await (await s.demo.linkedModels.startUpload!({ projectId, request: { fileName: 'House.ifc', bytes: IFC.length, label: 'House', discipline: 'architecture' } })).json() as { versionId: string };
      const address = `/api/local/linked-models/upload/${started.versionId}`;
      expect((await s.get(address, { method: 'PUT', body: IFC })).status).toBe(200);
      const other = Buffer.from('A'.repeat(IFC.length));
      expect((await s.get(address, { method: 'PUT', body: other })).status).toBe(409);
      await s.demo.linkedModels.convert!({ projectId, versionId: started.versionId });
      await waitFor(() => list(s.demo), (l) => l.references[0]?.versions[0]?.status === 'ready');
      expect(await files(dir)).toEqual([`${IFC_SHA}.frag`, `${IFC_SHA}.ifc`]);
    } finally { await s.close(); }
  });

  it('lets a person clear an upload whose file never came, and takes back a link it could not save', async () => {
    const s = await serve(dir, fakeConverter(), 0);
    try {
      const started = await (await s.demo.linkedModels.startUpload!({ projectId, request: { fileName: 'Never.ifc', bytes: IFC.length, label: 'Never', discipline: 'architecture' } })).json() as { referenceId: string; versionId: string };
      const waiting = await list(s.demo);
      // Offered Upload again (or Unlink), not left waiting with no way out.
      expect(waiting.references[0]!.versions[0]).toMatchObject({ status: 'abandoned', error: expect.stringMatching(/didn't finish/) });
      expect((await s.get(`/api/local/linked-models/upload/${started.versionId}`, { method: 'PUT', body: IFC })).status).toBe(409);
      expect((await s.demo.linkedModels.unlink({ projectId, referenceId: started.referenceId })).ok).toBe(true);
      expect((await list(s.demo)).references).toEqual([]);

      await chmod(dir, 0o500);
      const refused = await s.demo.linkedModels.startUpload!({ projectId, request: { fileName: 'House.ifc', bytes: IFC.length, label: 'House', discipline: 'architecture' } });
      await chmod(dir, 0o700);
      expect(refused.status).toBe(500);
      expect(((await refused.json()) as { error: string }).error).toMatch(/couldn't be saved/);
      expect((await list(s.demo)).references).toEqual([]);
    } finally {
      await chmod(dir, 0o700);
      await s.close();
    }
  });

  it("turns linking off, without stopping the server, when its folder can't be set up", async () => {
    const locked = path.join(dir, 'locked');
    await mkdir(locked);
    await chmod(locked, 0o500);
    try {
      const s = await serve(path.join(locked, 'links'), fakeConverter());
      try {
        expect(await s.store.available()).toBe(false);
        const answer = await s.get('/api/local/linked-models/list?projectId=local-demo');
        expect(answer.status).toBe(503);
        expect(((await answer.json()) as { error: string }).error).toMatch(/off on this local server/);
      } finally { await s.close(); }
    } finally { await chmod(locked, 0o700); }
  });

  it('reads the header like an IFC file, with or without a byte-order mark', () => {
    expect(looksLikeIfc(Buffer.from('﻿  ISO-10303-21;'))).toBe(true);
    expect(looksLikeIfc(Buffer.from('PK\u0003\u0004'))).toBe(false);
  });

  it('converts a real IFC file to Fragments in its own process', async () => {
    const ifc = exportIfc({ model: syntheticModel(), project: { id: PROJECT_ID, name: 'Synthetic' }, timeStamp: TIME_STAMP }).text;
    const ifcPath = path.join(dir, 'model.ifc');
    const fragPath = path.join(dir, 'model.frag');
    await writeFile(ifcPath, ifc);
    const { fragBytes } = await childProcessConverter({ ifcPath, fragPath }).result;
    expect(fragBytes).toBeGreaterThan(0);
    expect(existsSync(fragPath)).toBe(true);
    await writeFile(path.join(dir, 'broken.ifc'), 'ISO-10303-21;\nDATA;\n#1=IFCWALL((((;\n');
    await expect(childProcessConverter({ ifcPath: path.join(dir, 'broken.ifc'), fragPath: path.join(dir, 'broken.frag') }).result).rejects.toThrow(/couldn't be read as an IFC model/);
  }, 120_000);
});
