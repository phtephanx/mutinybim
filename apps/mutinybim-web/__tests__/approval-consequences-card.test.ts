/**
 * @jest-environment node
 *
 * The approval page draws what an apply really does as a card: deletes and
 * exports flagged, each family with its before → after sample, the
 * assistant's own description kept apart above it.
 */
import { applyConsequences, consequenceLines, CONSEQUENCES_HEADING } from "@permitzip/bim-script";
import { DEFAULT_SETTINGS, type BimElement } from "@permitzip/bim-kernel";
import { approvalPage } from "../src/pages";
import type { PendingApproval } from "../src/assistant-approvals";
import type { WebConfig } from "../src/config";
import type { UserRow } from "../src/db";

const config = { port: 0, host: "127.0.0.1", origin: "http://127.0.0.1", dataDir: "", modelLimit: 3, signupOpen: true, providers: [], quote: null, secure: false } as unknown as WebConfig;
const user = { id: "u1", email: "sam@example.com", display_name: "Sam Example", password_hash: "x", color_scheme: "system" } as unknown as UserRow;
const element = (id: string, fields: Record<string, unknown>) => ({ id, kind: "wall", version: 1, authoredRev: {}, ...fields }) as unknown as BimElement;

function item(details: readonly string[]): PendingApproval {
  return {
    id: "approval-1", userId: "u1", clientName: "Example assistant", modelId: "m1", modelName: "Example model",
    summary: "land \"Tidy up\" (the agent's description) in model m1 as one undo step: 0 new, 1 changed, 1 deleted, then export 1 file(s)",
    details, createdAt: 0, kind: "retry", key: "k", state: "waiting", outcome: null, landing: null,
  };
}

test("the consequences are a card with flags and samples; the assistant's words stay in their own block", () => {
  const consequences = applyConsequences({
    before: { settings: { ...DEFAULT_SETTINGS, unitSystem: "metric" }, elements: { a: element("a", { start: { x: 0, y: 0 } }), b: element("b", { start: { x: 0, y: 3048 } }) } },
    after: { settings: { ...DEFAULT_SETTINGS, unitSystem: "metric" }, elements: { a: element("a", { version: 2, start: { x: 0, y: 610 } }) } },
    operations: ["move_elements", "delete_elements"],
    exports: [{ target: "ifc", label: "Coordination model" }],
  });
  const html = approvalPage(config, user, item([CONSEQUENCES_HEADING, ...consequenceLines(consequences), "It deletes 1 element."]));
  const start = html.indexOf('data-testid="approval-consequences"');
  const card = html.slice(start, html.indexOf('aria-label="Also"'));
  expect(start).toBeGreaterThan(html.indexOf('aria-label="What the assistant sent"'));
  expect(card).toContain("What it does");
  expect(card).toContain("Read from the staged steps and the model, not from the assistant&#x27;s description.");
  expect(card).toContain(">Deletes<");
  expect(card).toContain(">Exports files<");
  expect(card).toContain("DELETES 1 element (delete_elements)");
  expect(card).toContain("wall a moved 610 mm in y");
  expect(card).not.toContain("&quot;x&quot;");
  expect(html).toContain('aria-label="What the assistant sent"');
  expect(html).toContain("(the agent&#x27;s description)");
  expect(html).toContain('aria-label="Also"');
  expect(html).not.toContain(CONSEQUENCES_HEADING.replace(/'/g, "&#x27;"));
  // No colour of its own: every colour comes from the theme variables.
  expect(card).not.toMatch(/#[0-9a-fA-F]{3,8}\b|style="/);
});

test("without consequences the page keeps the plain lines", () => {
  const html = approvalPage(config, user, item(["Export \"Part\" as glb (1 named element(s))."]));
  expect(html).not.toContain("approval-consequences");
  expect(html).toContain('aria-label="Exactly what changes"');
});

test("free text and ordinary edits cannot present their words as computed consequences", () => {
  const fake = [CONSEQUENCES_HEADING, "Changes nothing in the model."];
  for (const request of [
    { ...item([]), summary: CONSEQUENCES_HEADING },
    item(["A reason", ...fake]),
    { ...item(fake), kind: "edit" as const },
  ]) {
    expect(approvalPage(config, user, request)).not.toContain('data-testid="approval-consequences"');
  }
});
