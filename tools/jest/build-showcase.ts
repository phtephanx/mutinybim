/**
 * Builds the Showcase for shared-showcase.js, in a process of its own so no
 * test's mocks, spies or installed packs can reach it:
 *   node --import tsx tools/jest/build-showcase.ts <file>
 */
import { randomUUID } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import { encodeMeshFile, isFrozenElements, meshFileBodies, meshFileDigestsOf } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../../packages/bim-first-party/src/seed/showcase";
import { pack } from "./exact-copy.js";

const file = process.argv[2];
if (!file) throw new Error("usage: node --import tsx tools/jest/build-showcase.ts <file>");

const built = createShowcaseDemoModel(`shared-${randomUUID()}`);
const model = { ...built, modelId: "", elements: { ...built.elements } }; // the kernel's element record is a proxy: its reader makes a new one
// Every caller gets the model under its own id, which can't work if a record or setting repeats the one it was built with.
if (JSON.stringify(model).includes(built.modelId)) throw new Error("The Showcase now stores its own model id, so test files can't share one. Take the id out, or remove tools/jest/shared-showcase.js.");
if (isFrozenElements(built.elements)) throw new Error("The Showcase build now returns committed elements. Make shared-showcase.js use freezeElements.");

// The build also loads the mesh files its parts are drawn from into this process, so they go with the model.
const meshFiles = meshFileDigestsOf(built.elements).map((digest) => {
  const mesh = meshFileBodies.exactMesh(digest);
  if (!mesh) throw new Error(`The Showcase names a mesh file its build didn't load: ${digest}`);
  return [digest, Buffer.from(encodeMeshFile(mesh.positions, mesh.indices)).toString("base64")];
});

// Renamed into place, so a reader never sees half a file, even when two workers build at once.
const partial = `${file}.${randomUUID()}`;
writeFileSync(partial, pack({ model, meshFiles }));
renameSync(partial, file);
