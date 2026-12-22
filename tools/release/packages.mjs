// The packages a release publishes: every workspace under packages/ plus the
// model server. One version for all of them (the release tag, without its "v").
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const REGISTRY = "https://npm.pkg.github.com";

export function publishableDirs(root = ROOT) {
  const packages = fs
    .readdirSync(path.join(root, "packages"), { withFileTypes: true })
    .filter((d) => {
      if (!d.isDirectory()) return false;
      const manifestPath = path.join(root, "packages", d.name, "package.json");
      if (!fs.existsSync(manifestPath)) return false;
      return JSON.parse(fs.readFileSync(manifestPath, "utf8")).private !== true;
    })
    .map((d) => `packages/${d.name}`)
    .sort();
  return [...packages, "services/bim-authority"];
}

export const readManifest = (dir) => JSON.parse(fs.readFileSync(path.join(ROOT, dir, "package.json"), "utf8"));
export const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

// Install only what consumers get by default. Explicitly packing an optional
// peer can hide a missing dependency in a runner that bundles the whole kit.
export function requiredPackageDirs(names) {
  const entries = new Map(publishableDirs().map((folder) => {
    const manifest = readManifest(folder);
    return [manifest.name, { folder, manifest }];
  }));
  const queue = [...names];
  const folders = new Set();
  for (const name of queue) {
    const entry = entries.get(name);
    if (!entry) throw new Error(`No publishable workspace for ${name}.`);
    if (folders.has(entry.folder)) continue;
    folders.add(entry.folder);
    const { dependencies, peerDependencies, peerDependenciesMeta, optionalDependencies } = entry.manifest;
    const required = Object.keys(dependencies ?? {}).filter((dep) => !optionalDependencies?.[dep]);
    const peers = Object.keys(peerDependencies ?? {}).filter((dep) => !peerDependenciesMeta?.[dep]?.optional);
    for (const dep of [...required, ...peers]) {
      if (dep.startsWith("@permitzip/") && !queue.includes(dep)) queue.push(dep);
    }
  }
  return [...folders].sort();
}
