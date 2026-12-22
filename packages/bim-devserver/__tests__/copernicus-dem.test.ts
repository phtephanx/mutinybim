/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { deflateSync } from "node:zlib";
import { copernicusGlo30 } from "../src/copernicus-dem";
import { fetchSiteDem } from "@permitzip/bim-site-context";

// Construct a synthetic TIFF directory and a predictor-3 scanline, without
// shipping any Copernicus pixels or calling a live provider.
function fixture() {
  const header = Buffer.alloc(16384);
  header.writeUInt32LE(0x002a4949);
  header.writeUInt32LE(8, 4);
  let fields = 0, offset = 512;
  function field(tag: number, values: number[], real = false) {
    const at = 10 + fields++ * 12;
    header.writeUInt16LE(tag, at);
    header.writeUInt16LE(real ? 12 : 4, at + 2);
    header.writeUInt32LE(values.length, at + 4);
    if (values.length === 1 && !real) header.writeUInt32LE(values[0]!, at + 8);
    else {
      header.writeUInt32LE(offset, at + 8);
      for (const value of values) offset = real ? header.writeDoubleLE(value, offset) : header.writeUInt32LE(value, offset);
    }
  }
  const raw = Buffer.alloc(1024 ** 2 * 4);
  const pixel = Buffer.alloc(4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      pixel.writeFloatBE(y * 16 + x - 100.25);
      for (let b = 0; b < 4; b++) raw[y * 4096 + x + 1024 * b] = pixel[b]!;
    }
    for (let i = y * 4096 + 4095; i > y * 4096; i--) raw[i] = raw[i]! - raw[i - 1]!;
  }
  const bytes = deflateSync(raw);
  for (const [tag, value] of [[256,3600],[257,3600],[258,32],[259,8],[277,1],[317,3],[322,1024],[323,1024],[339,3]] as const)
    field(tag, [value]);
  field(324, [20000]);
  field(325, [bytes.length]);
  field(33550, [1/3600,1/3600,0], true);
  field(33922, [0,0,0,-80,43,0], true);
  field(34735, [1,1,0,2,1025,0,1,2,2048,0,1,4326]);
  header.writeUInt16LE(fields, 8);
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    const range = headers.get("range")!;
    calls.push(String(url) + " " + range);
    const body = range === "bytes=0-16383" ? header : bytes;
    return new Response(body, { status: 206, headers: { etag: '"tile"', "content-length": String(body.length),
      "content-range": range.replace("=", " ") + "/50000" } });
  };
  return { header, fetchImpl, calls };
}

const origin = { latitudeDeg: 43 - 8 / 3600, longitudeDeg: -80 + 8 / 3600 };

it("decodes real-format float planes, pins the cell, and reuses only a validated cached block", async () => {
  const { fetchImpl, calls } = fixture();
  const source = copernicusGlo30();
  for (let i = 0; i < 2; i++) {
    const { demGrid, demCoverage } = await fetchSiteDem(fetchImpl, origin, 120, source);
    expect(demCoverage).toMatchObject({ dimension: 9, received: 81, status: "complete" });
    expect(demGrid?.elevationsM[40]).toBe(35.75);
    expect(demGrid?.elevationsM[0]).toBe(-33.25);
    expect(demGrid?.demSource?.notice).toContain("WorldDEM-30");
  }
  expect(calls).toHaveLength(3);
  expect(calls[0]).toContain("N42_00_W080_00_DEM.tif bytes=0-16383");
  expect(calls[1]).toContain("bytes=20000-");
});

it("refuses a full response, an unsupported layout, a changed object and a missing adjacent tile", async () => {
  const { fetchImpl, header } = fixture();
  const full = await fetchSiteDem(async () => new Response("not a range"), origin, 120, copernicusGlo30());
  expect(full.demGrid).toBeUndefined();
  const stale = await fetchSiteDem(async (url, init) => {
    const reply = await fetchImpl(url, init);
    if (new Headers(init?.headers).has("if-match")) reply.headers.set("etag", '"new"');
    return reply;
  }, origin, 120, copernicusGlo30());
  expect(stale.demGrid).toBeUndefined();
  const seam = await fetchSiteDem(fetchImpl, { ...origin, longitudeDeg: -80 }, 120, copernicusGlo30());
  expect(seam.demCoverage).toMatchObject({ status: "partial", received: 45 });
  expect(seam.demGrid).toBeUndefined();
  header[0] = 0;
  expect((await fetchSiteDem(fetchImpl, origin, 120, copernicusGlo30())).demGrid).toBeUndefined();
});

it("withholds the grid when GDAL marks an in-range height as missing", async () => {
  const { fetchImpl, header, calls } = fixture();
  const count = header.readUInt16LE(8), at = 10 + count * 12;
  header.writeUInt16LE(count + 1, 8);
  header.writeUInt16LE(42113, at);
  header.writeUInt16LE(2, at + 2); // ASCII
  header.writeUInt32LE(6, at + 4);
  header.writeUInt32LE(16000, at + 8);
  header.write("35.75\0", 16000, "ascii"); // the center post of the otherwise complete grid
  const reply = await fetchSiteDem(fetchImpl, origin, 120, copernicusGlo30());
  expect(reply.demGrid).toBeUndefined();
  expect(calls).toHaveLength(1);
});
