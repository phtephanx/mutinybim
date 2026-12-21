import type { ElectricalLoadEngine } from "../connections/engine";
import type { ElectricalRules } from "../connections/rules";
import { defineExtensionPoint, activePackSet, type PackSet } from "@permitzip/bim-kernel/packs";
import { catalogKey } from "@permitzip/bim-kernel";

// The registered rule sets alone, apart from the project profiles, so the
// catalog record's schema can refuse a reserved name without importing the
// registry that reads those records.

/**
 * Demand rule sets (v1). No `idOf`: stored ids ("nec-2023") predate registry
 * ids. The first row with an id wins, in set order (built-ins, first-party
 * packs, then the model's packs).
 */
export const DEMAND_RULE_SET_POINT = defineExtensionPoint<ElectricalRules>({ id: "kernel.demand_rule_set", version: 1, label: "Demand rule sets" });

export interface RuleTable {
  readonly byId: ReadonlyMap<string, ElectricalRules>;
  /** The ids as catalog names fold (case and spacing), so a record can't be saved or read under another spelling of one. */
  readonly folded: ReadonlySet<string>;
  /** Key by rule identity so released project labels cannot keep an engine alive. */
  readonly engines: WeakMap<ElectricalRules, ElectricalLoadEngine>;
}

export function ruleTable(set: PackSet = activePackSet()): RuleTable {
  return set.memo("kernel.demand_rule_set#table", () => {
    const byId = new Map<string, ElectricalRules>();
    for (const rules of set.items(DEMAND_RULE_SET_POINT)) if (!byId.has(rules.id)) byId.set(rules.id, rules);
    return { byId, folded: new Set([...byId.keys()].map(catalogKey)), engines: new WeakMap<ElectricalRules, ElectricalLoadEngine>() };
  });
}

/**
 * Registered rule ids are reserved in printed schedules, script reads, the
 * picker, the catalog read and the form. Compared as catalog names fold
 * (`catalogKey`: case and spacing), so a record named `NEC-2023` is as
 * reserved as `nec-2023`: it could otherwise print the same label with a
 * different number.
 */
export function hasRegisteredElectricalRules(id: string): boolean {
  return ruleTable().folded.has(catalogKey(id));
}
