// SPDX-License-Identifier: Apache-2.0
import type { SiteContextProviderBundle } from "@permitzip/bim-kernel";

/** A running host. `headers` signs the request in where the host asks for it. */
export interface SiteContextHost {
  readonly origin: string;
  readonly headers?: Readonly<Record<string, string>>;
  close(): Promise<void>;
}

type Upstream = (url: string, init: RequestInit | undefined) => Promise<Response>;
type Point = { latitude: number; longitude: number };

const SITE = { latitudeDeg: 43, longitudeDeg: -80, radiusM: 300 };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const isTerrain = (url: string) => url.includes("open-elevation");
const isBuildings = (url: string) => url.includes("overpass");

/** Two outer half-rings and a hole, plus one closed way: the shapes OpenStreetMap sends for buildings. */
const OSM = {
  elements: [
    ...[[43, -80], [43, -79.999], [43.001, -79.999], [43.001, -80], [43.0004, -79.9996], [43.0004, -79.9994], [43.0006, -79.9994]]
      .map(([lat, lon], i) => ({ type: "node", id: i + 1, lat, lon })),
    { type: "way", id: 10, nodes: [1, 2, 3] },
    { type: "way", id: 11, nodes: [1, 4, 3] },
    { type: "way", id: 12, nodes: [5, 6, 7, 5] },
    { type: "way", id: 13, nodes: [1, 2, 3, 4, 1], tags: { building: "yes", height: "9" } },
    { type: "way", id: 14, nodes: [1, 2, 3, 4, 1], tags: { building: "no" } },
    {
      type: "relation", id: 20, tags: { building: "office" },
      members: [{ type: "way", ref: 10, role: "outer" }, { type: "way", ref: 11, role: "outer" }, { type: "way", ref: 12, role: "inner" }],
    },
  ],
};

function pointsOf(init: RequestInit | undefined): Point[] {
  return (JSON.parse(String(init?.body)) as { locations: Point[] }).locations;
}

function elevations(init: RequestInit | undefined, reading: object = { elevation: 100, dataset: "srtm-250m" }): Response {
  return Response.json({ results: pointsOf(init).map((point) => ({ ...point, ...reading })) });
}

const live: Upstream = async (url, init) => {
  if (isTerrain(url)) return elevations(init);
  if (isBuildings(url)) return Response.json(OSM);
  return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
};

/**
 * What every host's `POST /api/site-context` does, checked over HTTP. Each host
 * calls this from its own tests, so the hosts cannot drift apart. `start` opens
 * the host the way it runs, and may start it more than once.
 */
export function describeSiteContext(name: string, start: () => Promise<SiteContextHost>): void {
  describe(`${name}: POST /api/site-context`, () => {
    const realFetch = globalThis.fetch;
    const savedLive = process.env.BIM_LIVE_SITE_CONTEXT;
    const calls: string[] = [];
    let upstream: Upstream = live;
    let host: SiteContextHost;

    async function open(mode: "live" | "offline"): Promise<void> {
      if (mode === "live") process.env.BIM_LIVE_SITE_CONTEXT = "1";
      else delete process.env.BIM_LIVE_SITE_CONTEXT;
      // Loopback is the host under test. Everything else is a map provider.
      globalThis.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (new URL(url).hostname === "127.0.0.1") return realFetch(input, init);
        calls.push(url);
        return upstream(url, init);
      };
      host = await start();
    }

    async function close(): Promise<void> {
      await host.close();
      globalThis.fetch = realFetch;
      if (savedLive === undefined) delete process.env.BIM_LIVE_SITE_CONTEXT;
      else process.env.BIM_LIVE_SITE_CONTEXT = savedLive;
    }

    function send(body: string, method = "POST"): Promise<Response> {
      return realFetch(`${host.origin}/api/site-context`, {
        method, headers: { "content-type": "application/json", ...host.headers }, ...(method === "POST" ? { body } : {}),
      });
    }

    async function ask(layers?: readonly string[]): Promise<SiteContextProviderBundle> {
      const response = await send(JSON.stringify({ ...SITE, ...(layers ? { layers } : {}) }));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      return await response.json() as SiteContextProviderBundle;
    }

    beforeEach(() => {
      calls.length = 0;
      upstream = live;
    });

    describe("offline, the default", () => {
      beforeAll(() => open("offline"));
      afterAll(close);

      it("answers with simulated data marked preview only and contacts nobody", async () => {
        const bundle = await ask();
        expect(bundle).toMatchObject({ previewOnly: true, provider: "local-synthetic" });
        expect(bundle.demGrid?.elevationsM).toHaveLength(169);
        expect(bundle.buildingsGeoJson).toBeDefined();
        expect(bundle.imagery).toBeDefined();
        expect(calls).toEqual([]);
      });

      it("returns only the requested layers", async () => {
        const bundle = await ask(["imagery"]);
        expect(bundle.imagery).toBeDefined();
        expect(bundle.demGrid).toBeUndefined();
        expect(bundle.buildingsGeoJson).toBeUndefined();
      });

      it.each([
        ["latitudeDeg", { latitudeDeg: 91 }],
        ["longitudeDeg", { longitudeDeg: "-80" }],
        ["radiusM", { radiusM: 25_001 }],
        ["elevationMm", { elevationMm: null }],
        ["layers", { layers: [] }],
        ["layers", { layers: ["roads"] }],
      ])("refuses a bad %s by name", async (field, change) => {
        const response = await send(JSON.stringify({ ...SITE, ...change }));
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: expect.stringContaining(field) });
      });

      it("refuses broken JSON, a body over 64 KB and any method but POST", async () => {
        expect((await send("{")).status).toBe(400);
        expect((await send(JSON.stringify({ ...SITE, pad: "x".repeat(65 * 1024) }))).status).toBe(400);
        expect((await send("", "GET")).status).toBe(405);
      });
    });

    describe("live", () => {
      beforeAll(() => open("live"));
      afterAll(close);

      it("returns every live layer with its source and allows an import", async () => {
        const bundle = await ask();
        expect(bundle).toMatchObject({
          previewOnly: false,
          provider: "osm-overpass+open-elevation+esri-world-imagery",
          demCoverage: { requested: 49, received: 49, batches: 2, status: "complete" },
          demGrid: { cols: 7, rows: 7, demSource: { kind: "live", provider: "Open-Elevation SRTM" } },
          imagery: { uri: `data:image/jpeg;base64,${Buffer.from(JPEG).toString("base64")}` },
        });
        expect(bundle.attribution).toContain("OpenStreetMap contributors");
        expect(bundle.attribution).toContain("not a survey");
      });

      it("stitches building outlines from separate ways and keeps their holes", async () => {
        const { buildingsGeoJson } = await ask(["buildings"]);
        const { features } = buildingsGeoJson as { features: { id: string; geometry: { coordinates: number[][][] } }[] };
        expect(features.map(({ id }) => id)).toEqual(["way/13", "relation/20"]);
        const rings = features[1]?.geometry.coordinates ?? [];
        expect(rings.map((ring) => ring.length)).toEqual([5, 4]);
        for (const ring of rings) expect(ring.at(-1)).toEqual(ring[0]);
      });

      it.each<[string, Upstream]>([
        ["the provider fails", async () => new Response(null, { status: 503 })],
        ["the request throws", async () => { throw new Error("offline"); }],
        ["one of the two batches is short", async (_, init) => pointsOf(init).length === 25 ? elevations(init) : Response.json({ results: [] })],
        ["zero could mean missing ground", async (_, init) => elevations(init, { elevation: 0 })],
        ["readings come from another dataset", async (_, init) => elevations(init, { elevation: 37, dataset: "other" })],
      ])("never makes up terrain when %s", async (_, terrain) => {
        upstream = (url, init) => (isTerrain(url) ? terrain : live)(url, init);
        const bundle = await ask();
        expect(bundle.demGrid).toBeUndefined();
        expect(bundle.demCoverage?.status).not.toBe("complete");
        expect(bundle.previewOnly).toBe(true);
        expect(bundle.attribution).toContain("Terrain withheld");
        // The layers that did arrive are still real.
        expect(bundle.provider).toBe("osm-overpass+esri-world-imagery");
      });

      it("withholds the grid when a single land sample is a numeric NoData sentinel", async () => {
        upstream = async (_, init) => Response.json({
          results: pointsOf(init).map(point => ({
            ...point, dataset: "srtm-250m",
            elevation: point.latitude === SITE.latitudeDeg && point.longitude === SITE.longitudeDeg ? -32768 : 100,
          })).reverse(),
        });
        const bundle = await ask(["terrain"]);
        expect(bundle.demCoverage).toMatchObject({ received: 48, requested: 49, status: "partial" });
        expect(bundle.previewOnly).toBe(true);
        expect(bundle.demGrid).toBeUndefined();
      });

      it("stops at a refused quota and says so", async () => {
        upstream = async () => new Response(null, { status: 429 });
        const bundle = await ask(["terrain"]);
        expect(bundle).toMatchObject({ previewOnly: true, demCoverage: { attempted: 25, batches: 1, status: "quota" } });
        expect(bundle.demGrid).toBeUndefined();
        expect(calls).toHaveLength(1);
      });

      it("fills missing buildings and imagery with simulated ones, marked preview only", async () => {
        upstream = async (url, init) => isTerrain(url) ? elevations(init) : new Response(null, { status: 503 });
        const bundle = await ask();
        expect(bundle).toMatchObject({ previewOnly: true, provider: "open-elevation+local-synthetic", demCoverage: { status: "complete" } });
        expect(bundle.attribution).toContain("synthetic fallback");
        expect(bundle.buildingsGeoJson).toBeDefined();
        expect(bundle.imagery).toBeDefined();
      });

      it("answers after six seconds even if every provider stops halfway through its reply", async () => {
        const signals: (AbortSignal | null | undefined)[] = [];
        let started = () => {};
        const allStarted = new Promise<void>((resolve) => { started = resolve; });
        upstream = async (_, init) => {
          signals.push(init?.signal);
          if (signals.length === 3) started();
          const never = () => new Promise<never>(() => {});
          return { ok: true, status: 200, headers: new Headers({ "content-type": "image/jpeg" }), json: never, arrayBuffer: never } as unknown as Response;
        };
        jest.useFakeTimers({ doNotFake: ["Date", "nextTick", "setImmediate", "clearImmediate", "queueMicrotask", "performance"] });
        try {
          const answer = ask();
          await allStarted;
          await jest.advanceTimersByTimeAsync(5_999);
          expect(signals.map((signal) => signal?.aborted)).toEqual([false, false, false]);
          await jest.advanceTimersByTimeAsync(1);
          expect(signals.map((signal) => signal?.aborted)).toEqual([true, true, true]);
          const bundle = await answer;
          expect(bundle).toMatchObject({ previewOnly: true, demCoverage: { status: "timeout" } });
          expect(bundle.demGrid).toBeUndefined();
        } finally {
          jest.useRealTimers();
        }
      });
    });
  });
}
