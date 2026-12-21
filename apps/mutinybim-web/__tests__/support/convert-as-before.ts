// SPDX-License-Identifier: Apache-2.0
// Converts an IFC to Fragments the way links were converted before openings
// and their void and fill relations were kept, so a test can read a link that
// was made then.
//
//   node --import tsx convert-as-before.ts <in.ifc> <out.frag>
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as FRAGS from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";
import { EXTRA_IFC_CLASSES, EXTRA_IFC_RELATIONS } from "@permitzip/bim-viewer-3d/ifc-import";

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error("usage: convert-as-before.ts <in.ifc> <out.frag>");
const added = new Set<number>([WEBIFC.IFCOPENINGELEMENT, WEBIFC.IFCOPENINGSTANDARDCASE, WEBIFC.IFCRELVOIDSELEMENT, WEBIFC.IFCRELFILLSELEMENT]);
const importer = new FRAGS.IfcImporter();
for (const cls of EXTRA_IFC_CLASSES) if (!added.has(cls)) importer.classes.abstract.add(cls);
for (const [relation, names] of EXTRA_IFC_RELATIONS) if (!added.has(relation) && !importer.relations.has(relation)) importer.relations.set(relation, { ...names });
importer.wasm = { absolute: true, path: path.dirname(createRequire(import.meta.url).resolve("web-ifc")) + path.sep };
const bytes = await readFile(input);
await writeFile(output, await importer.process({ bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) }), { flag: "wx" });
