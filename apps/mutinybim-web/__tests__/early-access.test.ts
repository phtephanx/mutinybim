/** @jest-environment node */
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { createApp, type App, type AppOptions } from "../src/app";
import type { WebConfig } from "../src/config";
import type { Mail } from "../src/mailer";

type Provider = NonNullable<AppOptions["earlyAccess"]>;
type Status = Awaited<ReturnType<Provider["status"]>>;
type Choice = Parameters<Provider["respond"]>[1];

const offer = {
  name: "Studio preview", description: "Try the new drawing tools.", benefit: "Get help with your first drawing.",
  workshop: "One online workshop", requirements: "Bring a sample drawing.", organizer: "Example Studio",
  roles: ["Designer", "Reviewer"],
};
const profile = { name: "Bea Example", email: "bea@example.test", role: "Designer", firm: "North Studio", interest: "Floor plans" };
const route = "/early-access";
const join = { ...profile, action: "join", consent: "yes" };
let app: App;
let base: string;
let dataDir: string;
const sent: Mail[] = [];

function provider() {
  const states = new Map<string, Status>();
  return {
    offer,
    status: jest.fn(async (id: string): Promise<Status> => states.get(id) ?? { state: "invite" }),
    respond: jest.fn(async (id: string, choice: Choice) => {
      if (choice.action === "join") states.set(id, { state: "joined", profile: choice.profile });
      else states.set(id, { state: choice.action === "later" ? "later" : "declined" });
    }),
  };
}

async function start(earlyAccess?: Provider) {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-early-access-"));
  const config = (port: number): WebConfig => ({
    port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 3, signupOpen: true,
    providers: [], quote: null, secure: false,
  });
  const probe = createApp(config(0), { editor: false });
  await probe.listen();
  const port = (probe.server.address() as AddressInfo).port;
  await probe.close();
  base = config(port).origin;
  app = createApp(config(port), { editor: false, mailer: { async send(mail) { sent.push(mail); } }, ...(earlyAccess && { earlyAccess }) });
  await app.listen();
}

afterEach(async () => {
  await app?.close();
  sent.length = 0;
  await rm(dataDir, { recursive: true, force: true });
});

function get(url: string, cookie = "") {
  return fetch(base + url, { headers: { cookie }, redirect: "manual" });
}

function post(url: string, form: Record<string, string>, cookie = "", origin = base) {
  return fetch(base + url, { method: "POST", headers: { cookie, origin }, body: new URLSearchParams(form), redirect: "manual" });
}

async function signUp(email = profile.email, confirm = true) {
  const reply = await post("/signup", { name: profile.name, email, password: "correct-horse" });
  expect(reply.status).toBe(303);
  const cookie = reply.headers.getSetCookie().find(c => c.startsWith("mutinybim_session="))?.split(";")[0];
  const user = await app.db.userByEmail(email);
  if (!cookie || !user) throw new Error("Sign-up did not establish an account and session");
  if (confirm) {
    await app.settled();
    const link = sent.find(m => m.to === email)?.text.match(/\/confirm\/[A-Za-z0-9_-]+/)?.[0];
    if (!link) throw new Error("No confirmation link");
    expect((await post(link, {}, cookie)).status).toBe(303);
  }
  return { cookie, account: user.id };
}

test("a server without an offer keeps the ordinary models page and has no enrollment route", async () => {
  await start();
  const { cookie, account } = await signUp();
  const models = await get("/models", cookie);
  expect(models.status).toBe(200);
  expect(await models.text()).not.toContain(route);
  expect((await get(route, cookie)).status).toBe(404);
  expect((await post(route, { ...join, account }, cookie)).status).toBe(404);
});

test("sign-in, invitation and skip links never submit a choice", async () => {
  const host = provider();
  await start(host);
  const signedOut = await get(route);
  expect(signedOut.status).toBe(303);
  expect(signedOut.headers.get("location")).toBe("/login?return_to=%2Fearly-access");
  expect((await post(route, { ...join, account: "missing" })).status).toBe(303);
  expect(host.status).not.toHaveBeenCalled();
  const { cookie, account } = await signUp();
  const models = await (await get("/models", cookie)).text();
  expect(models).toContain(offer.description);
  expect(models).toContain('href="/early-access"');
  expect(models).toContain('href="/early-access?skip=1"');
  const page = await (await get(route, cookie)).text();
  for (const text of [offer.name, offer.benefit, offer.workshop, offer.requirements, offer.organizer, profile.email, account]) {
    expect(page).toContain(text);
  }
  expect(page).toContain('name="consent"');
  expect(page).not.toMatch(/<input(?=[^>]*name="consent")[^>]*checked/);
  expect(await (await get(route + "?skip=1", cookie)).text()).toContain('value="decline"');
  expect(host.respond).not.toHaveBeenCalled();
  expect(host.status).toHaveBeenCalledWith(account);
});

test("rejects cross-site submissions, a stale account form and unconfirmed addresses", async () => {
  const host = provider();
  await start(host);
  const { cookie, account } = await signUp();
  const pat = await signUp("pat@example.test", false);
  expect((await post(route, { ...join, account }, cookie, "https://other.example")).status).toBe(403);
  const noOrigin = await fetch(base + route, {
    method: "POST", headers: { cookie }, body: new URLSearchParams({ ...join, account }), redirect: "manual",
  });
  expect(noOrigin.status).toBe(403);
  for (const action of ["join", "decline", "later", "withdraw"]) {
    expect((await post(route, { ...join, action, account }, pat.cookie)).status).toBeGreaterThanOrEqual(400);
  }
  const blocked = await post(route, { ...join, email: "pat@example.test", account: pat.account }, pat.cookie);
  expect(blocked.status).toBeGreaterThanOrEqual(400);
  const unconfirmed = await (await get(route, pat.cookie)).text();
  expect(unconfirmed).toContain("Confirm your email in Settings");
  expect(unconfirmed).not.toContain('name="consent"');
  expect(host.respond).not.toHaveBeenCalled();
});

test("requires consent, an offered role, name, firm and the signed-in email", async () => {
  const host = provider();
  await start(host);
  const { cookie, account } = await signUp();
  for (const invalid of [{ consent: "" }, { role: "Unlisted" }, { name: " " }, { firm: " " }, { email: "pat@example.test" }]) {
    const response = await post(route, { ...join, account, ...invalid }, cookie);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  }
  expect(host.respond).not.toHaveBeenCalled();
});

test("stores only the submitted profile for this account and lets the person withdraw", async () => {
  const host = provider();
  await start(host);
  const { cookie, account } = await signUp();
  const pat = await signUp("pat@example.test");
  const joined = await post(route, { ...join, account, workshopReady: "yes" }, cookie);
  expect(joined.status).toBe(303);
  expect(joined.headers.get("location")).toBe(route);
  expect(host.respond).toHaveBeenCalledWith(account, { action: "join", profile: { ...profile, workshopReady: true } });
  const saved = await (await get(route, cookie)).text();
  expect(saved).toContain('value="withdraw"');
  const edit = await (await get(route + "?edit=1", cookie)).text();
  expect(edit).toContain(profile.firm);
  expect(edit).toContain(profile.interest);
  expect(await (await get(route + "?edit=1", pat.cookie)).text()).not.toContain(profile.firm);
  expect((await post(route, { account, action: "withdraw" }, cookie)).status).toBe(303);
  expect(host.respond).toHaveBeenLastCalledWith(account, { action: "withdraw" });
  expect(host.respond).toHaveBeenCalledTimes(2);
});

test("workshop and interest are optional, and later and decline need no profile", async () => {
  const host = provider();
  await start(host);
  const { cookie, account } = await signUp();
  for (const action of ["later", "decline"]) {
    const reply = await post(route, { account, action }, cookie);
    expect(reply.status).toBe(303);
    expect(reply.headers.get("location")).toBe("/models?early=" + action);
    expect(await (await get("/settings", cookie)).text()).toContain('href="/early-access"');
    expect(host.respond).toHaveBeenLastCalledWith(account, { action });
    expect(await (await get("/models", cookie)).text()).not.toContain('href="/early-access?skip=1"');
  }
  const { name, email, role, firm } = profile;
  expect((await post(route, { name, email, role, firm, action: "join", consent: "yes", account }, cookie)).status).toBe(303);
  expect(host.respond).toHaveBeenLastCalledWith(account, { action: "join", profile: { ...profile, interest: "", workshopReady: false } });
});

test("an unavailable offer leaves models usable, with a recovery path after a failed save", async () => {
  const host = provider();
  await start(host);
  const { cookie, account } = await signUp();
  const failure = new Error("internal provider details");
  host.status.mockRejectedValueOnce(failure);
  const models = await get("/models", cookie);
  expect(models.status).toBe(200);
  expect(await models.text()).not.toContain(failure.message);
  host.status.mockRejectedValueOnce(failure);
  const unavailable = await get(route, cookie);
  expect(unavailable.status).toBe(503);
  expect(await unavailable.text()).toContain('href="/models"');
  host.respond.mockRejectedValueOnce(failure);
  const failed = await post(route, { ...join, account }, cookie);
  expect(failed.status).toBeGreaterThanOrEqual(500);
  const page = await failed.text();
  expect(page).not.toContain(failure.message);
  expect(page).toMatch(/try again|retry/i);
  expect((await post(route, { ...join, account }, cookie)).status).toBe(303);
  expect(host.respond).toHaveBeenCalledTimes(2);
});

test("a stale return link cannot announce removal or a reminder after joining", async () => {
  const host = provider();
  await start(host);
  const { cookie, account } = await signUp();
  await post(route, { ...join, account }, cookie);
  for (const action of ["withdraw", "later", "decline"]) {
    const models = await (await get("/models?early=" + action, cookie)).text();
    expect(models).not.toMatch(/off the list|signup details|two weeks|Invitation dismissed/);
  }
  expect(host.respond).toHaveBeenCalledTimes(1);
});

test("a changed or unconfirmed address pauses invitations and still allows withdrawal", async () => {
  const host = provider();
  await start(host);
  const previous = { ...profile, workshopReady: false };
  for (const confirmed of [true, false]) {
    const email = confirmed ? "new@example.test" : "pending@example.test";
    const { cookie, account } = await signUp(email, confirmed);
    host.status.mockResolvedValueOnce({ state: "joined", profile: previous });
    const page = await (await get(route, cookie)).text();
    expect(page).toContain("Invitations are paused");
    expect(page).not.toContain(previous.email);
    expect(page).toContain(confirmed ? email : "Confirm your email in Settings");
    expect(page.includes("Edit details")).toBe(confirmed);
    expect(page).toContain("Remove my details");
    expect((await post(route, { action: "withdraw", account }, cookie)).status).toBe(303);
    expect(host.respond).toHaveBeenLastCalledWith(account, { action: "withdraw" });
  }
});
