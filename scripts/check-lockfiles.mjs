// `npm ci` accepts a lockfile whose copy of a package.json is stale as long as the
// installed version still fits. The next `npm install` then rewrites it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const roots = ["", "services/bim-authority", "tools/docs-site"];
const fields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta"];
// npm 10, which comes with Node 22, drops the `libc` fields newer versions write.
const install = "npx npm@11 install --package-lock-only --ignore-scripts";

const read = (...path) => JSON.parse(readFileSync(join(...path), "utf8"));
const show = (value) => value === undefined ? "missing" : JSON.stringify(value);

function workspaces(root, patterns = []) {
  return patterns.flatMap((pattern) => {
    const parent = pattern.replace(/\/\*$/, "");
    if (parent === pattern || parent.includes("*")) throw new Error(`scripts/check-lockfiles.mjs can't read the workspace pattern "${pattern}".`);
    return readdirSync(join(root, parent)).map((name) => `${parent}/${name}`)
      .filter((dir) => existsSync(join(root, dir, "package.json")));
  });
}

function problems(root) {
  const { packages } = read(root, "package-lock.json");
  const dirs = ["", ...workspaces(root, read(root, "package.json").workspaces)];
  const found = Object.keys(packages)
    .filter((dir) => !dirs.includes(dir) && !/(^|\/)node_modules\//.test(dir))
    .map((dir) => `${dir} is in the lockfile but is no longer a workspace`);
  for (const dir of dirs) {
    const manifest = read(root, dir, "package.json");
    const locked = packages[dir];
    const file = join(root, dir, "package.json");
    if (!locked) {
      found.push(`${file} is missing from the lockfile`);
      continue;
    }
    const compare = (label, wanted, actual) => {
      if (show(wanted) !== show(actual)) found.push(`${file} ${label}: ${show(wanted)}, lockfile: ${show(actual)}`);
    };
    compare("version", manifest.version, locked.version);
    for (const field of fields) {
      const wanted = manifest[field] ?? {};
      const actual = locked[field] ?? {};
      for (const name of new Set([...Object.keys(wanted), ...Object.keys(actual)])) {
        compare(`${field} ${name}`, wanted[name], actual[name]);
      }
    }
  }
  return found;
}

for (const root of roots) {
  const found = problems(root);
  if (!found.length) continue;
  const command = root ? `${install} --prefix ${root}` : install;
  // ci-report.cjs shows this line and the indented list on the pull request.
  console.error(`${join(root, "package-lock.json")} is out of step with package.json. Run \`${command}\` and commit the lockfile. ${found.length} problem(s):`);
  for (const problem of found) console.error(`  ${problem}`);
  process.exitCode = 1;
}
if (!process.exitCode) console.log("Every lockfile matches its package.json files.");
