import { tmpdir } from "node:os";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { installModelSetupHost } from "@permitzip/bim-kernel";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { createLocalHost, serveStdio, startInMemoryModelServer } from "@permitzip/bim-mcp/local";
import { localToolPacks } from "@permitzip/bim-mcp-packs";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { addOnPack } from "./discovery-add-on";

// Carry the same synthetic pack in the host and its separately bundled child.
installFirstPartyAddOns();
installModelSetupHost(() => [addOnPack], { resolveSettingsPins: true });
const repoRoot = process.cwd();
const runner = new LocalScriptRunner({ repoRoot, optInAddOns: ["./packages/bim-mcp/__tests__/fixtures/discovery-add-on.ts"] });
const host = createLocalHost({ server: startInMemoryModelServer(), repoRoot, runner, readOnly: true });
void serveStdio(() => createBimToolServer({ host, schemas: LOCAL_SCHEMAS, packs: [localToolPacks(host, tmpdir())] }));
