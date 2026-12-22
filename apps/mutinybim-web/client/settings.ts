/** Settings → Your AI: save, test and forget the person's own provider key, in this browser only. */
import { ask, AiError, endpointFor, DEFAULT_MODELS, forgetAiSettings, modelChoices, profileFor, providerName, PROVIDERS, readAiSettings, saveAiSettings, type AiProvider, type AiSettings } from "./ai";

/** The model list value that shows the typed-name box. */
export const OTHER_MODEL = "__other";

function isProvider(value: string): value is AiProvider {
  return (PROVIDERS as readonly string[]).includes(value);
}

/** Wires the form inside `root`. Exported for tests; the page calls it once on load. */
export function mountAiSettings(root: HTMLElement): void {
  function field<T extends HTMLInputElement | HTMLSelectElement>(name: string): T {
    const el = root.querySelector(`[name="${name}"]`);
    if (!el) throw new Error(`[mutinybim-web settings] the AI form has no ${name} field`);
    return el as T;
  }

  function setStatus(kind: "ok" | "error" | "info", text: string): void {
    const status = root.querySelector(".status");
    if (!status) return;
    status.textContent = text;
    status.setAttribute("data-kind", kind);
  }

  function provider(): AiProvider {
    const value = field<HTMLSelectElement>("provider").value;
    return isProvider(value) ? value : "anthropic";
  }

  function typing(): boolean {
    return field<HTMLSelectElement>("modelChoice").value === OTHER_MODEL || modelChoices(provider()).length === 0;
  }

  /** The model as the form shows it: a listed one, or the typed name. */
  function model(): string {
    return typing() ? field<HTMLInputElement>("model").value.trim() : field<HTMLSelectElement>("modelChoice").value;
  }

  function showModelHint(): void {
    const hint = root.querySelector(".model-hint");
    if (!hint) return;
    const name = model();
    if (!name) {
      hint.textContent = "";
      return;
    }
    const profile = profileFor({ provider: provider(), model: name });
    const context = `up to ${profile.contextWindow.toLocaleString("en-US")} tokens of context`;
    // A family profile (gpt-*, grok-*) covers the name by pattern: that is known, not a guess.
    const family = profile.sources.matched !== undefined && profile.match !== undefined && profile.match.test(name.split("/").pop() ?? name);
    hint.textContent = profile.sources.matched === undefined
      ? `MutinyBIM knows ${profile.label}: ${context}.`
      : family
        ? `MutinyBIM uses its ${profile.label} settings for ${name}: ${context}.`
        : `MutinyBIM doesn't know ${name} by name, so it uses its ${profile.label} settings for it.`;
  }

  function showModelBox(): void {
    root.setAttribute("data-model", typing() ? "other" : "listed");
    showModelHint();
  }

  /** Fills the model list for the chosen provider and selects `wanted` (blank means the usual one). */
  function showProvider(wanted = ""): void {
    const p = provider();
    root.setAttribute("data-provider", p);
    const select = field<HTMLSelectElement>("modelChoice");
    const choices = modelChoices(p);
    select.replaceChildren(
      ...choices.map((c) => new Option(c.usual ? `${c.label} (usual)` : c.label, c.id)),
      new Option("Another model (type its name)", OTHER_MODEL),
    );
    const target = wanted.trim() || DEFAULT_MODELS[p];
    if (choices.some((c) => c.id === target)) select.value = target;
    else {
      select.value = OTHER_MODEL;
      field<HTMLInputElement>("model").value = wanted;
    }
    field<HTMLInputElement>("model").placeholder = DEFAULT_MODELS[p] || "the model name your provider gives";
    showModelBox();
  }

  function current(): AiSettings | null {
    const key = field<HTMLInputElement>("key").value.trim();
    if (!key) {
      setStatus("error", "Paste your API key first.");
      return null;
    }
    const p = provider();
    const settings = { provider: p, key, model: model(), baseUrl: p === "compatible" ? field<HTMLInputElement>("baseUrl").value.trim() : "" };
    try {
      endpointFor(settings);
      return settings;
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      setStatus("error", err.message);
      return null;
    }
  }

  const saved = readAiSettings();
  if (saved) {
    field<HTMLSelectElement>("provider").value = saved.provider;
    field<HTMLInputElement>("baseUrl").value = saved.baseUrl;
    field<HTMLInputElement>("key").value = saved.key;
  }
  showProvider(saved?.model ?? "");
  root.setAttribute("data-state", "ready");
  setStatus("info", saved ? `Your ${providerName(saved)} key is saved in this browser.` : "No key saved in this browser yet.");
  const testButton = root.querySelector<HTMLButtonElement>('[data-action="test"]');
  let pendingTest: AbortController | undefined;
  // Results belong to the exact settings under test. An older response must
  // never replace a newer test, a save confirmation or a changed provider.
  function cancelTest(): void {
    if (!pendingTest) return;
    pendingTest.abort();
    pendingTest = undefined;
    if (testButton) testButton.disabled = false;
    setStatus("info", "Settings changed. Test the current key and model.");
  }
  root.addEventListener("input", cancelTest);
  root.addEventListener("change", cancelTest);

  function clearKey(): void {
    const key = field<HTMLInputElement>("key");
    if (!key.value) return;
    key.value = "";
    setStatus("info", "The provider changed. Paste the key for this address.");
  }
  field<HTMLSelectElement>("provider").addEventListener("change", () => {
    clearKey();
    showProvider();
  });
  field<HTMLInputElement>("baseUrl").addEventListener("input", clearKey);
  field<HTMLSelectElement>("modelChoice").addEventListener("change", showModelBox);
  field<HTMLInputElement>("model").addEventListener("input", showModelHint);

  root.querySelector('[data-action="save"]')?.addEventListener("click", () => {
    cancelTest();
    const settings = current();
    if (!settings) return;
    try {
      saveAiSettings(settings);
      setStatus("ok", `Saved in this browser. The editor's Ask AI button now uses your ${providerName(settings)} key.`);
    } catch (err) {
      console.error("[mutinybim-web settings] saving the key in this browser failed", err);
      setStatus("error", "This browser wouldn't save the key (private browsing can block it). Nothing was sent anywhere.");
    }
  });

  async function testKey(button: HTMLButtonElement): Promise<void> {
    const settings = current();
    if (!settings) return;
    const request = new AbortController();
    pendingTest = request;
    button.disabled = true;
    setStatus("info", `Asking ${providerName(settings)} a one-line question…`);
    try {
      const answer = await ask(settings, { system: "Answer in five words or fewer.", question: "Say that the key works.", signal: request.signal });
      if (request.signal.aborted) return;
      setStatus("ok", `${providerName(settings)} answered: “${answer.slice(0, 120)}”. The key works. Press Save to keep it.`);
    } catch (err) {
      if (request.signal.aborted) return;
      setStatus("error", err instanceof AiError ? err.message : "The test failed for a reason this page can't name. Try again.");
      if (!(err instanceof AiError)) console.error("[mutinybim-web settings] key test failed", err);
    } finally {
      if (pendingTest === request) {
        pendingTest = undefined;
        button.disabled = false;
      }
    }
  }
  testButton?.addEventListener("click", () => void testKey(testButton));

  root.querySelector('[data-action="forget"]')?.addEventListener("click", () => {
    if (!window.confirm("Forget the AI key saved in this browser?")) return;
    cancelTest();
    forgetAiSettings();
    field<HTMLInputElement>("key").value = "";
    setStatus("ok", "Forgotten. No AI key is saved in this browser.");
  });
}

const root = typeof document === "undefined" ? null : document.getElementById("ai-settings");
if (root) mountAiSettings(root);
