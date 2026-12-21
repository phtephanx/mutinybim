// SPDX-License-Identifier: Apache-2.0
/** Read-side bindings for editor startup. Keep providers, publishing, signing
 * and conformance tools on the full library entry point. */
export { builtinLibraryBundle } from "./builtin/aec";
export { equipmentListDefinition, EQUIPMENT_LIST_CLASSES } from "./builtin/equipment-list";
export { baselineParameterFields } from "./builtin/parameter-sets";
export { sharedFieldItemSchema, type SharedFieldItem } from "./schema";
export { STANDARD_NOTE_SETS } from "./standard-notes";
export { partDefinitionHash, type PartTypeItem } from "./items/part-type";
export { keynoteTableItemSchema, type KeynoteTableItem } from "./items/sheet-items";
export { SPACE_USE_RATE_TARGETS, spaceUseCatalog, spaceUseRateTargets, type SpaceUseRow } from "./space-uses";
