/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { SiteContextProviderBundle } from "@permitzip/bim-kernel";
import { createSiteContextHandler, fetchSiteDem } from "../src/index";

const origin = { latitudeDeg: 43, longitudeDeg: -80 };
type Location = { latitude: number; longitude: number };
function batch(init?: RequestInit): Location[] {
  const body = JSON.parse(String(init?.body));
  expect(body.dataset).toBe("srtm-250m");
  expect(init?.method).toBe("POST");
  return body.locations;
}
function answer(points: Location[], base = 0) {
  return Response.json({ results: points.map((p, i) => ({ ...p, elevation: base + i, dataset: "srtm-250m" })) });
}

async function request(fetchImpl: typeof fetch, layers = ["terrain"], liveEnabled = true) {
  const body = JSON.stringify({ ...origin, radiusM: 25000, layers });
  const req = Object.assign(Readable.from([Buffer.from(body)]), {
    url: "/api/site-context", headers: {}, method: "POST",
  }) as unknown as IncomingMessage;
  let result: SiteContextProviderBundle | undefined;
  const res = { writeHead: jest.fn(), end: (raw: string) => { result = JSON.parse(raw); } };
  await createSiteContextHandler({ liveEnabled, fetchImpl })(req, res as unknown as ServerResponse);
  expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
  return result!;
}

it.each([[120, 7], [750, 7], [751, 7], [2000, 7], [25000, 7]])("sizes radius %i with a centred %i grid", async (radius, dim) => {
  const sent: Location[] = [];
  const sizes: number[] = [];
  const result = await fetchSiteDem(async (_, init) => {
    const points = batch(init);
    const response = answer(points, sent.length);
    sent.push(...points);
    sizes.push(points.length);
    return response;
  }, origin, radius);
  expect(result.demCoverage).toMatchObject({ dimension: dim, requested: dim ** 2, received: dim ** 2, status: "complete" });
  expect(result.demGrid?.elevationsM).toEqual(Array.from({ length: dim ** 2 }, (_, i) => i));
  expect(Math.max(...sizes)).toBeLessThanOrEqual(25);
  expect(sent[0]!.latitude).toBeGreaterThan(sent.at(-1)!.latitude);
  expect(sent[0]!.longitude).toBeLessThan(sent[1]!.longitude);
  expect(sent[Math.floor(sent.length / 2)]).toEqual({ latitude: 43, longitude: -80 });
  if (radius === 25000) expect(sizes).toEqual([25, 24]);
});

it("accepts legacy Open-Elevation coordinates without dataset and restores input order", async () => {
  let index = 0;
  const bundle = await request(async (_, init) => Response.json({
    results: batch(init).map(point => ({ ...point, elevation: -(++index) })).reverse(),
  }));
  expect(bundle.demCoverage).toMatchObject({ received: 49, status: "complete" });
  expect(bundle.demGrid?.elevationsM).toEqual(Array.from({ length: 49 }, (_, i) => -i - 1));
});

it.each([
  { elevation: 0 }, { elevation: 0, dataset: null }, { elevation: 37, dataset: "other" },
  { elevation: -9999 }, { elevation: 65535, dataset: "srtm-250m" },
])(
  "withholds ambiguous or incorrect readings %j", async reading => {
    const bundle = await request(async (_, init) => Response.json({
      results: batch(init).map(point => ({ ...point, ...reading })),
    }));
    expect(bundle.demCoverage).toMatchObject({ received: 0, status: "unavailable" });
    expect(bundle.demGrid).toBeUndefined();
    expect(bundle.previewOnly).toBe(true);
  },
);

it("publishes source, nominal sample spacing, true zero and complete coverage", async () => {
  const bundle = await request(async (_, init) => answer(batch(init)));
  expect(bundle.demGrid?.elevationsM[0]).toBe(0);
  expect(bundle.demGrid?.demSource).toMatchObject({ resolutionM: 250, spacingM: 50000 / 6, kind: "live" });
  expect(bundle.attribution).toContain("49/49 valid");
  expect(bundle.previewOnly).toBe(false);
  expect(bundle.attribution).toContain("SRTM ≈250 m, approximate, not survey");
});

it("never fills a failed batch, short response, null dataset or misplaced sample with synthetic ground", async () => {
  let i = 0;
  const bundle = await request(async (_, init) => {
    const points = batch(init);
    if (++i === 2) throw Error("provider unavailable");
    if (i === 1) {
      const rows = await answer(points.slice(1)).json();
      rows.results[0].dataset = null;
      rows.results[1].latitude += 1;
      rows.results[2] = rows.results[3];
      return Response.json(rows);
    }
    return answer(points);
  });
  expect(bundle.demCoverage).toMatchObject({ requested: 49, received: 21, batches: 2, status: "partial" });
  expect(bundle.attribution).toContain("21/49 valid");
  expect(bundle.demGrid).toBeUndefined();
  expect(bundle.previewOnly).toBe(true);
});

it("stops on exhausted quota and does not allow a mixed response to import", async () => {
  const result = await request(async (url) => String(url).includes("overpass")
    ? Response.json({ elements: [] }) : new Response(null, { status: 429 }), ["buildings", "terrain"]);
  expect(result.demCoverage).toMatchObject({ attempted: 25, received: 0, batches: 1, status: "quota" });
  expect(result.attribution).toContain("HTTP 429");
  expect(result.buildingsGeoJson).toBeDefined();
  expect(result.previewOnly).toBe(true);
  expect(result.demGrid).toBeUndefined();
});

it("includes the entire response body and all batches in one six-second deadline", async () => {
  jest.useFakeTimers();
  try {
    let signal: AbortSignal | null | undefined;
    let calls = 0;
    const result = fetchSiteDem(async (_, init) => {
      signal = init?.signal;
      if (++calls === 1) {
        await new Promise(resolve => setTimeout(resolve, 4500));
        return answer(batch(init));
      }
      return { ok: true, json: () => new Promise(() => {}) } as Response;
    }, origin, 25000);
    await jest.advanceTimersByTimeAsync(5999);
    expect(signal?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect((await result).demCoverage).toMatchObject({ batches: 2, attempted: 49, received: 25, status: "timeout" });
    expect((await result).demGrid).toBeUndefined();
  } finally { jest.useRealTimers(); }
});

it("does not contact any service for offline or unselected terrain", async () => {
  const fetchImpl = jest.fn(async () => Response.json({ elements: [] }));
  expect((await request(fetchImpl, ["terrain"], false)).demGrid?.cols).toBe(13);
  expect(fetchImpl).not.toHaveBeenCalled();
  expect((await request(fetchImpl, ["buildings"])).demCoverage).toBeUndefined();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it("keeps the valid first batch on a later quota refusal and never publishes a grid", async () => {
  let i = 0;
  const bundle = await request(async (_, init) => ++i === 1 ? answer(batch(init)) : new Response(null, { status: 429 }));
  expect(bundle.demCoverage).toMatchObject({ requested: 49, attempted: 49, received: 25, status: "quota" });
  expect(bundle.demGrid).toBeUndefined();
  expect(bundle.previewOnly).toBe(true);
});

it.each([[50, 7], [120, 9], [300, 21], [900, 61], [25000, 61]])("uses the injected source at %i m", async (radius, dim) => {
  const fetchImpl = jest.fn();
  const bundle = await fetchSiteDem(fetchImpl, origin, radius, {
    id: "local", provider: "Local fixture", surface: "DTM", resolutionM: 30, maxDimension: 61,
    batchSize: 512, notice: "Synthetic",
    async read({ locations, accept }) { locations.forEach((_, i) => accept(i, i)); },
  });
  expect(bundle.demCoverage).toMatchObject({ requested: dim ** 2, received: dim ** 2, spacingM: 2 * radius / (dim - 1) });
  expect(bundle.demGrid?.cols).toBe(dim);
  expect(fetchImpl).not.toHaveBeenCalled();
});

it.each([null, "text", 7, [], {}, { results: null }, { results: {} }])("reads no elevations from a reply of %j", async (reply) => {
  const { demCoverage } = await fetchSiteDem(async () => Response.json(reply), origin, 120);
  expect(demCoverage).toMatchObject({ received: 0 });
});

it("skips malformed elevations and keeps the valid ones beside them", async () => {
  const { demCoverage } = await fetchSiteDem(async (_, init) => {
    const good = batch(init).map((point) => ({ ...point, elevation: 5, dataset: "srtm-250m" }));
    const [a, b, c] = good;
    const malformed = [null, "text", { ...a, elevation: "5" }, { ...b, latitude: String(b?.latitude) }, { ...c, dataset: null }];
    return Response.json({ results: [...malformed, ...good.slice(malformed.length)] });
  }, origin, 120);
  // Two batches, each with five malformed entries.
  expect(demCoverage).toMatchObject({ requested: 49, received: 39 });
});
