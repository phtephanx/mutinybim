// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { MAX_VIEW_HIDDEN_ELEMENTS } from "./documents";
import { ELEMENT_ID_MAX_LENGTH } from "./ids";
import { referenceDisplaySchema } from "./reference-display";

// A custom merge choice writes the view directly. Give it the same limits as
// the authoring commands without making the merge depend on command handlers.
const id = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
export const viewVisibilityFields = {
  hiddenElementIds: z.array(id).max(MAX_VIEW_HIDDEN_ELEMENTS),
  references: z.record(id, referenceDisplaySchema),
};
export const viewVisibilitySchema = z.object(viewVisibilityFields).partial();
