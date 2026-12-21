// SPDX-License-Identifier: Apache-2.0
import { resolve } from "node:path";
import { disciplineBriefMarkdown, prepareDisciplineBrief, projectIntakeBoard } from "@permitzip/bim-kernel";
import type { MutinyIo } from "./cli";

const help = `mutiny intake
  intake board <inventory.json> [--json] [--v2]
  intake brief <brief-input.json> [--json | --markdown]

Use --v2 for requirement owners and counts. Without it the board keeps its v1 receipt.
Both commands only print local previews. They open no referenced documents, exchange no messages and edit no model.
`;

export async function runProjectIntake(args: readonly string[], io: Pick<MutinyIo, "readFile" | "stdout">): Promise<number> {
  const [action, file, ...flags] = args;
  if (!action || ["help", "-h", "--help"].includes(action)) { io.stdout(help); return 0; }
  const options = new Set(flags);
  const allowed = action === "board" ? ["--json", "--v2"] : ["--json", "--markdown"];
  if (!["board", "brief"].includes(action) || !file || file.startsWith("-") || flags.length !== options.size
      || flags.some((flag) => !allowed.includes(flag)) || (action === "brief" && flags.length > 1)) throw new Error(help);
  const input: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await io.readFile(resolve(file))));
  if (action === "board") {
    const board = options.has("--v2") ? projectIntakeBoard(input, "v2") : projectIntakeBoard(input);
    io.stdout(JSON.stringify(board, null, 2));
  } else {
    const brief = prepareDisciplineBrief(input);
    io.stdout(flags[0] === "--markdown" ? disciplineBriefMarkdown(brief) : JSON.stringify(brief, null, 2));
  }
  return 0;
}
