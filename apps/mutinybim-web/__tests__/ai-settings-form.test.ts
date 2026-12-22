/**
 * Settings → Your AI as the page renders it: OpenRouter is a choice, the model list comes from bim-ai's profiles,
 * "Another model" opens the typed-name box, and Save keeps the key in this browser only (mutinybim.ai.v2).
 */
import { fireEvent } from "@testing-library/react";
import { settingsPage } from "../src/pages";
import { mountAiSettings, OTHER_MODEL } from "../client/settings";
import { ask, LEGACY_STORAGE_KEY, STORAGE_KEY } from "../client/ai";
import type { WebConfig } from "../src/config";
import type { UserRow } from "../src/db";

jest.mock("../client/ai", () => ({
  ...jest.requireActual<typeof import("../client/ai")>("../client/ai"),
  ask: jest.fn(),
}));

const config = { port: 0, host: "127.0.0.1", origin: "http://127.0.0.1", dataDir: "", modelLimit: 3, signupOpen: true, providers: [], quote: null, secure: false } as unknown as WebConfig;
const user = { id: "u1", email: "sam@example.com", name: "Sam Example", password_hash: "x", color_scheme: "system" } as unknown as UserRow;

function mount(): HTMLElement {
  const html = settingsPage(config, user, []);
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  const root = document.getElementById("ai-settings");
  if (!root) throw new Error("no AI settings on the page");
  mountAiSettings(root);
  return root;
}

const select = (root: HTMLElement, name: string) => root.querySelector(`[name="${name}"]`) as HTMLSelectElement;
const input = (root: HTMLElement, name: string) => root.querySelector(`[name="${name}"]`) as HTMLInputElement;
const options = (el: HTMLSelectElement) => [...el.options].map((o) => o.value);

beforeEach(() => window.localStorage.clear());

test("the AI fields sit in no form: nothing on this card can be submitted to the server", () => {
  const root = mount();
  expect(root.closest("form")).toBeNull();
  expect(document.querySelector("form [name=key], form [name=modelChoice]")).toBeNull();
});

test("the provider list offers OpenRouter, and each provider shows its models from the profile table", () => {
  const root = mount();
  expect(options(select(root, "provider"))).toEqual(["anthropic", "openai", "xai", "openrouter", "compatible"]);
  expect(root.getAttribute("data-state")).toBe("ready");
  expect(options(select(root, "modelChoice"))).toEqual(expect.arrayContaining(["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", OTHER_MODEL]));
  expect(select(root, "modelChoice").value).toBe("claude-sonnet-5-5");
  expect(root.getAttribute("data-model")).toBe("listed");
  expect(root.querySelector(".model-hint")?.textContent).toBe("MutinyBIM knows Claude Sonnet 5.5: up to 1,000,000 tokens of context.");

  select(root, "provider").value = "openai";
  fireEvent.change(select(root, "provider"));
  expect(select(root, "modelChoice").value).toBe("gpt-5-mini");
  expect(root.querySelector(".model-hint")?.textContent).toMatch(/^MutinyBIM uses its OpenAI \(Chat Completions\) settings for gpt-5-mini: up to [\d,]+ tokens of context\.$/);

  select(root, "provider").value = "openrouter";
  fireEvent.change(select(root, "provider"));
  expect(root.getAttribute("data-provider")).toBe("openrouter");
  expect(options(select(root, "modelChoice"))).toEqual(["openrouter/auto", OTHER_MODEL]);

  select(root, "provider").value = "compatible";
  fireEvent.change(select(root, "provider"));
  expect(root.getAttribute("data-model")).toBe("other");
});

test("Another model opens the name box; Save writes v2 with that model and the key", () => {
  const root = mount();
  select(root, "provider").value = "openrouter";
  fireEvent.change(select(root, "provider"));
  select(root, "modelChoice").value = OTHER_MODEL;
  fireEvent.change(select(root, "modelChoice"));
  expect(root.getAttribute("data-model")).toBe("other");
  input(root, "model").value = "anthropic/claude-sonnet-4.5";
  fireEvent.input(input(root, "model"));
  expect(root.querySelector(".model-hint")?.textContent).toMatch(/doesn't know anthropic\/claude-sonnet-4.5 by name, so it uses its OpenRouter settings/);
  input(root, "key").value = "  sk-or-test-key  ";
  fireEvent.click(root.querySelector('[data-action="save"]') as HTMLElement);
  expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null")).toEqual({ version: 2, provider: "openrouter", key: "sk-or-test-key", model: "anthropic/claude-sonnet-4.5", baseUrl: "" });
  expect(root.querySelector(".status")?.textContent).toMatch(/Saved in this browser/);
});

test("a key saved before bim-ai shows up in the form, with its model selected", () => {
  window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify({ provider: "anthropic", key: "sk-ant-old", model: "claude-opus-5-5", baseUrl: "" }));
  const root = mount();
  expect(input(root, "key").value).toBe("sk-ant-old");
  expect(select(root, "modelChoice").value).toBe("claude-opus-5-5");
  expect(root.querySelector(".status")?.textContent).toBe("Your Anthropic key is saved in this browser.");
  expect(window.localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
});

test("an old saved model the list doesn't know is kept, in the name box", () => {
  window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify({ provider: "anthropic", key: "sk-ant-old", model: "claude-sonnet-4-5", baseUrl: "" }));
  const root = mount();
  expect(select(root, "modelChoice").value).toBe(OTHER_MODEL);
  expect(input(root, "model").value).toBe("claude-sonnet-4-5");
});

test("Save without a key asks for one and saves nothing", () => {
  const root = mount();
  fireEvent.click(root.querySelector('[data-action="save"]') as HTMLElement);
  expect(root.querySelector(".status")?.textContent).toBe("Paste your API key first.");
  expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
});

test("changing provider or editing a saved destination clears its key before Test or Save", () => {
  window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify({ provider: "compatible", key: "old", model: "custom", baseUrl: "https://first.example/v1" }));
  const root = mount();
  fireEvent.input(input(root, "baseUrl"), { target: { value: "https://second.example/v1" } });
  expect(input(root, "key").value).toBe("");
  input(root, "key").value = "second";
  fireEvent.change(select(root, "provider"), { target: { value: "openai" } });
  expect(input(root, "key").value).toBe("");
  fireEvent.click(root.querySelector('[data-action="test"]') as HTMLElement);
  expect(root.querySelector(".status")?.textContent).toBe("Paste your API key first.");
});

test("a late provider result cannot replace a new key test or a save confirmation", async () => {
  const root = mount();
  const test = root.querySelector<HTMLButtonElement>('[data-action="test"]')!;
  const status = root.querySelector(".status")!;
  let first!: (answer: string) => void;
  let second!: (error: Error) => void;
  jest.mocked(ask)
    .mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
    .mockImplementationOnce(() => new Promise((_, reject) => { second = reject; }));
  fireEvent.input(input(root, "key"), { target: { value: "first" } });
  fireEvent.click(test);
  expect(test.disabled).toBe(true);
  fireEvent.change(select(root, "provider"), { target: { value: "openai" } });
  expect(test.disabled).toBe(false);
  expect(jest.mocked(ask).mock.calls[0]?.[1].signal?.aborted).toBe(true);
  fireEvent.input(input(root, "key"), { target: { value: "second" } });
  fireEvent.click(test);
  first("previous provider");
  await Promise.resolve();
  expect(test.disabled).toBe(true);
  expect(status.textContent).toMatch(/Asking OpenAI/);
  fireEvent.click(root.querySelector('[data-action="save"]')!);
  second(new Error("late failure"));
  await Promise.resolve();
  expect(status.textContent).toMatch(/Saved in this browser/);
  expect(test.disabled).toBe(false);
});
