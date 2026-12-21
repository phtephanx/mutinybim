/**
 * Ask AI about one model: read the model's summary from the MutinyBIM server
 * with the page cookie (no key goes there), then ask the person's own AI
 * vendor straight from the browser, streaming the answer.
 */
import { AiError, askStream, type AiSettings, type AskInput } from "./ai";

export interface ModelSummary {
  readonly revision: number;
  readonly elements: number;
  readonly byKind: Readonly<Record<string, number>>;
  readonly levels: readonly string[];
  readonly connections: number;
}

type PageFetch = (url: string, init: { signal?: AbortSignal; credentials: "same-origin" }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export async function fetchSummary(modelId: string, signal: AbortSignal | undefined, pageFetch: PageFetch = (url, init) => globalThis.fetch(url, init)): Promise<ModelSummary> {
  const response = await pageFetch(`/api/hosted/models/${encodeURIComponent(modelId)}/summary`, { signal, credentials: "same-origin" });
  if (!response.ok) throw new AiError(response.status === 401 ? "You are signed out. Log in again, then ask." : "The model summary could not be read from the server. Try again.");
  return (await response.json()) as ModelSummary;
}

/** What the AI is told about the model: counts only, never the drawing. */
export function systemPrompt(modelName: string, summary: ModelSummary): string {
  const kinds = Object.entries(summary.byKind).map(([k, n]) => `${k}: ${n}`).join(", ");
  return `You help a person working in MutinyBIM, a browser building model for every AEC trade. Their model "${modelName}" is at revision ${summary.revision} with ${summary.elements} elements (${kinds || "none"}), levels ${summary.levels.join(", ") || "none"}, and ${summary.connections} connections. You can see only this summary, not the drawing. Answer plainly and briefly. To let an assistant change the model, they connect it with "Connect an assistant".`;
}

export interface AskModelInput extends Pick<AskInput, "signal" | "onText" | "fetch"> {
  readonly modelId: string;
  readonly modelName: string;
  readonly question: string;
  /** For tests: how the page reads from its own server. */
  readonly pageFetch?: PageFetch;
}

export async function askAboutModel(settings: AiSettings, input: AskModelInput): Promise<string> {
  const summary = await fetchSummary(input.modelId, input.signal, input.pageFetch);
  return askStream(settings, {
    system: systemPrompt(input.modelName, summary),
    question: input.question,
    signal: input.signal,
    onText: input.onText,
    fetch: input.fetch,
  });
}
