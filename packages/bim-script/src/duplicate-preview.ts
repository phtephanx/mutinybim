// SPDX-License-Identifier: Apache-2.0
import { registerRevisionCarry, TYPE_INSTANCE_REACH_LIMIT, type ModelState, type TypeInstanceReach } from "@permitzip/bim-kernel";
import { activeLintRules, DUPLICATE_PIPE_RULE, LintEngine, readLintConfig, type Finding } from "@permitzip/bim-lint";

type Elements = ModelState["elements"];
interface Pending {
  readonly ids: readonly string[];
  readonly previous?: Pending;
}
interface Warm {
  readonly rules: ReturnType<typeof activeLintRules>;
  readonly engine: LintEngine;
  readonly base: Elements;
  readonly edits?: Pending;
}

// Bind by snapshot identity, never by model ID or revision number. The kernel
// carries deltas for both speculative and committed revisions. Wait until a
// snapshot is actually used as a head before advancing the shared index.
const indexes = new WeakMap<Elements, Warm>();
registerRevisionCarry("script.duplicate-preview", (from, to, ids) => {
  const held = indexes.get(from);
  if (held && held.engine.model?.elements === held.base) {
    indexes.set(to, { ...held, edits: { ids, previous: held.edits } });
  }
});

function indexAt(head: ModelState): LintEngine {
  const rules = activeLintRules();
  const held = indexes.get(head.elements);
  let engine: LintEngine;
  if (held && held.rules === rules && held.engine.model?.elements === held.base) {
    engine = held.engine;
    const changed = new Set<string>();
    for (let edit = held.edits; edit; edit = edit.previous) for (const id of edit.ids) changed.add(id);
    if (engine.model !== head) engine.advance(head, changed);
  } else {
    engine = new LintEngine([...rules.filter(rule => rule.id === "duplicate-footprint" ||
      (rule.previewOnPlacement && rule.scope === "element" && rule.kinds?.includes("part"))), DUPLICATE_PIPE_RULE]);
    engine.build(head);
  }
  indexes.set(head.elements, { engine, base: head.elements, rules });
  return engine;
}

function subject(el: Elements[string] | undefined): boolean {
  return el?.kind === "part" || el?.kind === "slab" || (el?.kind === "run_segment" && el.domain === "pipe");
}

/** Synchronous preview. Advance and restore the index before another caller can observe the draft. */
export function previewPlacementFindings(before: ModelState, after: ModelState, touched: readonly string[]): {
  readonly findings: readonly Finding[];
  readonly reach: TypeInstanceReach;
} | undefined {
  if (!touched.some(id => {
    const el = after.elements[id];
    return subject(el) || el?.kind === "part_type" || el?.kind === "element_type";
  })) return;
  const engine = indexAt(before);
  try {
    engine.advance(after, touched);
    const expanded = engine.withTypedInstances(touched, before, after);
    const instances = expanded.slice(touched.length).sort();
    const added = Math.min(instances.length, TYPE_INSTANCE_REACH_LIMIT);
    const ids = [...touched, ...instances.slice(0, added)].filter(id => subject(after.elements[id]));
    if (!ids.length) return;
    // Each of these rules queries its own neighbourhood. Running only the
    // affected subjects avoids both unrelated pairs and system-wide readers.
    const findings = engine.run({ box: null, documents: [], changed: ids }, { config: readLintConfig({ ruleset: "coordination" }) });
    return { findings, reach: { ids, added, omitted: instances.length - added } };
  } finally {
    engine.advance(before, touched);
  }
}
