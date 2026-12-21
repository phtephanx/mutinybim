import { z } from "zod";
import { COMMAND_POINT } from "@permitzip/bim-kernel";
import { contribute, definePack } from "@permitzip/bim-kernel/packs";
import { addOnPack as base } from "../../../bim-script-runner/__tests__/fixtures/opt-in-addon";

const type = "optintest_edit";
export const addOnPack = definePack(base.manifest, [
  ...base.contributions,
  contribute(COMMAND_POINT, [{
    type, schema: z.object({ type: z.literal(type), optintest_marker: z.string() }),
    execute() { throw new Error("Discovery must not run a command"); },
  }]),
]);
