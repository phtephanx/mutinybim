/** Says how to fix a script example that isn't listed or whose generated copy is out of date. */
import { readFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const ABOUT = "the ABOUT list in packages/bim-script/src/examples.ts";
const DOCS = "run `npm run docs` and commit the result.";

/**
 * Throws the fix when `sources` (examples.generated.ts) doesn't match the
 * scripts `names` in `dir`. `listed`: the catalogue's names, for scripts that
 * need an entry there.
 */
export function requireCurrentExamples(dir: string, names: readonly string[], sources: Readonly<Record<string, string>>, listed?: readonly string[]): void {
  const folder = path.relative(REPO_ROOT, dir).split(path.sep).join("/");
  const unlisted = listed ? names.filter((name) => !listed.includes(name)) : [];
  if (unlisted.length > 0) throw new Error(`Add ${unlisted.join(", ")} to ${ABOUT}. Every script in ${folder} needs an entry there. Then ${DOCS}`);
  const gone = (listed ?? Object.keys(sources)).filter((name) => !names.includes(name));
  if (gone.length > 0) throw new Error(`${folder} has no script named ${gone.join(", ")}. ${listed ? `Remove it from ${ABOUT}, then` : "To update examples.generated.ts,"} ${DOCS}`);
  const stale = names.filter((name) => sources[name] !== readFileSync(path.join(dir, `${name}.ts`), "utf8").replace(/\r\n/g, "\n"));
  if (stale.length > 0) {
    throw new Error([
      "packages/bim-script/src/examples.generated.ts is out of date. Run `npm run docs` and commit the result. These examples aren't in it as written:",
      ...stale.map((name) => `  ${folder}/${name}.ts`),
    ].join("\n"));
  }
}
