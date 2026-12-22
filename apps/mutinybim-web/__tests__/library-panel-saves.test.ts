/**
 * @jest-environment jsdom
 *
 * The editor's Library panel saves to two servers: the hosted store and the dev
 * server's copy of it. This drives the real panel against both, so a request or
 * an answer that only one of them understands fails here.
 */
// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PackSet } from "@permitzip/bim-kernel/packs";
import { memoryObjectStore } from "@permitzip/bim-object-store/memory";
import { createLocalLibraryHandler } from "../../../packages/bim-devserver/src/local-library";
import { AssetLibraryPanel } from "../../../packages/bim-editor/src/editor/architecture/AssetLibraryPanel";
import { createInMemoryLibraryAssetRepository, createLibraryAssetStore } from "../src/library-asset-store";

type Row = Record<string, unknown>;
type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<unknown>;

let dir: string;
let server: Server;
let port: number;
let posts: { route: string; body: string }[];
const realFetch = globalThis.fetch;
// These cases exercise server definitions, independent of installed catalogues.
const packSet = PackSet.create([]);

/** jsdom has no fetch of its own, so send the panel's requests over a real connection. */
const send = (url: string, init: RequestInit = {}) => new Promise<{ ok: boolean; status: number; text: () => Promise<string>; json: () => Promise<unknown> }>((resolve, reject) => {
  const body = typeof init.body === "string" ? init.body : init.body ? Buffer.from(init.body as Uint8Array) : "";
  if (init.method === "POST") posts.push({ route: url.split("/").at(-1)!, body: typeof body === "string" ? body : "" });
  // jsdom rendering can outlast the keep-alive window. Give each HTTP request its own socket.
  const req = request({ agent: false, port, host: "127.0.0.1", path: url, method: init.method ?? "GET", headers: init.headers as Record<string, string> }, (res) => {
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    res.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const status = res.statusCode ?? 0;
      resolve({ ok: status < 300, status, text: async () => text, json: async () => JSON.parse(text) as unknown });
    });
  });
  req.on("error", reject);
  req.end(body);
});

const panelFetch = jest.fn(send);

const read = async (kind: "materials" | "assets"): Promise<Row[]> =>
  ((await (await send(`/api/library/${kind}`)).json()) as Record<string, Row[]>)[kind]!;

function hosted(writable = true): Handler {
  const library = createLibraryAssetStore({ store: memoryObjectStore(), repo: createInMemoryLibraryAssetRepository() });
  return (req, res) => library.handleNodeRequest(req, res, { actorUserId: "sample-user", authorizeWrite: async () => writable ? { ok: true } : { ok: false, status: 403, error: "Only library editors can save." } });
}
function devServer(): Handler {
  const handle = createLocalLibraryHandler(dir);
  return (req, res) => handle(req, res, new URL(req.url ?? "/", "http://localhost"));
}

async function start(handler: Handler) {
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
}

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "library-panel-"));
  posts = [];
  panelFetch.mockClear();
  Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: panelFetch });
});

afterEach(async () => {
  cleanup();
  Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: realFetch });
  await new Promise((done) => server.close(done));
  await rm(dir, { recursive: true, force: true });
});

/** Wait for the panel's own HTTP replies, not a second pair of list requests. */
async function flushPanelRequests() {
  // A GLB upload starts a second request for the definition after the blob reply.
  let seen = 0;
  while (seen < panelFetch.mock.results.length) {
    const pending = panelFetch.mock.results.slice(seen);
    seen += pending.length;
    await act(async () => { await Promise.all(pending.map((result) => result.value)); });
  }
}

async function open(tab: "materials" | "assets") {
  render(createElement(AssetLibraryPanel, { activeTab: tab, packSet }));
  await flushPanelRequests();
}

async function addMaterial(name: string) {
  fireEvent.click(screen.getByTestId("asset-library-new-material-btn"));
  fireEvent.change(screen.getByTestId("material-author-name"), { target: { value: name } });
  fireEvent.change(screen.getByTestId("material-author-tags"), { target: { value: "casework, oak" } });
  fireEvent.click(screen.getByTestId("material-author-submit"));
  await flushPanelRequests();
  await waitFor(() => expect(screen.queryByTestId("material-author-dialog")).toBeNull());
}

async function addAsset(name: string) {
  fireEvent.click(screen.getByTestId("asset-library-upload-glb-toggle"));
  const bytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
  const file = new File([bytes], "stool.glb");
  // jsdom lacks the browser File.arrayBuffer method.
  file.arrayBuffer ??= async () => bytes.buffer;
  await act(async () => { fireEvent.change(screen.getByTestId("glb-upload-input"), { target: { files: [file] } }); });
  await screen.findByTestId("glb-upload-staged-file");
  fireEvent.change(screen.getByTestId("glb-upload-name"), { target: { value: name } });
  fireEvent.click(screen.getByTestId("glb-upload-submit"));
  await flushPanelRequests();
  await waitFor(() => expect(screen.queryByTestId("glb-upload-section")).toBeNull());
}

it("lists a material the hosted store already holds without crashing the Materials tab", async () => {
  await start(hosted());
  await send("/api/library/materials", { method: "POST", body: JSON.stringify({ name: "Reclaimed Oak", baseColor: "#8b5a2b" }) });
  await open("materials");
  expect(await screen.findByText("Reclaimed Oak")).toBeInTheDocument();
  expect(screen.getByText("#8B5A2B")).toBeInTheDocument();
});

it("keeps a refused material editable without adding a card that disappears after reload", async () => {
  await start(hosted(false));
  await open("materials");
  fireEvent.click(screen.getByTestId("asset-library-new-material-btn"));
  fireEvent.change(screen.getByTestId("material-author-name"), { target: { value: "Pending Oak" } });
  fireEvent.click(screen.getByTestId("material-author-submit"));
  await flushPanelRequests();
  expect(await screen.findByTestId("material-author-error")).toHaveTextContent("Only library editors can save.");
  expect(screen.getByTestId("material-author-name")).toHaveValue("Pending Oak");
  expect(screen.queryByTestId("material-card-custom.pending_oak")).toBeNull();
  expect(await read("materials")).toEqual([]);
});

describe.each([["the hosted store", hosted], ["the dev server", devServer]] as const)("the Library panel on %s", (_, handler) => {
  beforeEach(() => start(handler()));

  it.each(["materials", "assets"] as const)("saves one of the %s, reads the same definition back and shows it after a reload", async (tab) => {
    await open(tab);
    await (tab === "materials" ? addMaterial("Reclaimed Oak") : addAsset("Drafting Stool"));
    const name = tab === "materials" ? "Reclaimed Oak" : "Drafting Stool";

    const sent = JSON.parse(posts.find((p) => p.route === tab)!.body) as Record<string, Row> & { blobSha256?: string };
    const { id, ...definition } = sent[tab === "materials" ? "material" : "asset"]!;
    expect(id).toBe(tab === "materials" ? "custom.reclaimed_oak" : "custom.drafting_stool");
    const rows = await read(tab);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject(definition);
    if (tab === "materials") expect(rows[0]).toMatchObject({ license: "CC0-1.0", tags: ["casework", "oak"] });
    const card = (tab === "materials" ? "material-card-" : "asset-card-") + String(rows[0]!.id);
    expect(screen.getByTestId(card)).toBeInTheDocument();
    if (tab === "assets") {
      expect(sent.blobSha256).toMatch(/^[0-9a-f]{64}$/);
      expect((await send(definition.uri as string)).status).toBe(200);
    }

    cleanup();
    await open(tab);
    expect(await screen.findAllByText(name)).toHaveLength(1);
    expect(screen.getByTestId(card)).toBeInTheDocument();
  });

  it("keeps one row when the same save arrives again", async () => {
    await open("materials");
    await addMaterial("Reclaimed Oak");
    await send("/api/library/materials", { method: "POST", body: posts[0]!.body });
    expect(await read("materials")).toHaveLength(1);
  });
});
