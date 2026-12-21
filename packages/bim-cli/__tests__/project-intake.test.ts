/** @jest-environment node */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { runProjectIntake } from "../src/project-intake";

test("an owner needs explicit v2 on a board and never changes brief flags", async () => {
  const input = {
    project: "Synthetic workspace", inventory: [], confirmations: [],
    requirements: [{ id: "plan", label: "Plan", discipline: "structure", expectedKind: "editable", candidateCode: "PLAN", owner: "Designer" }],
  };
  const output: string[] = [];
  const io = { readFile: async () => Buffer.from(JSON.stringify(input)), stdout: (value: string) => output.push(value) };
  const args = ["board", "board.json"];
  await expect(runProjectIntake(args, io)).rejects.toThrow("Choose v2");
  await expect(runProjectIntake([...args, "--v2", "--v2"], io)).rejects.toThrow("mutiny intake");
  await expect(runProjectIntake(["brief", "brief.json", "--v2"], io)).rejects.toThrow("mutiny intake");
  expect(output).toEqual([]);
  await runProjectIntake([...args, "--v2", "--json"], io);
  expect(JSON.parse(output[0] ?? "")).toMatchObject({
    schema: "project-intake-board/v2", counts: { requirements: { missing: 1 }, requirementsWithoutOwner: 0 },
    requirements: [{ owner: "Designer", status: "missing" }],
  });
});

test("the actual CLI prints candidates and an audience-scoped Markdown brief without reading or writing referenced files", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "mutiny-intake-cli-"));
  const cwd = resolve(__dirname, "../../..");
  const source = { id: "reference-not-a-path", revision: "02", sha256: `sha256:${"a".repeat(64)}` };
  const inventory = {
    project: "Synthetic workspace",
    inventory: [{ pin: source, name: "Synthetic editable", project: "Synthetic workspace", group: "editable", codeHint: "PLAN", opened: "complete" }],
    requirements: [{ id: "plan", label: "Approved plan", discipline: "structure", expectedKind: "editable", candidateCode: "PLAN" }],
    confirmations: [],
  };
  const board = join(tmp, "board.json"), brief = join(tmp, "brief.json");
  const run = (...args: string[]) => execFileSync(process.execPath, ["packages/bim-cli/bin/mutiny.mjs", "intake", ...args], { cwd, encoding: "utf8", timeout: 45_000 });
  try {
    const raw = JSON.stringify(inventory);
    await writeFile(board, raw);
    expect(JSON.parse(run("board", board, "--json")).requirements).toMatchObject([{ id: "plan", status: "candidate" }]);
    await writeFile(brief, JSON.stringify({
      intake: { ...inventory, confirmations: [{ requirementId: "plan", pin: source, reviewedBy: "Synthetic reviewer" }] },
      discipline: "structure", scope: ["Coordinate the opening"], permission: "preview-and-ask", decisions: [], importedInstructions: "truncated",
      facts: [{ id: "a", field: "Clearance", statement: "Use the reviewed opening.", discipline: "structure", basis: source, visibility: "discipline" },
        { id: "b", field: "Private", statement: "PRIVATE FIXTURE TEXT", discipline: "structure", basis: source, visibility: "internal" }],
    }));
    const markdown = run("brief", brief, "--markdown");
    expect(markdown).toContain("Use the reviewed opening.");
    expect(markdown).toContain("Unseen instructions were not reviewed.");
    expect(markdown).not.toContain("PRIVATE FIXTURE TEXT");
    expect((await readdir(tmp)).sort()).toEqual(["board.json", "brief.json"]);
    expect(await readFile(board, "utf8")).toBe(raw);
  } finally {
    if (/^mutiny-intake-cli-[a-zA-Z0-9]+$/.test(relative(tmpdir(), tmp))) await rm(tmp, { recursive: true, force: true });
  }
}, 120_000);
