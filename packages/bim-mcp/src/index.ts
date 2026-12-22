/**
 * `@permitzip/bim-mcp`: the MutinyBIM tool server. One small core pack
 * (script execution first, four reads), a host adapter (identity,
 * authorization, approval, script runner, model server) and an extension
 * point for add-on packs. Hosts register the core on their own server
 * (`registerBimCoreTools`) or start a ready one (`createBimToolServer`);
 * `@permitzip/bim-mcp/local` is the open host for one person's computer.
 */
export * from "./host";
export * from "./approvals";
export * from "./answers";
export * from "./branches";
export { BASE_REVISION, BRANCH_ARG, TRADE_BASE_REVISION, TRADE_TARGET, PROJECT_SCHEMAS, PROJECT_TARGET, LOCAL_SCHEMAS, LOCAL_PROJECT_ID, area, type CoreSchemas, type ProjectIdSchema } from "./schemas";
export { interestOf, withAreaSessionVia, type SessionOpener } from "./area";
export { resolveAreaLevel, resolveLevelRef } from "./level-ref";
export { registerBimScriptTools, approvalIo, SEALED_MACHINE_WORDS, type ScriptToolHelpers, type ScriptToolOptions } from "./scripts/tools";
export { APPLY_ANSWER_MS, createApplyLedger, type ApplyLedger } from "./scripts/apply-ledger";
export { renderScriptRequests, type RenderScriptRequestsOptions } from "./scripts/render-images";
export { RenderJobError, type PresentationRenderArtifact, type PresentationRenderOptions, type PresentationRenderer } from "./render/job";
export { VIEW_RENDER_LIMITS, ViewRenderers, printPdfsApart, renderViewsApart, savedDrawingsApart, type RenderViewsOptions, type ViewRenderLimits } from "./render/views";
export { SET_CHECK_STOPPED, SET_PRINT_STOPPED, SHEET_PRINT_STOPPED, savedDrawingsHere, type DrawOptions, type DrawnImage, type DrawnPdf, type DrawnSet, type DrawnSheetPdf, type ImageDrawing, type SavedDrawings, type SetDrawing, type SetDrawOptions, type SheetDigestsDrawing, type SheetImageDrawing, type SheetPdfDrawing, type ViewImageDrawing, type ViewPdfDrawing } from "./render/saved-drawings";
export { RENDER_DEFAULT_DPI, RENDER_DEFAULT_MAX_PX, RENDER_MAX_DPI, RENDER_MAX_PX, highlightInView, highlightOnSheet, padBox, rasterizeSceneImage, unionBoxes, type PaperBox, type RenderedImage, type SceneImageOptions } from "./render/scene-image";
export { printPdfsHere, type PdfPrintJob, type PdfPrinter, type PrintPdfsOptions } from "./scripts/print-pdf";
export { RENDER_SERVICE_LIMITS, RENDER_SERVICE_PROTOCOL, renderServiceRenderer, type RenderServiceClientOptions } from "./render/service";
export { SCRIPT_MACHINE_LIMITS, SCRIPT_MACHINE_PROTOCOL, scriptMachineRunner, type ScriptMachineBox, type ScriptMachineClientOptions, type ScriptMachineRunner } from "./machine/scripts";
export {
  exportScriptRequests,
  type ExportArtifactToPersist,
  type ExportScriptRequestsOptions,
  type PersistedExportLocation,
} from "./scripts/export-files";
export {
  ENERGYPLUS_NATIVE_ENGINE,
  createAnalysisRunner,
  createDefaultThermalAnalysisRunner,
  createEnergyPlusAnalysisHandler,
  registerDefaultThermalAnalysisHandler,
  resolveThermalWorkerEnv,
  type AnalysisEngineContext,
  type AnalysisEngineHandler,
  type AnalysisWritebackExecutor,
  type EnergyPlusAnalysisHandlerConfig,
  type ResolvedThermalWorkerConfig,
} from "./scripts/analysis-runner";
export {
  HOST_STEP_TOOL_NAMES,
  LEGACY_TOOL_SCRIPT_EQUIVALENTS,
  appendLegacyToolNudge,
  isHostStepTool,
  legacyToolNudge,
  withLegacyToolNudge,
} from "./scripts/coverage";
export {
  SCRIPT_APPLY_TOOL,
  SCRIPT_SAVE_PART_TYPE_TOOL,
  SCRIPT_TOOL_PACK_ID,
  SESSION_APPROVAL_MAX_CHANGES,
  scriptApprovalTier,
  scriptCallAllowsSessionApproval,
  scriptRunAllowed,
  type ScriptApprovalTier,
  type ScriptChangeSummary,
} from "./scripts/tier";
export {
  KEPT_PREVIEWS_MAX,
  KEPT_SCRIPT_ID,
  KEPT_SCRIPT_KEEP_MS,
  MemoryScriptPreviewStore,
  SCRIPT_EXPIRED_WORDS,
  applyReplacements,
  keepScript,
  keptScriptId,
  notePreview,
  parseKeptScript,
  previewOf,
  readKeptScript,
  type KeptPreview,
  type KeptScript,
  type KeptValues,
  type ReplacementResult,
  type ScriptPreviewStore,
  type ScriptReplacement,
} from "./scripts/previews";
export {
  DEFAULT_EXCERPT_RADIUS,
  DEFAULT_GREP_CONTEXT,
  MAX_GREP_CONTEXT,
  MAX_GREP_MATCHES,
  MAX_GREP_PATTERN_CHARS,
  MAX_SLICE_LINES,
  buildLineExcerpt,
  buildReplaceFailedExcerpt,
  extractErrorLineNumber,
  formatNumberedLines,
  grepScriptSource,
  isSafeRegexPattern,
  sliceScriptSource,
  type ScriptGrepHunk,
  type ScriptGrepResult,
  type ScriptSourceRange,
  type ScriptSourceSlice,
} from "./scripts/source-inspect";
export { editsChange, isSignoffStep, outputHash, partTypesChange, type ScriptChangeReport } from "./scripts/change-summary";
export { classMembers, registerBimNetworkReadTools, registerBimSummaryReadTools } from "./reads/tools";
export { chainOf, notPlacedYet, questionsList, withDesignFacts } from "./reads/design-reads";
export { agentImpactOfRemoving, agentWhy, type AgentAnswer } from "./reads/graph";
export { BIM_TOOL_SERVER_VERSION, CORE_READ_TOOLS, CORE_TOOLS, CORE_TOOL_BUDGET, PACK_CONTROL_TOOL, TOOL_FAMILIES, coreToolsOutsideCatalogue, createBimToolServer, familySlug, packProblems, registerBimCoreTools, toolFamily, type BimToolPack, type BimToolServerOptions, type CoreToolOptions, type ToolCallWrapper, type ToolHandler } from "./server";
export { editAs, editIdempotencyKey, readAs, runEdit, withAreaSession, withSession, type BeforeEditAnswer, type BimCaller, type Extra, type ResolveBimCaller } from "./caller";
