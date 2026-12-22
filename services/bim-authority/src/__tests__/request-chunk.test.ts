/** @jest-environment node */
import { requestChunk } from "../request-chunk";

test("HTTP body limits count UTF-8 bytes for decoded strings and byte arrays", () => {
  const bytes = Buffer.from("é");
  expect(requestChunk("é")?.length).toBe(2);
  expect(requestChunk(new Uint8Array([0xc3, 0xa9]))).toEqual(bytes);
  expect(requestChunk(bytes)).toBe(bytes);
});

test("HTTP chunks reject values that are neither strings nor byte arrays", () => {
  for (const value of [null, 42, [1, 2], { length: 1 }, new Uint16Array(1)]) {
    expect(requestChunk(value)).toBeUndefined();
  }
});
