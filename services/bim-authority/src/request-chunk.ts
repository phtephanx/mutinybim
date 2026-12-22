import { isUint8Array } from "node:util/types";

/** IncomingMessage emits bytes, or strings when a decoder is installed. */
export function requestChunk(value: unknown): Buffer | undefined {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === "string") return Buffer.from(value);
  return isUint8Array(value) ? Buffer.from(value) : undefined;
}
