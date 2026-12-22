/** @jest-environment node */
import { readConfig } from "../src/config";
import { openDb } from "../src/db";
import { createLinkedHosts, linkedRefusal, readLinkKeys } from "../src/linked-hosts";

const detail = "synthetic-private-diagnostic";
const keys = readLinkKeys({ MUTINYBIM_WEB_LINK_KEY: "k".repeat(48) });

async function fixture(issuer: string, token?: string) {
  const models = { label: "Example", scope: "models", list: "https://models.example/list", mcp: "https://models.example/mcp", revoke: "https://accounts.example/revoke", token };
  const settings = { id: "sample", label: "Sample", clientId: "sample-client", issuer, models };
  const config = readConfig({ MUTINYBIM_WEB_PROVIDERS: JSON.stringify([settings]) });
  const db = openDb(":memory:");
  const user = await db.createUser({ id: "a", displayName: "Sam", email: "sam@example.com", passwordHash: null });
  await db.linkIdentity(settings.id, "s", user.id);
  const requests: { url: string; redirect?: RequestRedirect }[] = [];
  const control = { issuer, discovered: issuer + "/token", refuse: false, refresh: false };
  const hosts = createLinkedHosts({ config, db, keys, fetchImpl: async (url, init) => {
    requests.push({ url, redirect: init?.redirect });
    if (url.startsWith(issuer + "/.well-known/")) return Response.json({ issuer: control.issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: control.discovered });
    if (url === models.list) return control.refresh ? new Response(null, { status: 401 }) : Response.json({ subject: "s", models: [{ id: "model", project_id: "project", label: "Example" }] });
    if (url === models.revoke || url === models.mcp) throw new Error(detail);
    if (control.refuse || control.refresh) return Response.json({ error: detail, error_description: detail }, { status: 400 });
    return Response.json({ access_token: "access", refresh_token: "refresh" });
  } });
  const provider = hosts.provider(settings.id);
  if (!provider) throw new Error("Missing test provider");
  return { db, user, requests, control, hosts, provider, connect: () => hosts.finish(provider, user, "code", "verifier") };
}

test("a discovered token address cannot move the linked code to a different origin", async () => {
  const { db, requests, control, connect } = await fixture("https://login.example");
  try {
    control.discovered = "https://another.example/token";
    await expect(connect()).rejects.toThrow();
    expect(requests.map(r => r.url)).toEqual(["https://login.example/.well-known/oauth-authorization-server"]);
  } finally { await db.close(); }
});

test("a configured token service can differ from the issuer, and no linked request follows redirects", async () => {
  const token = "https://accounts.example/pass";
  const { db, user, requests, control, hosts, provider, connect } = await fixture("https://signin.example", token);
  const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
  const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    control.refuse = true;
    await expect(connect()).rejects.not.toThrow(detail);
    control.refuse = false;
    await connect();
    const [row] = await db.linkedModelsOf(user.id, provider.id);
    if (!row) throw new Error("Missing test model");
    const reply = await hosts.call(user, row, "bim_model_summary", {}, { agentName: "Example", runId: "one" })
      .catch((err: unknown) => linkedRefusal(err, row.alias_id));
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain(detail);
    await hosts.unlink(user, provider);
    expect(await db.linkedGrant(user.id, provider.id)).toBeNull();
    await connect();
    control.refresh = true;
    expect((await hosts.view(user, provider, { fresh: true })).state).toBe("reconnect");
    expect((await db.linkedGrant(user.id, provider.id))?.last_error).not.toContain(detail);
    expect(JSON.stringify([log.mock.calls, warn.mock.calls], (_, value) => value instanceof Error ? value.message : value)).not.toContain(detail);
    expect(requests.filter(r => r.url === provider.models.revoke)).toHaveLength(2);
    expect(requests.some(r => r.url === provider.models.mcp)).toBe(true);
    expect(requests.at(-1)?.url).toBe(token);
    expect(requests.every(r => r.redirect === "error")).toBe(true);
  } finally {
    log.mockRestore();
    warn.mockRestore();
    await db.close();
  }
});

test("the local development issuer can still serve its own token endpoint", async () => {
  const { db, requests, connect } = await fixture("http://127.0.0.1:3456");
  try {
    await connect();
    expect(requests[1]).toEqual({ url: "http://127.0.0.1:3456/token", redirect: "error" });
  } finally { await db.close(); }
});

test("an inconsistent discovery issuer cannot receive the link", async () => {
  const { db, requests, control, connect } = await fixture("https://issuer.example");
  try {
    control.issuer = "https://other.example";
    await expect(connect()).rejects.toThrow("different sign-in provider");
    expect(requests).toHaveLength(1);
  } finally { await db.close(); }
});

test("reject configured pass addresses with user info, fragments or remote plain HTTP", async () => {
  for (const url of ["https://name@tokens.example/pass", "https://tokens.example/pass#fragment", "http://tokens.example/pass"]) {
    await expect(fixture("https://login.example", url)).rejects.toThrow("models.token");
  }
});
