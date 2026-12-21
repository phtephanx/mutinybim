/**
 * @jest-environment node
 *
 * The synchronous SHA-384 an import names mesh files with gives the same digest as Node's and as Web Crypto's
 * (`contentDigestOf`), at every padding boundary and for a large file.
 */
import { createHash } from "node:crypto";
import { contentDigestOf, sha384Digest } from "../src/authorship";

const node = (b: Uint8Array) => `sha384:${createHash("sha384").update(b).digest("hex")}`;

describe("sha384Digest", () => {
  it("matches node for every length around the 128-byte block and its 112-byte padding edge", () => {
    for (let n = 0; n <= 300; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 131 + n) & 0xff);
      expect(sha384Digest(b)).toBe(node(b));
    }
  });

  it("matches the known answer for 'abc' and Web Crypto for a 3 MB file", async () => {
    expect(sha384Digest(new TextEncoder().encode("abc"))).toBe("sha384:cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7");
    const big = Uint8Array.from({ length: 3_000_000 }, (_, i) => (i * 2654435761) >>> 24);
    expect(sha384Digest(big)).toBe(await contentDigestOf(big, "sha384"));
  });
});
