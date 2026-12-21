// SPDX-License-Identifier: Apache-2.0
import * as library from "@permitzip/bim-library";
import * as editor from "@permitzip/bim-library/editor";

it("shares editor bindings with the full library without exposing provider tools", () => {
  expect(Object.keys(editor).sort()).toEqual([
    "EQUIPMENT_LIST_CLASSES", "SPACE_USE_RATE_TARGETS", "STANDARD_NOTE_SETS",
    "baselineParameterFields", "builtinLibraryBundle", "equipmentListDefinition",
    "keynoteTableItemSchema", "partDefinitionHash", "sharedFieldItemSchema",
    "spaceUseCatalog", "spaceUseRateTargets",
  ]);
  for (const key of Object.keys(editor) as (keyof typeof editor)[]) {
    expect(editor[key]).toBe(library[key]);
  }
});
