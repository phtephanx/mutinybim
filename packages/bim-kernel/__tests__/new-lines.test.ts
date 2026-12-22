/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hitsIn, newHits, tooHigh, whereNew } from "./new-lines";

const OLD = "bad one\nfine\nbad two\n";
const NEW = "bad one\nbad three\nfine\nbad two\n";

let root: string;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, stdio: "pipe" });
const save = (text: string) => writeFileSync(path.join(root, "a.ts"), text);
const where = (was: number) => {
  const hits = hitsIn("a.ts", NEW, [/bad/g]);
  return whereNew({ file: "a.ts", was, hits }, root);
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "new-lines-"));
  git("init", "-q", "-b", "main");
  save(OLD);
  git("add", ".");
  git("commit", "-qm", "Base");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("names only the line the branch added, committed or not", () => {
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  save(NEW);
  expect(where(2)).toEqual(["  a.ts:2: bad three"]);
  git("commit", "-qam", "Add one");
  expect(where(2)).toEqual(["  a.ts:2: bad three"]);
});

it("counts every line of a file Git doesn't track yet", () => {
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  writeFileSync(path.join(root, "b.ts"), "bad\n");
  const added = hitsIn("b.ts", "bad\n", [/bad/g]);
  expect(newHits([...hitsIn("a.ts", OLD, [/bad/g]), ...added], 1, root)).toEqual(added);
});

it("compares with the first parent when CI checked out a merge without origin/main", () => {
  git("switch", "-qc", "branch");
  save(NEW);
  git("commit", "-qam", "Add one");
  git("switch", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "Merge", "branch");
  expect(where(2)).toEqual(["  a.ts:2: bad three"]);
});

it("lists every match, with the counts, when Git can't tell which is new", () => {
  save(NEW);
  expect(where(2)).toEqual(["  a.ts went from 2 to 3. Look for what you added among:", "  a.ts:1: bad one", "  a.ts:2: bad three", "  a.ts:4: bad two"]);
  expect(where(0)).toEqual(["  a.ts:1: bad one", "  a.ts:2: bad three", "  a.ts:4: bad two"]);
});

it("keeps line numbers across CRLF, blank lines, multiline matches and a fresh pattern", () => {
  const hits = hitsIn("x", "one\r\n\ntwo\nthree\n", [/two\nthree|three/g, /one|three/g, /$/g]);
  expect(hits.map(({ line, text }) => [line, text])).toEqual([[3, "two"], [1, "one"], [4, "three"], [5, ""]]);
});

it("asks for a lower baseline when one allows more than the code has, even if the file is gone", () => {
  const text = tooHigh({ "a.ts": 3, "gone.ts": 1, "same.ts": 2, "over.ts": 1 }, { "a.ts": 2, "same.ts": 2, "over.ts": 5 }, "Run `npm run lower`.");
  expect(text?.split("\n").slice(1)).toEqual(["  a.ts: allows 3, the code has 2", "  gone.ts: allows 1, the code has 0"]);
  expect(text).toContain("Run `npm run lower`.");
  expect(tooHigh({ "same.ts": 2, "over.ts": 1 }, { "same.ts": 2, "over.ts": 5 }, "")).toBeNull();
});
