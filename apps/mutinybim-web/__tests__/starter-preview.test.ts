/** @jest-environment node */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compareSheetNumbers, modelSetupOf, type Level, type Sheet } from "@permitzip/bim-kernel";
import { starterOutlineOf } from "@permitzip/bim-first-party/seed";
import { mutinyDarkTheme, mutinyDefaultTheme } from "@permitzip/bim-ui";
import { createApp, type App } from "../src/app";
import { isStarterKind, ModelStore, prepareStarterTemplates, previewsOfStarters, starterModel } from "../src/models";
import { digest, randomToken } from "../src/secrets";

let dir: string;
let app: App;
let origin: string;
let cookie: string;
const ownerId = "starter-reviewer";

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mutiny-starter-preview-"));
  app = createApp({
    port: 0, host: "127.0.0.1", origin: "http://127.0.0.1:0", dataDir: dir,
    modelLimit: 3, signupOpen: false, providers: [], quote: null, secure: false, scripts: { mode: "off" },
  }, { editor: false, linkKeys: null, mailer: null });
  await app.listen();
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("Missing test HTTP port.");
  origin = `http://127.0.0.1:${address.port}`;
  await app.db.createUser({ id: ownerId, email: "starter@example.test", displayName: "Sample Reviewer", passwordHash: null });
  const token = randomToken();
  await app.db.createSession(digest(token), ownerId, new Date(Date.now() + 600_000), "test");
  cookie = `mutinybim_session=${token}`;
});

// The sample template is this suite's subject: build it once, as the server
// does before it listens, so the creation checks below copy it. The cards on
// My models never need it (they read the outline the seed declares).
beforeAll(() => {
  prepareStarterTemplates();
});

afterAll(async () => {
  await app?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function expectNoNewModel(): Promise<void> {
  expect(await app.db.modelsOf(ownerId)).toEqual([]);
  expect(await app.db.pendingCreations(ownerId)).toEqual([]);
  await expect(readdir(path.join(dir, "models"))).rejects.toMatchObject({ code: "ENOENT" });
}

test.each(["light", "dark"] as const)("the %s models page previews the real supported starters before submitting", async (theme) => {
  const scheme = theme === "light" ? mutinyDefaultTheme : mutinyDarkTheme;
  await app.db.setColorScheme(ownerId, theme);
  const response = await fetch(`${origin}/models`, { headers: { cookie } });
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain(`<html lang="en" data-mutiny-scheme="${theme}">`);
  expect(html).toContain(`--mutiny-panel:${scheme.colors.panel};`);
  expect(html).toMatch(/<select[^>]*data-slot="native-select"[^>]*id="model-starter"/);
  expect(html).toMatch(/<label[^>]*for="model-starter"[^>]*>Start from<\/label>/);
  expect(html).toContain('aria-describedby="model-starter-hint"');
  expect(html).toContain('data-testid="starter-preview-blank"');
  expect(html).toContain('data-testid="starter-preview-sample"');
  expect(html).toContain("L1 Ceiling (datum)");
  expect(html).not.toContain("19-sheet Arch D");
  expect(html).toContain("not model-specific pins");
  expect(html).toContain("Nothing is created until you press Make the model.");
  const select = html.match(/<select[^>]+name="start"[^>]*>([\s\S]*?)<\/select>/)?.[1];
  expect([...select!.matchAll(/<option value="([^"]+)"/g)].map((option) => option[1])).toEqual(["blank", "sample"]);
  const sample = previewsOfStarters().find(({ kind }) => kind === "sample");
  expect(html).toContain(`data-testid="starter-sheet-count">${sample?.sheets.length} included`);
  await expectNoNewModel();
});

test("preview contents match the actual first snapshots written for both starters", async () => {
  const store = new ModelStore(path.join(dir, "synthetic-starter-snapshots"));
  for (const preview of previewsOfStarters()) {
    const id = `m-synthetic-${preview.kind}`;
    await store.create(id, preview.kind);
    const model = await store.head(id);
    const rows = Object.values(model.elements);
    const builtLevels = rows.filter((el): el is Level => el.kind === "level");
    expect(preview.levels.map(({ name }) => name).sort()).toEqual(builtLevels.map(({ name }) => name).sort());
    expect(preview.sheets).toEqual(rows.filter((el): el is Sheet => el.kind === "sheet" && !el.deleted)
      .map(({ number, title }) => ({ number, title }))
      .sort((a, b) => compareSheetNumbers(a, b) || a.title.localeCompare(b.title)));
    expect(preview.pins).toEqual(modelSetupOf(model).pins.map(({ id, version }) => ({ id, version })));
    // The card is drawn from a declared outline; it must be exactly the written snapshot's.
    expect({ levels: preview.levels, sheets: preview.sheets, pins: preview.pins }).toEqual(starterOutlineOf(model));
    if (preview.kind === "blank") {
      expect(preview.levels).toEqual([{ name: "Level 1", datum: false }]);
      expect(preview.sheets).toEqual([]);
    } else {
      expect(preview.levels).toContainEqual({ name: "L1 Ceiling", datum: true });
      expect(preview.sheets.length).toBeGreaterThan(0);
      // The starter card follows the drawing browser, with General ahead of Architecture.
      const general = preview.sheets.findIndex(({ number }) => number.startsWith("G-"));
      const architectural = preview.sheets.findIndex(({ number }) => number.startsWith("A-"));
      expect(general).toBeGreaterThanOrEqual(0);
      expect(architectural).toBeGreaterThan(general);
    }
  }
  await expectNoNewModel();
});

test("the detached sample template never shares records or a model identity", async () => {
  const first = starterModel("m-first-project", "sample");
  const next = starterModel("m-next-project", "sample");
  expect(first.modelId).toBe("m-first-project");
  expect(next.modelId).toBe("m-next-project");
  expect(first.elements).not.toBe(next.elements);
  expect(first.elements.L1).toBeDefined();
  expect(first.elements.L1).not.toBe(next.elements.L1);
  expect(first.settings).not.toBe(next.settings);
  await expectNoNewModel();
});

test("a forged starter id is not offered or silently turned into a blank model", async () => {
  expect(isStarterKind("constructor")).toBe(false);
  const response = await fetch(`${origin}/models`, {
    method: "POST", redirect: "manual", headers: { origin, cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ name: "Not made", start: "constructor" }),
  });
  expect(response.status).toBe(400);
  const html = await response.text();
  expect(html).toContain("That model starter is not available.");
  expect(html).not.toContain('value="constructor"');
  await expectNoNewModel();
});
