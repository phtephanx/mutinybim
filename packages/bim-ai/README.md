# @permitzip/bim-ai

The LLM layer for MutinyBIM. One small package that the web app, the CLI and a
future in-editor agent can share to talk to an AI model: vendor-neutral messages and events, model profiles, request shaping,
two `fetch` adapters, a client with retries, a rule-based router, and receipts.

- **Layer 1.** It imports no other `@permitzip` package and has no runtime
  dependency. It uses only `fetch`, `ReadableStream`, `TextDecoder` and
  `AbortSignal`, so it runs in the browser and in Node. A test
  (`__tests__/layer-guard.test.ts`) checks this, and that the kernel, sync and
  the authority never import it.
- **Not an MCP tool.** It adds no tool. An agent built on it calls the
  existing core tools.
- **Installation.** Releases with publishing enabled include this package.
  Follow the [GitHub Packages setup](https://github.com/permitzip/mutinybim/blob/main/docs/RELEASING.md#installing-the-packages)
  and use a TypeScript loader such as `tsx` or a bundler.

Naming: in MutinyBIM "model" means the building model and "provider" the login
system. So this package says LLM or AI, `aiVendor` for the company serving the
model, `upstreamId` for the id sent on the wire and `llmModel` for the id the
vendor says answered.

## Use

```ts
import { createAiClient, type AiEndpoint } from "@permitzip/bim-ai";

const anthropic: AiEndpoint = {
  id: "anthropic", stack: "anthropic", aiVendor: "anthropic",
  dialects: ["anthropic-messages"], baseUrl: "https://api.anthropic.com/v1",
  auth: { scheme: "x-api-key", secretRef: "browser:mutinybim.ai.v2" },
  models: { opus: { upstreamId: "claude-opus-5-5" } },
  browserSafe: true,
};

const ai = createAiClient({
  endpoints: [anthropic],
  resolveSecret: (ref) => readKeySomehow(ref), // the host owns keys; this package never stores one
  onReceipt: (receipt) => keep(receipt),
});

for await (const event of ai.stream({ messages: [{ role: "user", parts: [{ type: "text", text: "Count the walls." }] }] })) {
  if (event.type === "text-delta") show(event.delta);
  if (event.type === "tool-input-delta") showScriptSoFar(event.delta); // a long script arrives piece by piece
}
```

`complete()` returns the whole answer at once. Append `reply.message` to the
conversation: it carries the vendor data that must go back unchanged.

## Endpoints

An `AiEndpoint` is any address that speaks a dialect: a vendor API, OpenRouter,
Vercel AI Gateway, a LiteLLM or Bifrost proxy, vLLM, Ollama, llama.cpp. It holds a **reference** to the secret (`secretRef`), never
the secret, so the config can be committed and logged. Fields: `id`, `stack`
(which profiles apply), `dialects`, `baseUrl` (https, or http on localhost),
`auth`, `headers`, `models` (logical name → `upstreamId`, optional
`profileId`), `extensions` (gateway body fields, merged as is), `dataPolicy`,
`limits` (timeout, retry waits), `costSource`, `browserSafe`, `locked`.

**Locked mode.** An endpoint with `locked: true` must be the only endpoint.
Any request or route that names another is refused, and nothing falls back
away from it. Profiles and shaping still apply. Use it for a locked
single-endpoint proxy.

## Profiles

A profile says what one model, behind one serving stack, takes: dialect,
window, output cap and its parameter name, effort levels and where they go,
sampling, tool limits, schema dialect, caching, which reasoning data must be
echoed, and parameters never to send. Profiles are keyed by `<stack>/<model>`,
because the same model behaves differently behind different stacks.

Built in:

- `anthropic/*` (Messages, adaptive thinking, effort, no sampling, no forced
  tool choice), `anthropic-openai/*` (Claude through Anthropic's OpenAI layer,
  only when forced), `openai/*`, `gemini-openai/*` (with thought-signature
  round trip), `xai/*`, `openrouter/*` (with `reasoning_details` round trip and
  `usage.cost`), `vllm/*`, `ollama/*`, `llama.cpp/*` and
  `openai-compatible/*`.

Every fact has a `sources` entry: a public document or `assumed: …` with
the reason. Pass your own exact profiles in
`createAiClient({ profiles })`; they are checked first.

Before anything is sent, `shapeRequest` repairs what it can (a level the model
does not take, refused sampling, a forced tool choice, too many output tokens,
a schema in the wrong dialect, reasoning data from another model) and the
validators refuse the rest locally. So a 400 can only come from the
conversation's content, not from our own parameters.

## Adapters

- **`openai-chat`**: Chat Completions over SSE. Streams tool arguments, reads
  `reasoning_content`, `reasoning`, `reasoning_details` and LiteLLM
  `thinking_blocks`, and sends back Gemini thought signatures, OpenRouter
  `reasoning_details` and LiteLLM thinking blocks to the model that wrote them.
- **`anthropic-messages`**: Messages over SSE. Thinking and redacted thinking
  blocks go back byte for byte on the same model and are dropped on another.
  Cache breakpoints on the last tool, the system prompt and the newest message;
  tool order and system text are never changed. `eager_input_streaming` for
  tool input. Never a forced tool choice.

## Retries, errors, routing, budgets

- Errors are `LlmError` with a kind: `auth`, `rate_limit`, `bad_request`,
  `context_overflow`, `server`, `network`, `aborted`, `unsupported`, `budget`,
  `policy`. Each has plain words with what to do next.
- Only `rate_limit`, `server` and `network` are retried: after 5, 15, 30, 60
  and 120 seconds, or the longer `retry-after-ms` / `retry-after`, capped at
  300 s. A 400 is never sent twice. `stream()` does not retry once part of the
  answer has been handed out.
- The router maps a task class to an ordered chain of (endpoint, model).
  It moves to the next only on `rate_limit`, `server` or `network`, after
  retries, and emits a `fallback` warning. Endpoints that do not meet the data
  policy (zero retention, no training, region) are never used. Token and money
  budgets are checked before each call; with a money budget, a call whose price
  is unknown is refused. No learned routing.

## Receipts

Every target tried produces a `Receipt`: endpoint, `aiVendor`, dialect,
`upstreamId`, `llmModel`, profile id and version, task, finish, usage (input,
output, cache read, cache write, reasoning tokens), cost with its source
(`endpoint`, `price-table` with `priceAsOf`, or `unknown`), shaping notes,
attempts and the gateway's request id. Never a key, a prompt or an answer.
The package ships no prices; pass a price table if you want costs.

## Tests

`npx jest packages/bim-ai`. Recorded replies only; no test calls a network.
