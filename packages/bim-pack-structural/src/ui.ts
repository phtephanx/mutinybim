/** Structural's host-facing UI manifest: the add-on owns the screen and the editor lazily loads its workflow. */
export const ADDON_UI = {
  addon: "struct",
  name: "Structural",
  tabs: [{ id: "structural", label: "Structural", placement: "ribbon" }],
  commands: [],
  slots: [{ slot: "workflow-host", id: "structural-workflow", label: "Structural tools", subject: "structural" }],
} as const;
