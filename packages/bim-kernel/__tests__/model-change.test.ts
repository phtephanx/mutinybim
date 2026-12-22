// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, applyModelChange, asElementId, asRevision, executeCommand, modelChange, type Command, type ModelState } from "@permitzip/bim-kernel";

function run(state: ModelState, ...commands: readonly Command[]): ModelState {
  return commands.reduce((model, command) => {
    const result = executeCommand(model, command);
    if (!result.ok) throw new Error(result.error.message);
    return result.model;
  }, state);
}

const level = (n: number, name = `Floor ${n}`): Command => ({ type: "create_level", levelId: asElementId(`level-${n}`), name, elevationMm: n * 3000 });
const base = run(
  { modelId: "main", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS },
  ...Array.from({ length: 50 }, (_, n) => level(n)),
);
const without = (model: ModelState, id: string): ModelState => {
  const { [id]: _gone, ...elements } = model.elements;
  return { ...model, elements };
};
const sent = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

test("says only what was added, changed and removed, and gives the same model back in the same order", () => {
  const edited = without(run(base, level(90)), "level-7");
  const after: ModelState = { ...edited, modelId: "main~east", elements: { ...edited.elements, "level-3": { ...edited.elements["level-3"]! } } };
  const change = modelChange(base, after)!;
  expect(Object.keys(change.elements)).toEqual(["level-3", "level-90"]);
  expect(change.removed).toEqual(["level-7"]);

  const held = sent(base);
  const again = applyModelChange(held, sent(change));
  // Text compares the order of the elements too, which is what schedules and drawings read.
  expect(JSON.stringify(again.elements)).toBe(JSON.stringify(after.elements));
  expect(again).toEqual(sent(after));
  // What did not change is the same object, so it is not drawn or compared twice.
  expect(again.elements["level-8"]).toBe(held.elements["level-8"]);
});

test("the same elements say nothing", () => {
  expect(modelChange(base, { ...base, modelId: "main~east" })).toMatchObject({ elements: {}, removed: [] });
});

test("an order that could not be given back is not said as a change", () => {
  const moved: ModelState = { ...base, elements: { ...without(base, "level-0").elements, "level-0": base.elements["level-0"]! } };
  expect(modelChange(base, moved)).toBeNull();
  const first: ModelState = { ...base, elements: { "level-new": base.elements["level-0"]!, ...base.elements } };
  expect(modelChange(base, first)).toBeNull();
});

test("preserves dictionary keys and element order through a JSON branch transfer", () => {
  const after = { ...base, elements: { ...base.elements, ["__proto__"]: { ...base.elements["level-3"]!, id: asElementId("__proto__") } } };
  const change = modelChange(base, after)!;
  const again = applyModelChange(sent(base), sent(change));
  expect(Object.hasOwn(again.elements, "__proto__")).toBe(true);
  expect(JSON.stringify(again.elements)).toBe(JSON.stringify(after.elements));
});
