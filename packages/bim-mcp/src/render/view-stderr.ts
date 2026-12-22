// SPDX-License-Identifier: Apache-2.0
import type { Readable } from "node:stream";

const PREFIX_LIMIT = 4096;
const HEAP_FAILURE = /^FATAL ERROR:.*(?:Reached heap limit|JavaScript heap out of memory)/;

/**
 * Read a renderer's stderr until its pipes close. V8 can emit a GC preamble
 * before the fatal line and many pages of stack afterwards. Only that line
 * identifies a heap failure. Keep the verdict, never the report.
 */
export function viewStderr(stream: Readable | null, heapMb: number) {
  let pending = "";
  let continued = false;
  let gc = false;
  let exhausted = false;
  const forward = (part: string) => {
    if (exhausted || !part) return;
    if (!continued) {
      if (HEAP_FAILURE.test(part)) {
        exhausted = true;
        console.error(`[bim-mcp] a view renderer reached its ${heapMb} MB JavaScript limit and was stopped`);
        return;
      }
      if (part.startsWith("<--- Last few GCs")) gc = true;
      if (part.startsWith("FATAL ERROR:")) gc = false;
    }
    continued = !part.endsWith("\n");
    if (!gc) process.stderr.write(part);
  };
  const flush = () => {
    forward(pending);
    pending = "";
  };
  stream?.setEncoding("utf8").on("data", (text: string) => {
    if (exhausted) return;
    const lines = (pending + text).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) forward(line + "\n");
    // Stream long lines as they arrive instead of retaining them in the host.
    if (pending.length >= PREFIX_LIMIT) flush();
  }).once("end", flush).once("close", flush);
  return { get exhausted() { return exhausted; } };
}
