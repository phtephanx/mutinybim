/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { createServer } from "node:http";
import type { SiteContextHandlerOptions } from "@permitzip/bim-site-context";
import { describeSiteContext } from "../../bim-site-context/__tests__/contract";
import { createLocalSiteContextHandler } from "../src/site-context";

async function start(options?: SiteContextHandlerOptions) {
  const handler = createLocalSiteContextHandler(options);
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

describeSiteContext("dev server", () => start());

it("reads terrain from Copernicus when BIM_DEM_SOURCE asks for it", async () => {
  const saved = process.env.BIM_DEM_SOURCE;
  process.env.BIM_DEM_SOURCE = "copernicus-glo30";
  const providers = new Set<string>();
  const host = await start({
    liveEnabled: true,
    fetchImpl: async (input) => {
      providers.add(new URL(String(input)).hostname);
      return new Response(null, { status: 503 });
    },
  });
  try {
    const response = await fetch(`${host.origin}/api/site-context`, {
      method: "POST", body: JSON.stringify({ latitudeDeg: 43.5, longitudeDeg: -79.5, layers: ["terrain"] }),
    });
    expect(await response.json()).toMatchObject({ provider: "copernicus-glo30", demCoverage: { status: "unavailable" } });
    expect([...providers]).toEqual(["copernicus-dem-30m.s3.amazonaws.com"]);
  } finally {
    await host.close();
    if (saved === undefined) delete process.env.BIM_DEM_SOURCE;
    else process.env.BIM_DEM_SOURCE = saved;
  }
});
