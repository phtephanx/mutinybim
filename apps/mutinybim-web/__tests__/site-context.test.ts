/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describeSiteContext } from "../../../packages/bim-site-context/__tests__/contract";
import { createApp } from "../src/app";

/** The hosted app with one signed-in person. */
async function start() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-site-context-"));
  const app = createApp({
    port: 0, host: "127.0.0.1", origin: "http://127.0.0.1", dataDir, modelLimit: 3, signupOpen: true, providers: [], quote: null, secure: false,
  }, { editor: false });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const origin = `http://127.0.0.1:${address.port}`;
  const signedUp = await fetch(`${origin}/signup`, {
    method: "POST", redirect: "manual", headers: { origin },
    body: new URLSearchParams({ name: "Sam Example", email: "sam@example.test", password: "correct-horse" }),
  });
  const cookie = signedUp.headers.get("set-cookie")?.match(/mutinybim_session=[^;]+/)?.[0];
  if (!cookie) throw new Error(`Sign-up answered ${signedUp.status} with no session cookie`);
  return {
    origin,
    headers: { cookie, origin },
    async close() {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

describeSiteContext("hosted app", start);

it("answers only a signed-in person", async () => {
  const host = await start();
  try {
    const response = await fetch(`${host.origin}/api/site-context`, {
      method: "POST", redirect: "manual", body: JSON.stringify({ latitudeDeg: 43, longitudeDeg: -80 }),
    });
    expect(response.status).not.toBe(200);
    expect(await response.text()).not.toContain("demGrid");
  } finally {
    await host.close();
  }
});
