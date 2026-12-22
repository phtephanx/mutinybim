import { commandSchema, executeCommand } from "../commands";
import { DEFAULT_UNIT_SYSTEM, type UnitSystem } from "../display-units";
import { DEFAULT_DETAIL_SCALE } from "../documents";
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "../types";
import { detailAssemblyCommands, type DetailAssemblyDef } from "./detail-assemblies";
import { withUpgradePolicy } from "../schema-version/registry";
import { DRAFTING_COMPONENT_OPTIONS_FEATURE } from "./component-forms";
import { DRAFTING_CAD_STANDARDS_FEATURE, DRAFTING_CALLOUTS_FEATURE } from "./detailing";

export const PREVIEW_VIEW = "preview-view";

/** Place the actual commands in a disconnected model for preview or comparison only. */
export function scratchDetail(def: DetailAssemblyDef, unitSystem: UnitSystem = DEFAULT_UNIT_SYSTEM, fit = false): ModelState {
  let model: ModelState = { modelId: "detail-preview", revision: asRevision(0), elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem } };
  const run = (command: Record<string, unknown> & { readonly type: string }): void => {
    const res = executeCommand(model, commandSchema.parse(command));
    if (!res.ok) throw new Error(res.error.message);
    model = { ...res.model, revision: asRevision(model.revision + 1) };
  };
  run({ type: "create_view", viewId: PREVIEW_VIEW, name: def.name.slice(0, 100) || "Preview", viewType: "detail", props: { scale: def.defaultScale ?? DEFAULT_DETAIL_SCALE } });
  const commands = detailAssemblyCommands(def, { ownerId: PREVIEW_VIEW, idPrefix: "pv" });
  // Only this isolated drawing needs to read these shapes. Nothing leaves the
  // preview model, and a real placement must still pass the host's write gates.
  withUpgradePolicy(
    (feature) => feature === DRAFTING_COMPONENT_OPTIONS_FEATURE || feature === DRAFTING_CAD_STANDARDS_FEATURE || feature === DRAFTING_CALLOUTS_FEATURE,
    () => run({ type: "batch_edits", label: "preview", commands }),
  );
  if (fit) run({ type: "set_view_crop", viewId: PREVIEW_VIEW, fit: true });
  return model;
}
