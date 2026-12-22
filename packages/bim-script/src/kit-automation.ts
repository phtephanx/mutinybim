// SPDX-License-Identifier: Apache-2.0
import { ScriptRunError, type ScriptContext } from "./context";
import { sliceHoldsAll } from "./slice";
import { sliceOf } from "./working";

export type RtuFanProof = "differential-pressure" | "airflow-switch" | "unassigned";

export interface RtuDrawingSpec {
  readonly equipmentId: string;
  /** First number for the four consecutive BA sheets. Defaults to 101. */
  readonly start?: number;
}

export interface RtuDrawingSet {
  /** False when the same five live drawings already exist. */
  readonly created: boolean;
  readonly sheets: readonly { number: string; name: string; sheetId: string; viewId: string }[];
}

export interface RtuReviewSpec {
  readonly equipmentId: string;
  /** Simulated input for one fan proof check. No device is read or commanded. */
  readonly proof?: {
    readonly request: boolean;
    readonly feedback: "on" | "off" | "unknown";
    readonly delayElapsed: boolean;
  };
}

export interface RtuConfigureSpec {
  readonly equipmentId: string;
  readonly controllerId: string;
  readonly expectedVersion?: number | null;
  readonly changes: {
    readonly fanProof?: RtuFanProof;
    readonly exhaustId?: string;
    /** Object instances by a control point's mark or id: they are saved on the points. */
    readonly bacnet?: { readonly deviceId?: number; readonly instances?: Readonly<Record<string, number>> };
    readonly network?: string;
    readonly sensorId?: string;
    readonly spaceId?: string;
    /** Controller terminals by a control point's mark or id: they are saved on the points. Supply only the ones being changed. An empty string clears one. */
    readonly channels?: Readonly<Record<string, string>>;
  };
}

/** One wired control point of the unit, its room sensors and its exhaust fans. */
export interface RtuControlPoint {
  readonly id: string;
  /** What `channels` and `bacnet.instances` take for it. Null while the point is only proposed by the unit's sections: add it first. */
  readonly key: string | null;
  readonly tag: string;
  readonly name: string;
  /** AI, AO, BI or BO. */
  readonly io: string;
  /** The device and section it is on. */
  readonly device: string;
  /** The controller terminal; "" when open. */
  readonly channel: string;
  readonly sourceId: string;
  readonly mapped: boolean;
  readonly unit: string;
  readonly trend: string;
  readonly check: string;
}

export interface RtuSimulation {
  readonly steps: readonly { atSec: number; mode: string; outputs: Readonly<Record<string, number | boolean | string | null>> }[];
  readonly events: readonly { atSec: number; id: string; state: string }[];
  readonly samples: readonly { atSec: number; tag: string; value: number | boolean | string | null; quality: string }[];
}

export interface RtuReview {
  readonly version: number | null;
  readonly integration: {
    readonly fanProof: RtuFanProof;
    readonly exhaustMark: string;
    readonly exhaustCfm: number | null;
    readonly exhaustId: string;
    readonly authority: "DDC requests / OEM outputs";
  };
  readonly bacnet: {
    readonly deviceId: number | null;
    /** The unit's control points: wired ones, then network values. `instance` is null until one is assigned. */
    readonly points: readonly {
      id: string | null; key: string | null; tag: string; name: string; device: string; objectType: string; instance: number | null; object: string; property: string; access: string;
      channel: string; wired: boolean; unit: string; setpoint: string; trend: string; alarm: string; furnished: string; description: string; mapped: boolean;
    }[];
    readonly csv: string;
  };
  /** The offline simulation's own case, not this unit's sequence: `sequence.review` has that. */
  readonly operation: {
    readonly sequence: readonly { id: string; title: string; text: string }[];
    readonly alarms: readonly { id: string; tag: string; priority: string; delaySec: number; condition: string; response: string; latched: boolean }[];
    readonly trends: readonly { tag: string; unit: string; method: string; intervalSec: number; retentionDays: number }[];
    readonly tests: readonly { id: string; title: string; procedure: string; expected: string; actual: string; passed: boolean }[];
  };
  readonly equipmentId: string;
  readonly mark: string;
  readonly controllerId: string | null;
  readonly controllerMark: string;
  readonly network: string;
  readonly sensorId: string | null;
  readonly spaceId: string | null;
  readonly confirmed: boolean;
  readonly sensors: readonly { readonly id: string; readonly mark: string; readonly spaceId: string | null; readonly space: string; readonly eligible: boolean }[];
  readonly spaces: readonly { readonly id: string; readonly name: string }[];
  readonly schedule: string;
  readonly sequence: string;
  readonly points: readonly RtuControlPoint[];
  /** The supply fan's own start and proof points. */
  readonly fan: { readonly command: RtuControlPoint | null; readonly proof: RtuControlPoint | null };
  readonly airflow: {
    readonly ratedCfm: number | null;
    readonly outdoorCfm: number | null;
    readonly connectedCfm: number | null;
    readonly differenceCfm: number | null;
    /** Design assumptions for individual spaces, separate from connected outlet flow. */
    readonly assumed: readonly { readonly spaceId: string; readonly cfm: number }[];
    readonly returnCfm: number | null;
    readonly grilles: readonly { readonly id: string; readonly levelId: string; readonly mark: string; readonly cfm: number | null; readonly spaceId: string | null }[];
    readonly outlets: readonly { readonly id: string; readonly levelId: string; readonly mark: string; readonly cfm: number | null; readonly spaceId: string | null }[];
  };
  readonly issues: readonly string[];
  readonly csv: string;
  readonly proof: "pass" | "pending" | "mismatch" | "inconclusive";
}

// A missing controller, assignment or room binding can only be diagnosed from
// complete kinds. In particular, a preview must see existing channel assignments.
function requireControls(ctx: ScriptContext, review: boolean): void {
  const slice = sliceOf(ctx);
  if (!slice) return;
  const kinds = ["part", "part_type", "service_link", "mechanical.rtu_controls", "mechanical.control_point", "space", "room", "zone"];
  if (review) kinds.push("mep_system", "run_segment", "run_fitting", "load_point");
  const missing = kinds.filter((kind) => !sliceHoldsAll(slice, kind));
  if (missing.length) throw new ScriptRunError(`To check the rooftop unit and its controls, add ${missing.map((kind) => JSON.stringify(kind)).join(", ")} to reads.kinds.`);
}

/** Review and edit design assignments in the working BIM model. */
export const automation = {
  /** Preview a coordinated set of five live drawings. The pack checks the whole range before any edit. */
  drawings(ctx: ScriptContext, spec: RtuDrawingSpec): RtuDrawingSet {
    const plan = ctx.read<{ commands: readonly unknown[]; sheets: RtuDrawingSet["sheets"] }>("mechanical.rtu_drawings", spec);
    for (const command of plan.commands) ctx.editSteps(command);
    return { created: plan.commands.length > 0, sheets: plan.sheets };
  },

  review(ctx: ScriptContext, spec: RtuReviewSpec): RtuReview {
    requireControls(ctx, true);
    return ctx.read<RtuReview>("mechanical.rtu_controls", spec);
  },

  configure(ctx: ScriptContext, spec: RtuConfigureSpec): void {
    requireControls(ctx, false);
    ctx.edit({ type: "mechanical.configure_rtu", equipmentId: spec.equipmentId, controllerId: spec.controllerId,
      ...(spec.expectedVersion === undefined ? {} : { expectedVersion: spec.expectedVersion }), changes: spec.changes });
  },

  simulate(ctx: ScriptContext, spec: { equipmentId: string; scenarioId: string }): RtuSimulation {
    requireControls(ctx, false);
    return ctx.read<RtuSimulation>("mechanical.rtu_simulation", spec);
  },
};
