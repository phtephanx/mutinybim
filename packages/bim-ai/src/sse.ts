// SPDX-License-Identifier: Apache-2.0
//
// Server-sent events from a byte stream, in the browser and in Node: only TextDecoder and the stream reader are used.

export interface SseEvent {
  /** The `event:` name, or "message" when none was given. */
  readonly event: string;
  /** The `data:` lines joined with "\n". */
  readonly data: string;
}

export type ByteSource = AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>;

/** Bytes from a ReadableStream (read with its reader, which every browser has) or any async iterable. */
export async function* bytesOf(source: ByteSource): AsyncGenerator<Uint8Array> {
  if (typeof (source as ReadableStream<Uint8Array>).getReader === "function") {
    const reader = (source as ReadableStream<Uint8Array>).getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value) yield value;
      }
    } finally {
      reader.releaseLock?.();
    }
  }
  yield* source as AsyncIterable<Uint8Array>;
}

/** Parses SSE: blank lines end an event, `:` lines are comments, `\r\n` and `\n` both end a line. */
export async function* readSse(source: ByteSource): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "";
  let data: string[] = [];
  const flush = function* (): Generator<SseEvent> {
    if (data.length) yield { event: event || "message", data: data.join("\n") };
    event = "";
    data = [];
  };
  const line = function* (raw: string): Generator<SseEvent> {
    const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (text === "") { yield* flush(); return; }
    if (text.startsWith(":")) return;
    const colon = text.indexOf(":");
    const field = colon < 0 ? text : text.slice(0, colon);
    let value = colon < 0 ? "" : text.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  };
  for await (const bytes of bytesOf(source)) {
    const lines = (buffer + decoder.decode(bytes, { stream: true })).split("\n");
    buffer = lines.pop() ?? "";
    for (const l of lines) yield* line(l);
  }
  buffer += decoder.decode();
  if (buffer) yield* line(buffer);
  yield* flush();
}
