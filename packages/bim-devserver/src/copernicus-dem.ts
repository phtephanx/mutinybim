// SPDX-License-Identifier: Apache-2.0
// Only the AWS GLO-30 Public single-band, PixelIsPoint, Float32 COG layout.
// https://registry.opendata.aws/copernicus-dem/ • no user-supplied URLs.
import { inflateSync } from "node:zlib";
import { isLandElevationM, type DemSource } from "@permitzip/bim-site-context";

// Copernicus WorldDEM-30 licence, articles 4 and 6. Data retain their own terms.
export const COPERNICUS_NOTICE = "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. " +
  "The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30";

const HEADER = 16384;
const SIDE = 1024;
const BLOCK = SIDE * SIDE * 4;

function requireLayout(ok: boolean): asserts ok {
  if (!ok) throw new Error("Missing or unsupported GLO-30 range");
}

async function range(fetchImpl: typeof fetch, url: string, signal: AbortSignal, start: number, size: number, etag?: string) {
  const end = start + size - 1;
  const response = await fetchImpl(url, { signal, redirect: "error",
    headers: { Range: `bytes=${start}-${end}`, ...(etag ? { "If-Match": etag } : {}) } });
  const tag = response.headers.get("etag");
  if (response.status !== 206 || !tag || (etag && tag !== etag) ||
      !response.headers.get("content-range")?.startsWith(`bytes ${start}-${end}/`) ||
      Number(response.headers.get("content-length")) !== size) {
    await response.body?.cancel();
    throw new Error("GLO-30 range unavailable");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  requireLayout(bytes.length === size && !signal.aborted);
  return { bytes, tag };
}

function directory(header: Buffer, west: number, south: number) {
  requireLayout(header.readUInt32LE(0) === 0x002a4949);
  const first = header.readUInt32LE(4);
  const count = header.readUInt16LE(first);
  requireLayout(count <= 64);
  const tags = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const at = first + 2 + i * 12;
    const tag = header.readUInt16LE(at), type = header.readUInt16LE(at + 2), n = header.readUInt32LE(at + 4);
    // GDAL_NODATA is an ASCII tag. Reject it before skipping nonnumeric fields.
    requireLayout(tag !== 42113);
    if (type !== 3 && type !== 4 && type !== 12) continue;
    requireLayout(n <= 128);
    const step = type === 3 ? 2 : type === 4 ? 4 : 8;
    const base = n * step <= 4 ? at + 8 : header.readUInt32LE(at + 8);
    tags.set(tag, Array.from({ length: n }, (_, j) => {
      const p = base + step * j;
      return step === 8 ? header.readDoubleLE(p) : header.readUIntLE(p, step);
    }));
  }
  const field = (tag: number, i = 0) => tags.get(tag)?.[i] ?? NaN;
  const width = field(256), height = field(257);
  requireLayout(width > 0 && width <= 3600 && height === 3600 && field(258) === 32 &&
    field(259) === 8 && field(277) === 1 && field(317) === 3 && field(339) === 3 &&
    field(322) === SIDE && field(323) === SIDE && !tags.has(34264));
  requireLayout(field(33922, 0) === 0 && field(33922, 1) === 0 && field(33922, 3) === west &&
    field(33922, 4) === south + 1 && Math.abs(field(33550) * width - 1) < 1e-8 &&
    Math.abs(field(33550, 1) * height - 1) < 1e-8);
  const keys = tags.get(34735) ?? [];
  const geo = (key: number, value: number) => keys.some((k, i) => i >= 4 && i % 4 === 0 &&
    k === key && keys[i + 1] === 0 && keys[i + 2] === 1 && keys[i + 3] === value);
  requireLayout(geo(1025, 2) && geo(2048, 4326));
  return { width, height, field };
}

// TIFF Predictor 3 differences the whole shuffled scanline. Reverse that
// pass, then gather the four byte planes (most significant first) per post.
function unpack(bytes: Buffer) {
  const data = inflateSync(bytes, { maxOutputLength: BLOCK });
  requireLayout(data.length === BLOCK);
  for (let row = 0; row < BLOCK; row += SIDE * 4) {
    for (let i = row + 1; i < row + SIDE * 4; i++) data[i] = data[i]! + data[i - 1]!;
  }
  return data;
}

export function copernicusGlo30(): DemSource {
  // FIFO process-local cache, at most eight 4 MiB decoded blocks. A fresh
  // directory pins the ETag on every request. Never cache failed reads.
  const cache = new Map<string, Buffer>();
  return {
    id: "copernicus-glo30", provider: "Copernicus GLO-30", resolutionM: 30, surface: "DSM",
    notice: "EGM2008 heights. " + COPERNICUS_NOTICE, maxDimension: 61, batchSize: 61 ** 2,
    async read({ locations, fetchImpl, signal, accept }) {
      const tiles = new Map<string, { west: number; south: number; indices: number[] }>();
      locations.forEach(({ latitude, longitude }, i) => {
        const west = Math.floor(longitude), south = Math.ceil(latitude) - 1;
        const name = "Copernicus_DSM_COG_10_" + (south < 0 ? "S" : "N") + String(Math.abs(south)).padStart(2, "0") +
          "_00_" + (west < 0 ? "W" : "E") + String(Math.abs(west)).padStart(3, "0") + "_00_DEM";
        const tile = tiles.get(name) ?? { west, south, indices: [] };
        tile.indices.push(i);
        tiles.set(name, tile);
      });
      requireLayout(tiles.size <= 12);
      const jobs: (() => Promise<void>)[] = [];
      const blocks: (() => Promise<void>)[] = [];
      for (const [name, { west, south, indices }] of tiles) {
        const url = `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
        jobs.push(async () => {
          const { bytes, tag } = await range(fetchImpl, url, signal, 0, HEADER);
          const { width, height, field } = directory(bytes, west, south);
          const groups = new Map<number, { index: number; offset: number }[]>();
          for (const index of indices) {
            const p = locations[index]!;
            const x = Math.min(width - 1, Math.round((p.longitude - west) * width));
            const y = Math.min(height - 1, Math.round((south + 1 - p.latitude) * height));
            const block = Math.floor(y / SIDE) * Math.ceil(width / SIDE) + Math.floor(x / SIDE);
            const group = groups.get(block) ?? [];
            group.push({ index, offset: (y % SIDE) * SIDE * 4 + x % SIDE });
            groups.set(block, group);
          }
          for (const [block, samples] of groups) blocks.push(async () => {
            const offset = field(324, block), size = field(325, block);
            requireLayout(offset >= HEADER && size > 0 && size <= BLOCK + 65536);
            const key = name + "/" + tag + "/" + block;
            let data = cache.get(key);
            if (!data) {
              data = unpack((await range(fetchImpl, url, signal, offset, size, tag)).bytes);
              if (cache.size >= 8) cache.delete(cache.keys().next().value!);
              cache.set(key, data);
            }
            const value = Buffer.alloc(4);
            for (const sample of samples) {
              for (let b = 0; b < 4; b++) value[b] = data[sample.offset + b * SIDE]!;
              const z = value.readFloatBE();
              if (isLandElevationM(z)) accept(sample.index, z);
            }
          });
        });
      }
      // Finish directories before assigning the block jobs to workers.
      const run = async () => {
        while (!signal.aborted) {
          const job = jobs.shift();
          if (!job) break;
          try { await job(); } catch { /* Missing ranges stay uncovered. */ }
        }
      };
      await Promise.all([run(), run(), run(), run()]);
      jobs.push(...blocks);
      await Promise.all([run(), run(), run(), run()]);
    },
  };
}
