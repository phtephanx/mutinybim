/** @jest-environment node */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../../..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

it.each(fs.readdirSync(path.join(root, ".agents/skills")))("links the %s skill for Claude Code", (skill) => {
  const link = `.claude/skills/${skill}`;
  const target = `../../.agents/skills/${skill}`;
  // Ask Git, because Windows may check a link out as a text file. 120000 is a symlink.
  const linked = git("ls-files", "-s", link).startsWith("120000 ") && git("show", `:${link}`) === target;
  if (!linked) throw new Error(`Claude Code can't find this skill. Run: ln -sfn ${target} ${link} && git add ${link}`);
});
