import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { resolveNecEdition, type ProjectCodeAdoption, type ProjectElectricalAdoption } from "@permitzip/bim-calc";
import { readActiveCodeAdoptions, type ModelState } from "@permitzip/bim-kernel";
import type { BimToolPack } from "@permitzip/bim-mcp";
import { withSession, type Extra, type ResolveBimCaller } from "./runtime";
import type { ProjectCodeAdoptions } from "./calc/capabilities";
import { noAdoptedCodes } from "./calc/local";
import { localLintTools, noBranchActions, noLinkedSurfaces } from "./coordination/local";
import { localDrawingSetToolsHost, localLinkedStoreys, localRenderToolsHost } from "./drawings/local";
import { localCutSheetToolsHost, localScheduleToolsHost } from "./library/local";
import { localLinkedModelTools, memoryRouteDefaults, noPictureReader } from "./models/local";
import { memoryFirmParts } from "./parts/local";
import { localViewToolsHost } from "./views/local";
import { registerBimToolPacks, type BimToolPacksHost } from "./compose";

export interface ModelCodeAdoptionsSnapshot {
  readonly electrical: ProjectElectricalAdoption | null;
  readonly plumbing: ProjectCodeAdoption | null;
  readonly fuelGas: ProjectCodeAdoption | null;
  readonly jurisdiction: string | null;
  readonly stateCode: string | null;
}

function usStateFromJurisdiction(jurisdiction: string | null): string | null {
  if (!jurisdiction) return null;
  const m = jurisdiction.trim().toUpperCase().match(/^(?:US-)?([A-Z]{2})(?:$|[-\s,])/);
  return m?.[1] ?? null;
}

/**
 * Reads active model-level `code_of_record.*` and `jurisdiction` determinations
 * so local calc and electrical tools honor the model's recorded code of record
 * before refusing.
 */
export function readModelCodeAdoptions(model: Pick<ModelState, "elements">): ModelCodeAdoptionsSnapshot {
  const { jurisdiction, byDomain } = readActiveCodeAdoptions(model, {
    electrical: "Electrical",
    plumbing: "IPC",
    fuel_gas: "IFGC",
  });
  let electrical: ProjectElectricalAdoption | null = byDomain.electrical
    ? { codeName: byDomain.electrical.codeName, edition: byDomain.electrical.edition, status: byDomain.electrical.status, ...(byDomain.electrical.instrument ? { instrument: byDomain.electrical.instrument } : {}), ...(jurisdiction ? { jurisdiction } : {}) }
    : null;
  const plumbing: ProjectCodeAdoption | null = byDomain.plumbing
    ? { codeName: byDomain.plumbing.codeName, edition: byDomain.plumbing.edition, status: byDomain.plumbing.status, ...(byDomain.plumbing.instrument ? { instrument: byDomain.plumbing.instrument } : {}) }
    : null;
  const fuelGas: ProjectCodeAdoption | null = byDomain.fuel_gas
    ? { codeName: byDomain.fuel_gas.codeName, edition: byDomain.fuel_gas.edition, status: byDomain.fuel_gas.status, ...(byDomain.fuel_gas.instrument ? { instrument: byDomain.fuel_gas.instrument } : {}) }
    : null;

  if (!electrical && jurisdiction) {
    const fromJurisdiction = resolveNecEdition({ jurisdiction });
    if (fromJurisdiction.ok) {
      electrical = { codeName: "NEC", edition: fromJurisdiction.edition.edition, status: "confirmed" };
    }
  }

  return {
    electrical,
    plumbing,
    fuelGas,
    jurisdiction,
    stateCode: usStateFromJurisdiction(jurisdiction),
  };
}

interface LocalToolModelScope {
  readonly modelId: string;
  cached?: Promise<ModelCodeAdoptionsSnapshot | null>;
}

const localModelScope = new AsyncLocalStorage<LocalToolModelScope>();

async function loadScopedModelAdoptions(caller: ResolveBimCaller, extra: Extra, projectId: string): Promise<ModelCodeAdoptionsSnapshot | null> {
  const scope = localModelScope.getStore();
  if (!scope?.modelId) return null;
  if (!scope.cached) {
    scope.cached = (async () => {
      try {
        const who = await caller(extra, projectId, false);
        return await withSession(who, scope.modelId, undefined, async (s) => readModelCodeAdoptions(s.model()));
      } catch {
        return null;
      }
    })();
  }
  return scope.cached;
}

function localModelCodeAdoptions(caller: ResolveBimCaller, base: ProjectCodeAdoptions): ProjectCodeAdoptions {
  return {
    projectAdoption: async (extra, projectId) => {
      const fromBase = await base.projectAdoption(extra, projectId);
      if (fromBase) return fromBase;
      return (await loadScopedModelAdoptions(caller, extra, projectId))?.electrical ?? null;
    },
    plumbing: async (extra, projectId) => {
      const fromBase = await base.plumbing(extra, projectId);
      if (fromBase) return fromBase;
      return (await loadScopedModelAdoptions(caller, extra, projectId))?.plumbing ?? null;
    },
    fuelGas: async (extra, projectId) => {
      const fromBase = await base.fuelGas(extra, projectId);
      if (fromBase) return fromBase;
      return (await loadScopedModelAdoptions(caller, extra, projectId))?.fuelGas ?? null;
    },
  };
}

function withLocalModelCodeScope(server: McpServer, caller: ResolveBimCaller): McpServer {
  return new Proxy(server, {
    get(target, prop, receiver) {
      if (prop !== "registerTool") return Reflect.get(target, prop, receiver);
      return (name: string, config: unknown, handler: (...callArgs: unknown[]) => unknown) => {
        const wrapped = async (...callArgs: unknown[]) => {
          const rawArgs = callArgs[0];
          const modelId =
            typeof rawArgs === "object" &&
            rawArgs !== null &&
            "model_id" in rawArgs &&
            typeof (rawArgs as { model_id?: unknown }).model_id === "string" &&
            (rawArgs as { model_id: string }).model_id.trim().length > 0
              ? (rawArgs as { model_id: string }).model_id.trim()
              : null;
          if (!modelId) return handler(...callArgs);
          const scope: LocalToolModelScope = { modelId };
          return localModelScope.run(scope, async () => {
            if (name === "bim_run_calc" && typeof rawArgs === "object" && rawArgs !== null) {
              const argsRec = rawArgs as Record<string, unknown>;
              const needsState =
                !argsRec.state &&
                !argsRec.nec_edition &&
                !argsRec.plumbing_edition &&
                !argsRec.fuel_gas_edition &&
                typeof argsRec.project_id === "string";
              if (needsState) {
                const extra = (typeof callArgs[1] === "object" && callArgs[1] !== null ? callArgs[1] : {}) as Extra;
                const snap = await loadScopedModelAdoptions(caller, extra, argsRec.project_id as string);
                if (snap?.stateCode) {
                  return handler({ ...argsRec, state: snap.stateCode }, ...callArgs.slice(1));
                }
              }
            }
            return handler(...callArgs);
          });
        };
        return (target.registerTool as (n: string, c: unknown, h: unknown) => unknown)(name, config, wrapped);
      };
    },
  });
}

/**
 * Every add-on pack on one person's own computer: printed sheets, issued sets
 * and saved pictures are files under `dir`; schedules, firm parts, lint
 * settings and route defaults live in memory; local calc/electrical tools read
 * active `code_of_record.*` and `jurisdiction` determinations from the model
 * when no hosted Code Study override is supplied; what needs a hosted MutinyBIM
 * (Autodesk linking, branches, reading pictures with AI) answers in plain words
 * that it isn't available here. A host that keeps some of this elsewhere (a
 * hosted app recording stored sets in its database) passes those services in
 * `overrides`; the rest stay local.
 */
export function localToolPacksHost(local: { readonly caller: ResolveBimCaller; readonly runId: string; readonly person: string }, dir: string, overrides: Partial<BimToolPacksHost> = {}): BimToolPacksHost {
  mkdirSync(dir, { recursive: true });
  const firmParts = memoryFirmParts();
  const baseAdoptions = overrides.codeAdoptions ?? noAdoptedCodes;
  return {
    caller: local.caller,
    runId: async () => local.runId,
    lint: localLintTools(),
    views: localViewToolsHost(dir),
    drawingSet: localDrawingSetToolsHost(dir),
    render: localRenderToolsHost(dir),
    schedules: localScheduleToolsHost(),
    branches: noBranchActions,
    linkedModels: localLinkedModelTools,
    cutSheets: localCutSheetToolsHost(dir),
    pictures: noPictureReader,
    linkedStoreys: localLinkedStoreys(),
    linkedSurfaces: noLinkedSurfaces,
    routeDefaults: memoryRouteDefaults().store,
    firmParts: async () => firmParts,
    ...overrides,
    codeAdoptions: localModelCodeAdoptions(overrides.caller ?? local.caller, baseAdoptions),
  };
}

/** The tool names a registration makes, without serving anything. */
function namesOf(register: (server: McpServer) => void): string[] {
  const names: string[] = [];
  const recorder = { registerTool: (name: string) => (names.push(name), recorder) };
  register(recorder as unknown as McpServer);
  return names;
}

/** All the add-on families as one tool pack for the tool server, registered after the core. */
export function localToolPacks(local: { readonly caller: ResolveBimCaller; readonly runId: string; readonly person: string }, dir: string, overrides: Partial<BimToolPacksHost> = {}): BimToolPack {
  const host = localToolPacksHost(local, dir, overrides);
  return {
    id: "mutinybim-packs",
    purpose: "every MutinyBIM tool family beyond the core: parts, routing and fittings, electrical and plumbing, views, sheets and drafting, schedules, coordination",
    tools: namesOf((server) => registerBimToolPacks(server, host)),
    register: (server) => registerBimToolPacks(withLocalModelCodeScope(server, host.caller), host),
  };
}
