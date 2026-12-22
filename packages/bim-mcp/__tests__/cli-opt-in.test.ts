/** @jest-environment node */
import { OPT_IN_ADDONS_ENV } from "@permitzip/bim-kernel/packs";
import { sliceModel } from "@permitzip/bim-script";
import { parseArgs, startCli, starterModel, type CliOptions } from "../src/cli";
import { loadLocalOptInAddOns } from "../src/local/opt-in";
import { localModelAccess } from "../src/local/models";

// Exercise startup without taking ownership of the test process's stdio.
jest.mock("../src/transports", () => ({ serveStdio: async () => ({ close: async () => {} }) }));

it("sends a listed add-on to the runner only in a model slice that pins its version", async () => {
  const before = process.env[OPT_IN_ADDONS_ENV];
  process.env[OPT_IN_ADDONS_ENV] = "@permitzip/bim-pack-tutorial";
  try {
    const cli = await startCli(parseArgs([]) as CliOptions, process.cwd());
    try {
      const model = starterModel("pin-control");
      const pin = { id: "garden", version: "0.1.0" };
      const access = localModelAccess({ server: cli.server, person: "user", runId: "test" });
      const slice = async (modelId: string, packs: typeof pin[]) => {
        await cli.server.seed({ ...model, modelId, settings: { ...model.settings, packs } });
        return access.withModel({}, { project_id: "local", model_id: modelId }, async (s) => sliceModel(s.model(), {}, []).addOns);
      };
      expect(await slice("pinned", [pin])).toContainEqual(pin);
      expect(await slice("unpinned", [])).not.toContainEqual(pin);
      expect(await slice("mismatch", [{ ...pin, version: "0.2.0" }])).not.toContainEqual(pin);
    } finally {
      await cli.close();
    }
  } finally {
    if (before === undefined) delete process.env[OPT_IN_ADDONS_ENV];
    else process.env[OPT_IN_ADDONS_ENV] = before;
  }
});

it("refuses a listed module without an addOnPack export", async () => {
  const before = process.env[OPT_IN_ADDONS_ENV];
  process.env[OPT_IN_ADDONS_ENV] = "zod";
  try {
    await expect(loadLocalOptInAddOns()).rejects.toThrow("zod has no add-on");
  } finally {
    if (before === undefined) delete process.env[OPT_IN_ADDONS_ENV];
    else process.env[OPT_IN_ADDONS_ENV] = before;
  }
});
