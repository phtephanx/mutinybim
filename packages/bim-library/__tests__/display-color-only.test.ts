/**
 * @jest-environment node
 *
 * A material whose colour is for display only (`displayColorOnly`) keeps the mark on its way to a library and back
 * into a model, as a copy between projects goes.
 */
import { libraryMaterialBody, projectMaterialEntryFromLibrary, projectMaterialEntrySchema, type MaterialDef } from "@permitzip/bim-kernel";
import { materialDefFromItem, materialItemSchema } from "../src";

const shown: MaterialDef = { id: "project.red_clay", name: "Red clay", color: "#cc331a", displayColorOnly: true };

it("a library item holds the mark, and the model's copy keeps it", () => {
  const item = materialItemSchema.parse({ id: "red-clay", revision: 1, key: "firm:red_clay", name: "Red clay", color: "#cc331a", displayColorOnly: true });
  expect(materialDefFromItem(item).displayColorOnly).toBe(true);
  const copy = projectMaterialEntryFromLibrary(materialDefFromItem(item));
  expect(copy?.entry).toMatchObject({ displayColorOnly: true });
  expect(projectMaterialEntrySchema.safeParse(copy?.entry).success).toBe(true);
});

it("a model's material saved to a library carries it, and one without it carries nothing", () => {
  const body = (def: MaterialDef) => libraryMaterialBody(def, { scope: "personal" }).material as Record<string, unknown>;
  expect(body(shown).displayColorOnly).toBe(true);
  expect("displayColorOnly" in body({ ...shown, displayColorOnly: undefined })).toBe(false);
});
