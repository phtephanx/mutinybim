import { readFieldSummary, reviewReading, compareDecay, listeningMap, compareListeningMaps, type ListeningMap, type ListeningStudy, roomResponse, octaveDecay, earlyTrace, exchangeTreatment, reflectionPaths, type ReflectionStudy, acousticPanel, TREATMENT_SCHEDULE, treatmentTakeoff, type AcousticPanelSpec } from "@permitzip/bim-pack-architecture";
import type { ScriptContext } from "./context";
import { HOST_VOID_POINT, type ModelState } from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { onWorking, sliceOf } from "./working";

// A saved wall can have cuts omitted by the script's reads. For a wall created in this
// run, all openings are already in the working model. Never fetch extra records here.
function withPanelHosts<T>(ctx: ScriptContext, helper: string, ids: readonly string[], read: (model: ModelState) => T): T {
  return onWorking(ctx, helper, (model) => {
    const slice = sliceOf(ctx);
    if (!slice?.complete && ids.some((id) => {
      const panel = model.elements[id];
      return panel?.kind === "part" && panel.host?.kind === "wall_face" && (!slice || !!slice.elements[panel.host.elementId]);
    })) {
      const missing = activePackSet().items(HOST_VOID_POINT)
        .filter((row) => row.hostKinds.includes("wall") && (!slice || !sliceHoldsAll(slice, row.kind)))
        .map((row) => row.kind);
      if (missing.length) throw new ScriptReadError(`${helper} needs the cuts in the panel backing. Include ${missing.join(", ")} in reads.kinds.`);
    }
    return read(model);
  });
}

export type { ListeningMap, ListeningStudy, ReflectionStudy, AcousticPanelSpec, AcousticReport } from "@permitzip/bim-pack-architecture";

export const acoustics = {
  panel(spec: AcousticPanelSpec) {
    return acousticPanel(spec);
  },
  schedule(ctx: ScriptContext, id: string, name = TREATMENT_SCHEDULE.name): string {
    ctx.edit({ type: "create_view", viewId: id, name, viewType: "schedule",
      props: { discipline: "architecture", scheduleV2: { ...TREATMENT_SCHEDULE, name } } });
    return id;
  },
  paths(ctx: ScriptContext, study: ReflectionStudy) {
    return withPanelHosts(ctx, "acoustics.paths", study.panelIds, (model) => reflectionPaths(model, study));
  },
  listeningMap(ctx: ScriptContext, study: ListeningStudy) {
    return withPanelHosts(ctx, "acoustics.listeningMap", study.panelIds, (model) => listeningMap(model, study));
  },
  compareMaps(a: ListeningMap, b: ListeningMap) {
    return compareListeningMaps(a, b);
  },
  reviewReading(ctx: ScriptContext, study: ReflectionStudy, json: string) {
    const original = readFieldSummary(json);
    return withPanelHosts(ctx, "acoustics.reviewReading", study.panelIds, (model) => reviewReading(roomResponse(model, study), original));
  },
  compareDecay(firstJson: string, secondJson: string) {
    return compareDecay(readFieldSummary(firstJson), readFieldSummary(secondJson));
  },
  response(ctx: ScriptContext, study: ReflectionStudy) {
    return withPanelHosts(ctx, "acoustics.response", study.panelIds, (model) => roomResponse(model, study));
  },
  decay(csv: string) {
    return octaveDecay(csv);
  },
  trace(samples: readonly number[], rateHz: number, directSample: number) {
    return earlyTrace(samples, rateHz, directSample);
  },
  exchange(ctx: ScriptContext, first: string, second: string): void {
    const edits = withPanelHosts(ctx, "acoustics.exchange", [first, second], (model) => exchangeTreatment(model, first, second));
    for (const edit of edits) ctx.edit(edit);
  },
  takeoff(ctx: ScriptContext, ids: readonly string[]) {
    return withPanelHosts(ctx, "acoustics.takeoff", ids, (model) => treatmentTakeoff(model.elements, ids));
  },
};

/** Keep the result names in the generated script declarations available to package consumers. */
export type ReflectionResult = ReturnType<typeof acoustics.paths>;
export type ReflectionPointMm = Extract<ReflectionResult, { status: "Geometry only" }>["speakerMm"];
export type RoomResponse = ReturnType<typeof acoustics.response>;
export type ListeningComparison = ReturnType<typeof acoustics.compareMaps>;
export type ReadingReview = ReturnType<typeof acoustics.reviewReading>;
export type DecayDifference = ReturnType<typeof acoustics.compareDecay>;
export type OctaveDecay = ReturnType<typeof acoustics.decay>[number];
export type EarlyTrace = ReturnType<typeof acoustics.trace>;
