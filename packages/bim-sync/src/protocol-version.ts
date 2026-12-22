import { PROJECT_PUBLICATION_FEATURE, PARTS_DATUM_FRAMES_FEATURE, PARTS_SAVED_SLIDER_FEATURE } from "@permitzip/bim-kernel";
import { DISCIPLINES_REGISTRY_FEATURE, ORGANIZATION_SETUP_FEATURE, ELEMENT_TYPES_FEATURE, ELEMENTS_CORE_FEATURE, LINKS_DESIGN_FEATURE, PARTITION_DISCIPLINES_FEATURE, PARTS_LINE_HOST_FEATURE, PARTS_LONG_TEXT_VALUES_FEATURE, PARTS_EXTENDED_CONNECTORS_FEATURE, PARTS_PACK_VALUES_FEATURE, PARTS_UNIT_CODES_FEATURE, PARTS_LINKED_WALL_FACE_FEATURE, PARTS_WALL_FACE_HOST_FEATURE, SPACES_PARAMETER_RATES_FEATURE, PARTS_CONNECTOR_VALUES_FEATURE, SERVICES_REGISTRY_FEATURE, gatedRecordFeatures } from "@permitzip/bim-kernel";
import { PACKS_PINS_FEATURE } from "@permitzip/bim-kernel/packs";
import { QUESTION_ANSWERS_FEATURE, QUESTION_CUSTODY_FEATURE, QUESTION_DOCUMENT_REFS_FEATURE, QUESTION_FORWARD_PERSON_FEATURE, QUESTION_THREADS_FEATURE, SUBMITTAL_DIVERGENCE_FEATURE, SUBMITTAL_RECORDS_FEATURE, VALIDITY_RELIANCE_FEATURE } from "@permitzip/bim-kernel";
import { ACTORS_PROVIDER_FEATURE, BRANCHES_IMPORT_FEATURE, CEILINGS_FEATURE, CONNECTOR_END_TYPES_FEATURE, CONNECTOR_ROLE_FEATURE, JOIN_PARTS_FEATURE, RUN_FACE_FEATURE, KINDS_ADDON_OWNED_FEATURE, PARTS_CONNECTOR_DISPOSITIONS_FEATURE } from "@permitzip/bim-kernel";
import { KINDS_ADDON_SHAPES_FEATURE, PIPES_ADDON_PRODUCTS_FEATURE, SIGNOFFS_CHECKING_CONTEXT_FEATURE, SIGNOFFS_DISPOSITIONS_FEATURE } from "@permitzip/bim-kernel";
import { FINDINGS_LEDGER_FEATURE } from "@permitzip/bim-kernel/findings";
import { GATES_RECORDS_FEATURE } from "@permitzip/bim-kernel/lifecycle";
import { LINEAGES_ACCEPT_BACK_FEATURE, LINEAGES_REVIEW_FEATURE, LINEAGES_ROLES_FEATURE } from "@permitzip/bim-kernel/lineages";
import { VALUES_BASIS_FEATURE } from "@permitzip/bim-kernel/basis";
import { ANALYSIS_RESULTS_FEATURE, BLOCKS_CALC_FEATURE, DIAGRAM_FAULT_CURRENT_FEATURE, DIAGRAM_FILTERS_FEATURE, DIAGRAM_LINK_LOADS_FEATURE, DIAGRAM_SCHEMATIC_HINTS_FEATURE, GRAPH_DETERMINATIONS_FEATURE, MODEL_PERFORMANCE_DATA_FEATURE, ORGANIZATION_ELEMENT_LOCKS_FEATURE, SHEET_MARKUPS_FEATURE, SITE_LOCATION_FEATURE, TYPICALS_MIRROR_FEATURE, VIEWPORT_NORTH_ARROW_OFFSET_FEATURE, VIEWPORT_TITLE_FEATURE, VIEW_3D_ANNOTATIONS_FEATURE, VIEW_ANALYSIS_OVERLAY_FEATURE, VIEW_FLOOR_UNDERLAY_FEATURE, VIEW_GRID_HEADS_FEATURE, VIEW_HASH_MARKS_FEATURE, VIEW_HIDDEN_ELEMENTS_FEATURE, VIEW_LINK_ROUTING_FEATURE, VIEW_RANGE_AND_BROWSER_FEATURE, VIEW_SCHEMATIC_DETAIL_FEATURE, VIEW_SITE_IMAGERY_FEATURE, VIEW_SYMBOL_SCALE_FEATURE, VIEW_TEMPLATES_FEATURE, VIEW_TYP_LABELS_FEATURE } from "@permitzip/bim-kernel";
import { PACKS_OUTSIDE_PINS_FEATURE } from "@permitzip/bim-kernel/packs";
import { PARTS_FORMULA_INVERSE_TRIG_FEATURE } from "@permitzip/bim-kernel";
import { DIAGRAM_OPEN_KINDS_FEATURE, LIBRARY_ADDON_ROWS_FEATURE, ROUTING_INSERT_PART_FEATURE, ROUTING_TAP_OFFSET_FEATURE } from "@permitzip/bim-kernel";
import { DOCUMENTS_SHEET_SETS_FEATURE, GEOMETRY_PART_MECHANISM_1_FEATURE, GEOMETRY_SOLID_PROGRAM_2_FEATURE, PARTS_CLASS_SOLIDS_FEATURE, PARTS_POSITION_VALUES_FEATURE, PARTS_SCHEMATIC_FEATURE, PARTS_SECTIONS_FEATURE, PROJECT_PARAMETERS_FEATURE, ROUTING_CONNECT_INTO_FEATURE, ROUTING_PLUS_EVERY_RUN_FEATURE, ROUTING_TEE_RUN_ON_FEATURE, SCHEDULES_EDIT_STEPS_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE, WALLS_SURFACE_BINDING_FEATURE, WALLS_END_ATTACHMENT_FEATURE, SLABS_EDGE_THICKENING_FEATURE, ANNOTATION_LINKED_ANCHORS_FEATURE, ELEMENTS_LINKED_COPY_FEATURE } from "@permitzip/bim-kernel";
import { ALIGNMENT_GUIDES_FEATURE, DOCUMENTS_PRINT_BLACK_ONLY_FEATURE, LEVELS_BUILDING_STORY_FEATURE, LEVELS_STARTER_FEATURE } from "@permitzip/bim-kernel";
import { DETAIL_SOURCE_FEATURE, ANNOTATION_TEXT_STYLES_FEATURE, DRAFTING_CAD_STANDARDS_FEATURE, DRAFTING_CALLOUTS_FEATURE, DRAFTING_COMPONENT_OPTIONS_FEATURE, SCHEDULES_COLUMN_WIDTHS_FEATURE, SCHEDULES_FOOTER_NOTES_FEATURE, SCHEDULE_AUTO_COUNT_FEATURE, SCHEDULES_LIST_FILTERS_FEATURE, SITE_CRS_FEATURE, TAGS_MASK_LEADER_FEATURE, TAGS_SLOPE_ARROW_FEATURE, TAGS_STRUCTURAL_STYLES_FEATURE, VIEW_PROFILE_FEATURE } from "@permitzip/bim-kernel";
import { ELEMENTS_CREATE_FEATURE, ELEMENTS_CREATE_LONG_VALUES_FEATURE, ELEMENTS_CREATE_POLYLINE_FEATURE, PIPES_OPEN_SPECS_FEATURE, ROUTING_PROFILE_FEATURE, ROUTING_TAP_FACES_FEATURE, SPACES_BOUNDED_FEATURE, SPACES_NESTED_FEATURE, SPACES_SEPARATORS_FEATURE } from "@permitzip/bim-kernel";
import { z } from "zod";
import { LINEAGES_DELTA_FEATURE, LINEAGES_GRANTS_FEATURE } from "./lineages/features";
import { BRANCHES_DISCARD_CHANGES_FEATURE, BRANCHES_SESSIONS_FEATURE, BRANCHES_STATE_BROADCAST_FEATURE, HISTORY_REVISION_READS_FEATURE, HISTORY_UNDO_READS_FEATURE } from "./branches/protocol";
import { HISTORY_COVERAGE_READ_FEATURE } from "./branches/coverage";
import { MERGE_FEATURE } from "./merge/messages";
import { QUANTITY_DELTA_FEATURE } from "./delta/messages";
import { REFERENCE_MEASUREMENTS_FEATURE, UNDERLAYS_CAD_3D_FEATURE } from "@permitzip/bim-kernel";
import { VIEW_FLYTHROUGH_FEATURE, VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE } from "@permitzip/bim-kernel";
import { SHEET_PDF_FEATURE, SHEET_INLINE_IMAGES_FEATURE, TITLE_BLOCK_BORDERS_FEATURE } from "@permitzip/bim-kernel";
import { PLACEMENT_ANCHORS_FEATURE } from "@permitzip/bim-kernel";

/**
 * Wire protocol version and features (MIGRATION-PLAN §3, "Protocol").
 *
 * `hello` (client → server) and `welcome` (server → client) carry an
 * optional `protocol`. Absent means version 1 with no features: every peer
 * deployed before round 5. A writer emits a newer shape only when the peer
 * advertised the feature for it; the model server advertises what it can
 * store and forward, a client what it can read. Withdrawing a feature is
 * deploying a server that no longer advertises it: clients then write the
 * old shape again.
 */
export const PROTOCOL_VERSION = 2;

export const PROTOCOL_FEATURES = {
  /** The client reads copy-specific write permission in welcome and on a live grant change. */
  modelWriteAccess: "model:write_access",
  /** The authority checks an edit batch's expectedRevision against the commit head. */
  exactBatchRevision: "commands:exact-batch-revision",
  /** Served only by an authority that lets a reader check an earlier save without executing a command. */
  saveReceipts: "model:save_receipts",
  savedSnapshotReceipts: "model:saved_snapshot_receipts",
  /** The client reads a large welcome in parts, so it can tell a slow download from a dead line. */
  welcomeParts: "model:welcome_parts",
  /** The authority checks a reviewed batch's expected head at commit time. */
  scriptExactReview: "script:exact_action_review",
  /** Unknown or unreadable messages are answered with an `error` carrying `code` (never dropped). */
  unknownMessageAck: "ack:unknown_message",
  /**
   * Record schema versions: the peer reads `schemaVersion` on records and
   * the upgraded shapes of every gated step it lists (`schema:<kind>@<version>`).
   */
  recordSchemaVersion: "schema:record_version",
  /** The model server stores changeset patches beside full bodies (storage only; the wire still carries full changesets). */
  changesetPatch: "changeset:patch",
  /** The model server loads the head in pages (storage only). */
  pagedBoot: "boot:paged",
  /** Service registry rows new in round 5b (grease and indirect waste systems, fire protection, chilled and heating water): the peer reads and stores them. */
  servicesRegistry: SERVICES_REGISTRY_FEATURE,
  /** Service links carry `adapter` and per-adapter `design` (round 5b): the peer reads and stores them. */
  linksDesign: LINKS_DESIGN_FEATURE,
  /** Part-type connectors carry `values` keyed by parameter keys (round 5b): the peer reads and stores them. */
  partsConnectorValues: PARTS_CONNECTOR_VALUES_FEATURE,
  /** Model settings carry the add-on packs the model uses (round 5c): the peer reads and stores them. */
  packsPins: PACKS_PINS_FEATURE,
  /** Building and structure records carry class, type, values, provenance, placement and lock (round 5c): the peer reads and stores them. */
  elementsCore: ELEMENTS_CORE_FEATURE,
  /** A space's pinned use carries add-on rates keyed by parameter (round 5c): the peer reads and stores them. */
  spacesParameterRates: SPACES_PARAMETER_RATES_FEATURE,
  /** A part's values carry add-on parameters of its class beside its type's (round 5c): the peer reads and stores them. */
  partsPackValues: PARTS_PACK_VALUES_FEATURE,
  /** Part type number parameters carry any bim-units unit code (round 5c): the peer reads and stores them. */
  partsUnitCodes: PARTS_UNIT_CODES_FEATURE,
  /** A part may stand on a line-placed element at a station (round 5c): the peer reads and stores the host. */
  partsLineHost: PARTS_LINE_HOST_FEATURE,
  /** Shared element types for walls, beams, columns, slabs and components (round 5c): the peer reads and stores them. */
  elementTypes: ELEMENT_TYPES_FEATURE,
  /** Partitions store the class discipline of an add-on's or firm's service row (round 5c): the peer reads and stores it. */
  partitionClassDisciplines: PARTITION_DISCIPLINES_FEATURE,
  /** Partitions and views store any registered discipline (`fire_alarm`, a pack's, a firm's), not only the ten class disciplines (round 8). Implies `partitionClassDisciplines`. */
  disciplinesRegistry: DISCIPLINES_REGISTRY_FEATURE,
  /** Organization records carry add-on switches and pinned firm disciplines (round 8): the peer reads and stores them. */
  organizationSetup: ORGANIZATION_SETUP_FEATURE,
  /** Round 9 lane Q9: `question_answer` records with an outcome (reserved in 1.5.0). */
  questionsAnswers: QUESTION_ANSWERS_FEATURE,
  /** Round 9 lane Q9: reply records, authors on questions / answers / replies, declined and not in scope, asker-only Ask again. */
  questionsThreads: QUESTION_THREADS_FEATURE,
  /** Round 9 lane Q9: a question's owner (Take over), former addressees (Forward), kept-closed questions and the asked-before link. */
  questionsCustody: QUESTION_CUSTODY_FEATURE,
  /** Round 10 lane Q10: a forward names one person (`AuthorRef`) as the new addressee, not only words. */
  questionsForwardPerson: QUESTION_FORWARD_PERSON_FEATURE,
  /** A question's anchor names the sheet, view or detail on a sheet it is about (`anchor.documentRefs`), not only elements and a point. */
  questionsDocumentRefs: QUESTION_DOCUMENT_REFS_FEATURE,
  /** Round 9 lane Q9: `submittal` records reviewed per item (reserved in 1.5.0). */
  submittalsRecords: SUBMITTAL_RECORDS_FEATURE,
  /** Round 9 lane Q9: `divergence` records, approved substitutions beside the design (reserved in 1.5.0). */
  submittalsDivergence: SUBMITTAL_DIVERGENCE_FEATURE,
  /** Round 9 lane Q9: records carry what they relied on (`reliance`), so a later revision can say they may no longer hold. */
  validityReliance: VALIDITY_RELIANCE_FEATURE,
  /** Round 9 A9: add-on-owned element kinds in their parameter form. Also a gated record step, so every peer of this release advertises it through `gatedRecordFeatures()`. */
  kindsAddonOwned: KINDS_ADDON_OWNED_FEATURE,
  /** Round 7: `ceiling` records. A gated record step, so every peer of this release advertises it through `gatedRecordFeatures()`; named here so a host that lists the protocol's features (a script's slice) sees it. */
  elementsCeilings: CEILINGS_FEATURE,
  /** Round 9 J9: part-type connectors carry an `endType` from the connector end-type point: the peer reads and stores it. */
  partsConnectorEndTypes: CONNECTOR_END_TYPES_FEATURE,
  /** Round 9 J9: `join_parts`, two parts' connectors (or a part and a load point) joined end to end: the peer reads and stores the links. */
  partsDirectJoins: JOIN_PARTS_FEATURE,
  routingRunFace: RUN_FACE_FEATURE,
  /** Round 9 S9: a changeset actor's optional `provider` (the identity provider that authorized it): the peer reads and stores it. */
  actorsProvider: ACTORS_PROVIDER_FEATURE,
  /** Round 10 P10: pipe fittings may keep an add-on product's joint by end type (`end_type`): the peer reads and stores it. An older peer gets the stored joint name only. */
  pipesAddonProducts: PIPES_ADDON_PRODUCTS_FEATURE,
  /** Round 10 K10: element kinds whose shape and connector ends come from their add-on's row: the peer reads and stores new records of them. */
  kindsAddonShapes: KINDS_ADDON_SHAPES_FEATURE,
  /** Round 10 C10: sign-off records carry the checking context they were checked against (host log; an older peer keeps payloads untouched). */
  signoffsCheckingContext: SIGNOFFS_CHECKING_CONTEXT_FEATURE,
  /** Round 10 C10: `finding_disposition` events (the signer's override with a reason) in the sign-off chain. */
  signoffsDispositions: SIGNOFFS_DISPOSITIONS_FEATURE,
  /**
   * Round 8b, served features: a server advertises each only when its hub
   * serves it (never in `SERVER_FEATURES`), and a client asks only then.
   * Branch list / create / close and `~` branch sessions; welcome carries the branch.
   */
  branchesSessions: BRANCHES_SESSIONS_FEATURE,
  /** `merge_preview` / `merge_apply` on a branch session. */
  branchesMerge: MERGE_FEATURE,
  /** `state_at` and `changed_between` history reads. */
  historyRevisionReads: HISTORY_REVISION_READS_FEATURE,
  /** `undo_history`: committed changesets from a revision onward on this copy, for a script's undo (#1335). */
  historyUndoReads: HISTORY_UNDO_READS_FEATURE,
  /** `branch_base` and `discard_branch_changes` decided on the server's own branch base (#1335). Served with branches. */
  branchesDiscardChanges: BRANCHES_DISCARD_CHANGES_FEATURE,
  /** `quantity_delta` between two revisions or Main and a branch. */
  historyQuantityDelta: QUANTITY_DELTA_FEATURE,
  /** Round 9 B9: `branch_state` when this session's branch is closed or merged (here or elsewhere). Served with branches; a client reads it. */
  branchesStateBroadcast: BRANCHES_STATE_BROADCAST_FEATURE,
  /** Round 9 B9: `coverage_check`, who covers a change, read by the server from its history (served, never in `SERVER_FEATURES`). */
  historyCoverageRead: HISTORY_COVERAGE_READ_FEATURE,
  /** Round 9 I9: the model server lands a linked IFC model on a new branch (HTTP import; clients never send `import_elements`). Served, never in `SERVER_FEATURES`. */
  branchesImport: BRANCHES_IMPORT_FEATURE,
  /**
   * Round 11 wave 1, reserved: each is advertised only once its writer lands (W11 for copies;
   * the stage and confidence writers in ST11), never in `SERVER_FEATURES` / `CLIENT_FEATURES` before.
   * Copies with a purpose: list, create (any depth), compare.
   */
  lineagesRoles: LINEAGES_ROLES_FEATURE,
  /** `lineage_review`: an outcome on a copy's delta that lands nothing. */
  lineagesReview: LINEAGES_REVIEW_FEATURE,
  /** `lineage_accept_back`: chosen records land on the parent or an ancestor, citing the delta digest. */
  lineagesAcceptBack: LINEAGES_ACCEPT_BACK_FEATURE,
  /** `finding_disposition` model records (the problem list's decisions). */
  findingsLedger: FINDINGS_LEDGER_FEATURE,
  /** `analysis_result` records: what an engine run found about one element, with the inputs it read. */
  analysisResults: ANALYSIS_RESULTS_FEATURE,
  /** `gate` and `stage_plan` records (also gated record steps). */
  gatesRecords: GATES_RECORDS_FEATURE,
  /** `provenance.basis` / `valueBasis` on records (reserved; no writer yet). */
  valuesBasis: VALUES_BASIS_FEATURE,
  /** Round 11 W11, served: per-copy rights (who may edit, propose, review); advertised by a hub that serves it. */
  lineagesGrants: LINEAGES_GRANTS_FEATURE,
  /** Round 16 contractor copies, served: `lineage_delta` (what a review or accept back cites); advertised by a hub that serves copies. */
  lineagesDelta: LINEAGES_DELTA_FEATURE,
  /** Round 12 S12: typical copies may be mirror images; a peer draws and checks them mirrored. */
  typicalsMirror: TYPICALS_MIRROR_FEATURE,
  /** Round 12 S12: a field block may be a live calculation sheet (`calc`): the peer stores and draws it. */
  blocksCalc: BLOCKS_CALC_FEATURE,
  /** Round 12 E12: plan views store wire hash mark styles on their circuit graphics. */
  viewsHashMarks: VIEW_HASH_MARKS_FEATURE,
  /** Round 13 E13: a typical's repeated circuits labelled once ("(3) TYP."), switched per view. */
  viewsTypLabels: VIEW_TYP_LABELS_FEATURE,
  /** Round 12 E12: one-line views store the Show fault current switch. */
  diagramsFaultCurrent: DIAGRAM_FAULT_CURRENT_FEATURE,
  /** Round 13 wave 0: spaces whose outline is found from the bounding elements around a clicked seed (`bounds.kind = "bounded"`). Readers show the stored outline. */
  spacesBounded: SPACES_BOUNDED_FEATURE,
  /** Calibrated underlays carry reviewed reference-only measurements and a source digest. */
  spacesReferenceMeasurements: REFERENCE_MEASUREMENTS_FEATURE,
  /** Round 13 wave 0: `space_separator` records (imaginary lines that split a space into sub-rooms). */
  spacesSeparators: SPACES_SEPARATORS_FEATURE,
  /** Round 13 wave 0: spaces and zones nested inside a parent of the same kind (`parentId`). */
  spacesNested: SPACES_NESTED_FEATURE,
  /** Round 13 lane M13: taps placed on any connector face (`{ hostId, face, s, t }`); a peer without it is never sent a top or bottom tap. */
  routingTapFaces: ROUTING_TAP_FACES_FEATURE,
  routingProfilePaths: ROUTING_PROFILE_FEATURE,
  /** Round 13 lane A13a: the `create_element` / `create_elements` / `create_hosted` command family. */
  elementsCreate: ELEMENTS_CREATE_FEATURE,
  /** `create_element` with a `polyline` placement: an add-on kind's path through many points as plan geometry (a swept cornice round a facade). */
  elementsCreatePolyline: ELEMENTS_CREATE_POLYLINE_FEATURE,
  /** `create_element` values longer than 400 characters where the add-on kind's create face declares a longer `maxLength` (a section's outline through many corners). */
  elementsCreateLongValues: ELEMENTS_CREATE_LONG_VALUES_FEATURE,
  /** Round 13 lane P13: pipe specs by any add-on's id (`pipes:open_specs`); a peer without it is sent only the names the core listed. */
  pipesOpenSpecs: PIPES_OPEN_SPECS_FEATURE,
  /** Round 14: add-ons contribute built-in library rows; the library joins them after the kernel's own (lane K14), advertised by both peers. */
  libraryAddonRows: LIBRARY_ADDON_ROWS_FEATURE,
  /** Round 14: taps off a face's centre line (`HostedOn.t`, lanes K14 / M14); a peer without it is never sent one. */
  routingTapOffset: ROUTING_TAP_OFFSET_FEATURE,
  /** Round 14: a part inserted on a run (a proposed cleanout, valve or damper placed inline, lane P14); it runs existing commands as one batch. */
  routingInsertPart: ROUTING_INSERT_PART_FEATURE,
  /** Round 14: a view's diagram kind is any kind an add-on's layout row draws (lane K14); an older peer is sent only the four round-5 kinds. */
  diagramsOpenKinds: DIAGRAM_OPEN_KINDS_FEATURE,
  /** Per-category detailLevel / singleLineBelowMm, view showLineCodes, and system inline lineCode. */
  viewSchematicDetail: VIEW_SCHEMATIC_DETAIL_FEATURE,
  /** Round 11 A11, reserved: model pins carry an outside add-on's digest and trust tier. */
  packsOutsidePins: PACKS_OUTSIDE_PINS_FEATURE,
  /**
   * Round 15 wave 0, declared: each is advertised only once its writer and readers land, never in
   * `SERVER_FEATURES` / `CLIENT_FEATURES` before. Part model schema 2, the solid program, and the
   * `script` part source: advertised by both peers since lane G15 built the engine and every reader.
   */
  geometrySolidProgram2: GEOMETRY_SOLID_PROGRAM_2_FEATURE,
  /** Part model schema 3: a part type with bodies, joints and closures (a part that moves). Advertised by both peers: every reader takes a part's shape through the kernel's `partMesh` and `partConvexPieces`, which pose the bodies. */
  geometryPartMechanism1: GEOMETRY_PART_MECHANISM_1_FEATURE,
  /** A part type's positions may name the parameter values that put the part there, and a travel position a sweep; `set_part_position` writes the values. An older peer parses positions strictly and would fail on the new fields, so writers refuse first. Advertised by both peers. */
  partsPositionValues: PARTS_POSITION_VALUES_FEATURE,
  /** `connect_into`: open ends joined into a run in one action (lane K15); advertised by both peers since K15 built it. */
  routingConnectInto: ROUTING_CONNECT_INTO_FEATURE,
  /** Sheet set records and their three commands (lane D15). */
  documentsSheetSets: DOCUMENTS_SHEET_SETS_FEATURE,
  /** `edit_schedule` steps and `insert_library_view` (lane D15). Advertised by both peers since lane SC15 built `edit_schedule`; `insert_library_view` still refuses in words until D15 builds it. */
  schedulesEditSteps: SCHEDULES_EDIT_STEPS_FEATURE,
  /** Round 16 B2: project parameters (`organization` records of type `project_parameter`): the peer reads and stores them. */
  projectParameters: PROJECT_PARAMETERS_FEATURE,
  /** Source and review metadata for publication identity fields. */
  projectPublication: PROJECT_PUBLICATION_FEATURE,
  /** A wall's top tied to a level (lane A15); a peer without it is sent the height it works out to. Advertised by both peers since the Architecture follow-ups built the writer and readers. */
  wallsTopConstraint: WALLS_TOP_CONSTRAINT_FEATURE,
  /** Nov 8: a wall's top or base bound to a surface (the structure above, a ceiling, a roof, the floor under it) and its derived body profile; a peer without it is sent the height and offsets they work out to. Advertised by both peers. */
  wallsSurfaceBinding: WALLS_SURFACE_BINDING_FEATURE,
  /** Persisted, opt-in wall-end attachments. */
  wallsEndAttachment: WALLS_END_ATTACHMENT_FEATURE,
  /** A slab's turned-down or thickened edges (`Slab.edgeThickenings`, `set_slab_edge_thickening`); a peer without it would drop the field, so writers refuse first. Advertised by both peers. */
  slabsEdgeThickening: SLABS_EDGE_THICKENING_FEATURE,
  /** A component's placement anchor and supports list, and dimension references to the side of a footing or column. */
  placementAnchors: PLACEMENT_ANCHORS_FEATURE,
  /** Bodies by class, `kernel.class_solids` (lane A15). */
  partsClassSolids: PARTS_CLASS_SOLIDS_FEATURE,
  /** Batch 16-B: tags with an opaque background, their own leader choice, name-and-number words, room and space tag styles. */
  tagsMaskLeader: TAGS_MASK_LEADER_FEATURE,
  /** Batch 16-B: `edit_schedule`'s `resize_column` step (a column's width dragged on a sheet). */
  schedulesColumnWidths: SCHEDULES_COLUMN_WIDTHS_FEATURE,
  /** Combined schedule rows may omit the automatic Count column. Older pages would add it back. */
  scheduleAutoCount: SCHEDULE_AUTO_COUNT_FEATURE,
  /** Schedule filters holding a list of values (`in`, `not_in`). An older page reads one text there and can't draw the schedule, so writers refuse to store one while it is connected. Advertised by both peers. */
  schedulesListFilters: SCHEDULES_LIST_FILTERS_FEATURE,
  /** Dec 2026 (#1334): `edit_schedule`'s `set_footer_notes`, `patch_footer_note`, and `remove_footer_note` steps. */
  schedulesFooterNotes: SCHEDULES_FOOTER_NOTES_FEATURE,
  /** Nov 2026 batch 16-C: the "+" on every run kind, an elbow right at a continued end, and a route finished with flex. No new records; advertised by both peers. */
  routingPlusEveryRun: ROUTING_PLUS_EVERY_RUN_FEATURE,
  /** Dec 2026: `elbow_to_tee`'s `runOn: "shortest"` (a riser's top elbow made a tee with the vent continuing just above it). No new records; advertised by both peers. */
  routingTeeRunOn: ROUTING_TEE_RUN_ON_FEATURE,
  /** Nov 2026 plumbing follow-ups: a tag style's `arrow` along its run (towards the lower or higher end); advertised by both peers. */
  tagsSlopeArrow: TAGS_SLOPE_ARROW_FEATURE,
  /** Tag styles for beams, columns and footings (`defaultFor` / `appliesTo` of those kinds). No new records; advertised by both peers. */
  tagsStructuralStyles: TAGS_STRUCTURAL_STYLES_FEATURE,
  /** Batch 16-D: a dimension point anchored to a linked model's element by its key (`linked:<model>:<GlobalId>`). No new records; advertised by both peers. */
  annotationLinkedAnchors: ANNOTATION_LINKED_ANCHORS_FEATURE,
  /** Batch 16-D: an element copied from a linked model carries where it came from (`set_element_linked_copy`) and is kept in step on review. Advertised by both peers. */
  elementsLinkedCopy: ELEMENTS_LINKED_COPY_FEATURE,
  /** Round 16 s5a: `ensure_starter_level`, an empty model's Level 1 (`Level.starter`). An older server refuses it in words; the client then asks nothing. Advertised by both peers. */
  levelsStarter: LEVELS_STARTER_FEATURE,
  /** Dec 2026 (#1251): `update_level`'s `buildingStory` (a level marked a building story or a datum over its name). An older peer would drop the field, so writers refuse first. Advertised by both peers. */
  levelsBuildingStory: LEVELS_BUILDING_STORY_FEATURE,
  /** Round 16 s5b: the project's black-only printing choice (`set_print_black_only`, organization settings). Advertised by both peers. */
  documentsPrintBlackOnly: DOCUMENTS_PRINT_BLACK_ONLY_FEATURE,
  /** Independent printed edges and title strip rule on a reusable title block. */
  documentsTitleBlockBorders: TITLE_BLOCK_BORDERS_FEATURE,
  /** Reusable title block guide definitions and per-sheet visibility. */
  documentsAlignmentGuides: ALIGNMENT_GUIDES_FEATURE,
  /** Wall-face mounting hosts (`PartHost` kind `wall_face`) with finish-face snapping and derived wall-follow. */
  partsLinkedWallFace: PARTS_LINKED_WALL_FACE_FEATURE,
  partsWallFaceHost: PARTS_WALL_FACE_HOST_FEATURE,
  partsDatumFrames: PARTS_DATUM_FRAMES_FEATURE,
  partsSavedSlider: PARTS_SAVED_SLIDER_FEATURE,
  /** Per-view annotative symbol scale multiplier (`ViewProps.symbolScale`). */
  viewSymbolScale: VIEW_SYMBOL_SCALE_FEATURE,
  /** Model-wide Text Types (`text_style` organization entries) and tag style mask/textStyleId linkage. */
  annotationTextStyles: ANNOTATION_TEXT_STYLES_FEATURE,
  /** Multi-vertex spline waypoints, arc flip, per-span hash-mark placement, and movable terminal arrow hints on plan views. */
  viewLinkRouting: VIEW_LINK_ROUTING_FEATURE,
  /** Structured text parameter values exceeding 400 characters (up to 65536) on fields that declare `maxLength`. */
  partsLongTextValues: PARTS_LONG_TEXT_VALUES_FEATURE,
  /** A part type with more than 24 physical connectors. */
  partsExtendedConnectors: PARTS_EXTENDED_CONNECTORS_FEATURE,
  /** Pack-contributed spatial analysis overlays on plan views. */
  viewAnalysisOverlay: VIEW_ANALYSIS_OVERLAY_FEATURE,
  /** Per-viewport north-arrow sheet offsets and offset-only `set_viewport_north_arrow` edits. */
  viewportNorthArrowOffset: VIEWPORT_NORTH_ARROW_OFFSET_FEATURE,
  /** Per-viewport title type (`set_viewport_title` `title`, including `none`). */
  viewportTitle: VIEWPORT_TITLE_FEATURE,
  /** CAD drafting standards: halftone/screened region hatches, extended hatch patterns, opaque note masks, and filled leader arrows/dots. */
  draftingCadStandards: DRAFTING_CAD_STANDARDS_FEATURE,
  /** Callouts as their own drafting category (`hiddenDraftingCategories` and drawing-item `category` value `"callouts"`). */
  draftingCallouts: DRAFTING_CALLOUTS_FEATURE,
  /** Parametric detail components: `ComponentPlacement.options` (a size choice, a count, a flag) checked against the pack's `kernel.component_form` row. An older peer draws the default form; writers refuse to store options while one is connected. */
  draftingComponentOptions: DRAFTING_COMPONENT_OPTIONS_FEATURE,
  /** The library item and revision a placed detail view was made from (`ViewProps.detailSource`). */
  draftingDetailSource: DETAIL_SOURCE_FEATURE,
  /** Per-view hidden element lists (`ViewProps.hiddenElementIds`). */
  viewsHiddenElements: VIEW_HIDDEN_ELEMENTS_FEATURE,
  /** Diagram load-rating and phase-scope filters (`minLoadRatingA`, `phaseScope`). */
  diagramsFilters: DIAGRAM_FILTERS_FEATURE,
  /** Diagram distribution link demand-load labels (`showLinkLoads`). */
  diagramsLinkLoads: DIAGRAM_LINK_LOADS_FEATURE,
  /** Per-element and per-category model locks (`set_element_locks`, `lock_category`). */
  organizationElementLocks: ORGANIZATION_ELEMENT_LOCKS_FEATURE,
  /** Level-relative view range (`viewTopRef`) and Project Browser view grouping/sorting (`browserGroup`, `sortOrder`). */
  viewsRangeAndBrowser: VIEW_RANGE_AND_BROWSER_FEATURE,
  /** Reflected ceiling plan floor underlay (`ViewProps.showFloorUnderlay`). */
  viewsFloorUnderlay: VIEW_FLOOR_UNDERLAY_FEATURE,
  /** Floor plans draw and print the site's aerial/ortho imagery underlay (`ViewProps.siteImagery`). */
  viewsSiteImagery: VIEW_SITE_IMAGERY_FEATURE,
  /** Plans jog overlapping grid heads and keep hand-placed heads (`ViewProps.gridHeads`). */
  viewsGridHeads: VIEW_GRID_HEADS_FEATURE,
  /** Locked saved 3D views own notes, tags and dimensions anchored to model points (`ViewProps.locked`, `DimSpec.anchors3d`, `TagSpec.anchor3d`, `NoteLeader.anchor`). */
  viewsAnnotated3d: VIEW_3D_ANNOTATIONS_FEATURE,
  /** Reusable first-class view templates (`view_template` elements & `ViewProps.viewTemplateId`). */
  viewsTemplates: VIEW_TEMPLATES_FEATURE,
  /** Non-printing sheet review markups (`add_sheet_markup`, `update_sheet_markup`, `clear_sheet_markups`). */
  documentsSheetMarkups: SHEET_MARKUPS_FEATURE,
  /** Provenance Storybook determinations (`record_determination`, `supersede_determination`) and requirement states. */
  graphDeterminations: GRAPH_DETERMINATIONS_FEATURE,
  /** Projected CRS, horizontal/vertical datum, grid-to-ground scale factor, and benchmarks on `SiteElement` (`set_site_crs`). */
  siteCrs: SITE_CRS_FEATURE,
  /** Station-elevation profile views with differential H:V scales (`viewType: "profile"`). */
  viewProfile: VIEW_PROFILE_FEATURE,
  /** Geographic site location, climate reference, and design-day conditions on `SiteElement` (`set_site_location`). */
  siteLocation: SITE_LOCATION_FEATURE,
  /** 3D plane placement (level, reference plane, section/elevation view plane, explicit 3D plane), layer toggles, and vector geometry on `DrawingUnderlay`. */
  underlaysCad3d: UNDERLAYS_CAD_3D_FEATURE,
  /** `asin`, `acos`, `atan` and `atan2` in part formulas. A peer from before them can't evaluate such a formula, so writers refuse to store one while it is connected, and a model server doesn't send one to it. Advertised by both peers. */
  partsFormulaInverseTrig: PARTS_FORMULA_INVERSE_TRIG_FEATURE,
  /** Composable ordered sub-component sections, inline performance curves, and schedule keys on `PartTypeDefinition`. */
  partsSections: PARTS_SECTIONS_FEATURE,
  /** Internal `sectionLinks` graph, local section ports, and declarative `PartSchematic` definitions on `PartTypeDefinition`. */
  partsSchematic: PARTS_SCHEMATIC_FEATURE,
  /** Composable system-schematic diagram hints (`showInternalSections`, `showControls`, `systemScope`). */
  diagramsSchematicHints: DIAGRAM_SCHEMATIC_HINTS_FEATURE,
  /** Project-embedded operating schedules and shared performance curves stored in `organization` records. */
  modelPerformanceData: MODEL_PERFORMANCE_DATA_FEATURE,
  /** Per-connector network role (`source` / `load` / `passthrough`) on part types. Advertised by both peers. */
  partsConnectorRole: CONNECTOR_ROLE_FEATURE,
  /** Per-connector intentional open dispositions (`PartInstance.connectorDispositions` and `PartConnector.openAsDesigned`). Advertised by both peers. */
  partsConnectorDispositions: PARTS_CONNECTOR_DISPOSITIONS_FEATURE,
  /** Dec 2026: a 3D view's saved presentation flythrough (`ViewProps.flythrough`: shots, captions, title cards, soundtrack). An older peer's strict view schema refuses the field, so writers refuse first. Advertised by both peers. */
  viewsFlythrough: VIEW_FLYTHROUGH_FEATURE,
  /** Dec 2026: pictures kept in the model as PNG/JPEG `data:` URIs (a sheet figure's `image.uri`, a title block graphic panel's `images`). An older peer's strict schemas refuse them, so writers refuse first. Advertised by both peers. */
  documentsSheetInlineImages: SHEET_INLINE_IMAGES_FEATURE,
  /** Sheet figures with a saved PDF page and reversible crop margins. */
  documentsSheetPdf: SHEET_PDF_FEATURE,
  /** Dec 2026: linked elements hidden in a view one by one, by IFC GlobalId (`ReferenceDisplay.hiddenElements`). An older peer's strict view schema refuses the field, so writers refuse first. Advertised by both peers. */
  viewsLinkedHiddenElements: VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE,
} as const;

/** The feature a gated record step names: readers of `<kind>` at `<version>`. */
export function recordFeature(kind: string, version: number): string {
  return `schema:${kind}@${version}`;
}

export const protocolSchema = z.object({
  version: z.number().int().min(1).max(1000),
  features: z.array(z.string().min(1).max(100)).max(200),
});
export type Protocol = z.infer<typeof protocolSchema>;

/** Peers that send no `protocol` (deployed before round 5). */
export const LEGACY_PROTOCOL: Protocol = { version: 1, features: [] };

/** What a peer speaks: its advertised protocol, or version 1 with no features. */
export function peerProtocol(advertised: Protocol | undefined): Protocol {
  return advertised ?? LEGACY_PROTOCOL;
}

export function peerHas(protocol: Protocol | undefined, feature: string): boolean {
  return protocol !== undefined && protocol.features.includes(feature);
}

/** Features a client of this release reads. */
export const CLIENT_FEATURES: readonly string[] = [
  PROTOCOL_FEATURES.welcomeParts,
  PROTOCOL_FEATURES.savedSnapshotReceipts,
  PROTOCOL_FEATURES.modelWriteAccess,
  PROTOCOL_FEATURES.unknownMessageAck,
  PROTOCOL_FEATURES.recordSchemaVersion,
  PROTOCOL_FEATURES.servicesRegistry,
  PROTOCOL_FEATURES.linksDesign,
  PROTOCOL_FEATURES.partsConnectorValues,
  PROTOCOL_FEATURES.packsPins,
  PROTOCOL_FEATURES.elementsCore,
  PROTOCOL_FEATURES.spacesParameterRates,
  PROTOCOL_FEATURES.partsPackValues,
  PROTOCOL_FEATURES.partsUnitCodes,
  PROTOCOL_FEATURES.partsLineHost,
  PROTOCOL_FEATURES.elementTypes,
  PROTOCOL_FEATURES.partitionClassDisciplines,
  PROTOCOL_FEATURES.disciplinesRegistry,
  PROTOCOL_FEATURES.organizationSetup,
  PROTOCOL_FEATURES.questionsAnswers,
  PROTOCOL_FEATURES.questionsThreads,
  PROTOCOL_FEATURES.questionsCustody,
  PROTOCOL_FEATURES.questionsForwardPerson,
  PROTOCOL_FEATURES.questionsDocumentRefs,
  PROTOCOL_FEATURES.submittalsRecords,
  PROTOCOL_FEATURES.submittalsDivergence,
  PROTOCOL_FEATURES.validityReliance,
  PROTOCOL_FEATURES.branchesStateBroadcast,
  PROTOCOL_FEATURES.kindsAddonOwned,
  PROTOCOL_FEATURES.partsConnectorEndTypes,
  PROTOCOL_FEATURES.partsDirectJoins,
  PROTOCOL_FEATURES.routingRunFace,
  PROTOCOL_FEATURES.actorsProvider,
  PROTOCOL_FEATURES.pipesAddonProducts,
  PROTOCOL_FEATURES.kindsAddonShapes,
  PROTOCOL_FEATURES.signoffsCheckingContext,
  PROTOCOL_FEATURES.signoffsDispositions,
  PROTOCOL_FEATURES.typicalsMirror,
  PROTOCOL_FEATURES.blocksCalc,
  PROTOCOL_FEATURES.analysisResults,
  PROTOCOL_FEATURES.viewsHashMarks,
  PROTOCOL_FEATURES.diagramsFaultCurrent,
  PROTOCOL_FEATURES.spacesBounded,
  PROTOCOL_FEATURES.spacesSeparators,
  PROTOCOL_FEATURES.spacesNested,
  PROTOCOL_FEATURES.elementsCreate,
  PROTOCOL_FEATURES.viewsTypLabels,
  PROTOCOL_FEATURES.pipesOpenSpecs,
  PROTOCOL_FEATURES.routingProfilePaths,
  PROTOCOL_FEATURES.routingTapFaces,
  PROTOCOL_FEATURES.libraryAddonRows,
  PROTOCOL_FEATURES.routingTapOffset,
  PROTOCOL_FEATURES.routingInsertPart,
  PROTOCOL_FEATURES.diagramsOpenKinds,
  PROTOCOL_FEATURES.routingConnectInto,
  PROTOCOL_FEATURES.geometrySolidProgram2,
  PROTOCOL_FEATURES.schedulesEditSteps,
  PROTOCOL_FEATURES.tagsMaskLeader,
  PROTOCOL_FEATURES.schedulesColumnWidths,
  PROTOCOL_FEATURES.scheduleAutoCount,
  PROTOCOL_FEATURES.schedulesListFilters,
  PROTOCOL_FEATURES.schedulesFooterNotes,
  PROTOCOL_FEATURES.projectParameters,
  PROTOCOL_FEATURES.routingPlusEveryRun,
  PROTOCOL_FEATURES.routingTeeRunOn,
  PROTOCOL_FEATURES.tagsSlopeArrow,
  PROTOCOL_FEATURES.wallsTopConstraint,
  PROTOCOL_FEATURES.wallsSurfaceBinding,
  PROTOCOL_FEATURES.wallsEndAttachment,
  PROTOCOL_FEATURES.annotationLinkedAnchors,
  PROTOCOL_FEATURES.elementsLinkedCopy,
  PROTOCOL_FEATURES.levelsStarter,
  PROTOCOL_FEATURES.levelsBuildingStory,
  PROTOCOL_FEATURES.documentsPrintBlackOnly,
  PROTOCOL_FEATURES.documentsTitleBlockBorders,
  PROTOCOL_FEATURES.documentsAlignmentGuides,
  PROTOCOL_FEATURES.partsWallFaceHost,
  PROTOCOL_FEATURES.partsDatumFrames,
  PROTOCOL_FEATURES.partsSavedSlider,
  PROTOCOL_FEATURES.partsLinkedWallFace,
  PROTOCOL_FEATURES.viewSymbolScale,
  PROTOCOL_FEATURES.viewSchematicDetail,
  PROTOCOL_FEATURES.annotationTextStyles,
  PROTOCOL_FEATURES.viewLinkRouting,
  PROTOCOL_FEATURES.partsLongTextValues,
  PROTOCOL_FEATURES.partsExtendedConnectors,
  PROTOCOL_FEATURES.viewAnalysisOverlay,
  PROTOCOL_FEATURES.viewportNorthArrowOffset,
  PROTOCOL_FEATURES.viewportTitle,
  PROTOCOL_FEATURES.draftingCadStandards,
  PROTOCOL_FEATURES.draftingDetailSource,
  PROTOCOL_FEATURES.viewsHiddenElements,
  PROTOCOL_FEATURES.diagramsFilters,
  PROTOCOL_FEATURES.diagramsLinkLoads,
  PROTOCOL_FEATURES.organizationElementLocks,
  PROTOCOL_FEATURES.viewsRangeAndBrowser,
  PROTOCOL_FEATURES.viewsFloorUnderlay,
  PROTOCOL_FEATURES.viewsSiteImagery,
  PROTOCOL_FEATURES.viewsGridHeads,
  PROTOCOL_FEATURES.viewsAnnotated3d,
  PROTOCOL_FEATURES.viewsTemplates,
  PROTOCOL_FEATURES.documentsSheetMarkups,
  PROTOCOL_FEATURES.graphDeterminations,
  PROTOCOL_FEATURES.siteCrs,
  PROTOCOL_FEATURES.viewProfile,
  PROTOCOL_FEATURES.siteLocation,
  PROTOCOL_FEATURES.draftingCallouts,
  PROTOCOL_FEATURES.draftingComponentOptions,
  PROTOCOL_FEATURES.underlaysCad3d,
  PROTOCOL_FEATURES.partsFormulaInverseTrig,
  PROTOCOL_FEATURES.geometryPartMechanism1,
  PROTOCOL_FEATURES.partsPositionValues,
  PROTOCOL_FEATURES.partsConnectorRole,
  PROTOCOL_FEATURES.partsConnectorDispositions,
  PROTOCOL_FEATURES.projectPublication,
  PROTOCOL_FEATURES.viewsFlythrough,
  PROTOCOL_FEATURES.documentsSheetInlineImages,
  PROTOCOL_FEATURES.documentsSheetPdf,
  PROTOCOL_FEATURES.viewsLinkedHiddenElements,
  PROTOCOL_FEATURES.elementsCreatePolyline,
  PROTOCOL_FEATURES.elementsCreateLongValues,
  PROTOCOL_FEATURES.slabsEdgeThickening,
  PROTOCOL_FEATURES.tagsStructuralStyles,
  PROTOCOL_FEATURES.placementAnchors,
];

/** Features a model server of this release stores and forwards. */
export const SERVER_FEATURES: readonly string[] = [
  PROTOCOL_FEATURES.scriptExactReview,
  PROTOCOL_FEATURES.unknownMessageAck,
  PROTOCOL_FEATURES.recordSchemaVersion,
  PROTOCOL_FEATURES.servicesRegistry,
  PROTOCOL_FEATURES.linksDesign,
  PROTOCOL_FEATURES.partsConnectorValues,
  PROTOCOL_FEATURES.packsPins,
  PROTOCOL_FEATURES.elementsCore,
  PROTOCOL_FEATURES.spacesParameterRates,
  PROTOCOL_FEATURES.partsPackValues,
  PROTOCOL_FEATURES.partsUnitCodes,
  PROTOCOL_FEATURES.partsLineHost,
  PROTOCOL_FEATURES.elementTypes,
  PROTOCOL_FEATURES.partitionClassDisciplines,
  PROTOCOL_FEATURES.disciplinesRegistry,
  PROTOCOL_FEATURES.organizationSetup,
  PROTOCOL_FEATURES.questionsAnswers,
  PROTOCOL_FEATURES.questionsThreads,
  PROTOCOL_FEATURES.questionsCustody,
  PROTOCOL_FEATURES.questionsForwardPerson,
  PROTOCOL_FEATURES.questionsDocumentRefs,
  PROTOCOL_FEATURES.submittalsRecords,
  PROTOCOL_FEATURES.submittalsDivergence,
  PROTOCOL_FEATURES.validityReliance,
  PROTOCOL_FEATURES.kindsAddonOwned,
  PROTOCOL_FEATURES.partsConnectorEndTypes,
  PROTOCOL_FEATURES.partsDirectJoins,
  PROTOCOL_FEATURES.routingRunFace,
  PROTOCOL_FEATURES.actorsProvider,
  PROTOCOL_FEATURES.pipesAddonProducts,
  PROTOCOL_FEATURES.kindsAddonShapes,
  PROTOCOL_FEATURES.signoffsCheckingContext,
  PROTOCOL_FEATURES.signoffsDispositions,
  PROTOCOL_FEATURES.typicalsMirror,
  PROTOCOL_FEATURES.blocksCalc,
  PROTOCOL_FEATURES.analysisResults,
  PROTOCOL_FEATURES.viewsHashMarks,
  PROTOCOL_FEATURES.diagramsFaultCurrent,
  PROTOCOL_FEATURES.spacesBounded,
  PROTOCOL_FEATURES.spacesSeparators,
  PROTOCOL_FEATURES.spacesNested,
  PROTOCOL_FEATURES.elementsCreate,
  PROTOCOL_FEATURES.viewsTypLabels,
  PROTOCOL_FEATURES.pipesOpenSpecs,
  PROTOCOL_FEATURES.routingProfilePaths,
  PROTOCOL_FEATURES.routingTapFaces,
  PROTOCOL_FEATURES.libraryAddonRows,
  PROTOCOL_FEATURES.routingTapOffset,
  PROTOCOL_FEATURES.routingInsertPart,
  PROTOCOL_FEATURES.diagramsOpenKinds,
  PROTOCOL_FEATURES.routingConnectInto,
  PROTOCOL_FEATURES.geometrySolidProgram2,
  PROTOCOL_FEATURES.schedulesEditSteps,
  PROTOCOL_FEATURES.tagsMaskLeader,
  PROTOCOL_FEATURES.schedulesColumnWidths,
  PROTOCOL_FEATURES.scheduleAutoCount,
  PROTOCOL_FEATURES.schedulesListFilters,
  PROTOCOL_FEATURES.schedulesFooterNotes,
  PROTOCOL_FEATURES.projectParameters,
  PROTOCOL_FEATURES.routingPlusEveryRun,
  PROTOCOL_FEATURES.routingTeeRunOn,
  PROTOCOL_FEATURES.tagsSlopeArrow,
  PROTOCOL_FEATURES.wallsTopConstraint,
  PROTOCOL_FEATURES.wallsSurfaceBinding,
  PROTOCOL_FEATURES.wallsEndAttachment,
  PROTOCOL_FEATURES.annotationLinkedAnchors,
  PROTOCOL_FEATURES.elementsLinkedCopy,
  PROTOCOL_FEATURES.levelsStarter,
  PROTOCOL_FEATURES.levelsBuildingStory,
  PROTOCOL_FEATURES.documentsPrintBlackOnly,
  PROTOCOL_FEATURES.documentsTitleBlockBorders,
  PROTOCOL_FEATURES.documentsAlignmentGuides,
  PROTOCOL_FEATURES.partsWallFaceHost,
  PROTOCOL_FEATURES.partsDatumFrames,
  PROTOCOL_FEATURES.partsSavedSlider,
  PROTOCOL_FEATURES.partsLinkedWallFace,
  PROTOCOL_FEATURES.viewSymbolScale,
  PROTOCOL_FEATURES.viewSchematicDetail,
  PROTOCOL_FEATURES.annotationTextStyles,
  PROTOCOL_FEATURES.viewLinkRouting,
  PROTOCOL_FEATURES.partsLongTextValues,
  PROTOCOL_FEATURES.partsExtendedConnectors,
  PROTOCOL_FEATURES.viewAnalysisOverlay,
  PROTOCOL_FEATURES.viewportNorthArrowOffset,
  PROTOCOL_FEATURES.viewportTitle,
  PROTOCOL_FEATURES.draftingCadStandards,
  PROTOCOL_FEATURES.draftingDetailSource,
  PROTOCOL_FEATURES.viewsHiddenElements,
  PROTOCOL_FEATURES.diagramsFilters,
  PROTOCOL_FEATURES.diagramsLinkLoads,
  PROTOCOL_FEATURES.organizationElementLocks,
  PROTOCOL_FEATURES.viewsRangeAndBrowser,
  PROTOCOL_FEATURES.viewsFloorUnderlay,
  PROTOCOL_FEATURES.viewsSiteImagery,
  PROTOCOL_FEATURES.viewsGridHeads,
  PROTOCOL_FEATURES.viewsAnnotated3d,
  PROTOCOL_FEATURES.viewsTemplates,
  PROTOCOL_FEATURES.documentsSheetMarkups,
  PROTOCOL_FEATURES.graphDeterminations,
  PROTOCOL_FEATURES.siteCrs,
  PROTOCOL_FEATURES.viewProfile,
  PROTOCOL_FEATURES.siteLocation,
  PROTOCOL_FEATURES.draftingCallouts,
  PROTOCOL_FEATURES.draftingComponentOptions,
  PROTOCOL_FEATURES.underlaysCad3d,
  PROTOCOL_FEATURES.partsFormulaInverseTrig,
  PROTOCOL_FEATURES.geometryPartMechanism1,
  PROTOCOL_FEATURES.partsPositionValues,
  PROTOCOL_FEATURES.partsConnectorRole,
  PROTOCOL_FEATURES.partsConnectorDispositions,
  PROTOCOL_FEATURES.projectPublication,
  PROTOCOL_FEATURES.viewsFlythrough,
  PROTOCOL_FEATURES.documentsSheetInlineImages,
  PROTOCOL_FEATURES.documentsSheetPdf,
  PROTOCOL_FEATURES.viewsLinkedHiddenElements,
  PROTOCOL_FEATURES.elementsCreatePolyline,
  PROTOCOL_FEATURES.elementsCreateLongValues,
  PROTOCOL_FEATURES.slabsEdgeThickening,
  PROTOCOL_FEATURES.tagsStructuralStyles,
  PROTOCOL_FEATURES.placementAnchors,
];

/** This client's protocol: the release's features plus every gated record shape its kernel registered (it reads them). */
export function clientProtocol(extra: readonly string[] = []): Protocol {
  return { version: PROTOCOL_VERSION, features: [...new Set([...CLIENT_FEATURES, PROTOCOL_FEATURES.spacesReferenceMeasurements, PROTOCOL_FEATURES.exactBatchRevision, PROTOCOL_FEATURES.partsSections, PROTOCOL_FEATURES.partsSchematic, PROTOCOL_FEATURES.diagramsSchematicHints, PROTOCOL_FEATURES.modelPerformanceData, ...gatedRecordFeatures(), ...extra])] };
}

/** This server's protocol: the release's features plus every gated record shape its kernel registered (it stores and forwards them). */
export function serverProtocol(extra: readonly string[] = []): Protocol {
  return { version: PROTOCOL_VERSION, features: [...new Set([...SERVER_FEATURES, PROTOCOL_FEATURES.spacesReferenceMeasurements, PROTOCOL_FEATURES.exactBatchRevision, PROTOCOL_FEATURES.partsSections, PROTOCOL_FEATURES.partsSchematic, PROTOCOL_FEATURES.diagramsSchematicHints, PROTOCOL_FEATURES.modelPerformanceData, ...gatedRecordFeatures(), ...extra])] };
}
