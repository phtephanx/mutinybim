/** @jest-environment node */
// copyOfShowcase builds the Showcase once and hands out parsed copies. A copy
// of a seed that names its own model id would keep the wrong id, so then it
// must build afresh under the id asked for. The build is faked: this checks
// the copy rule, not the campus.

type Seed = typeof import("../src/seed/showcase");

function withFakeSeed(build: (modelId: string) => unknown, check: (copy: typeof import("../src/seed/showcase-copy").copyOfShowcase) => void): string[] {
  const builds: string[] = [];
  jest.isolateModules(() => {
    jest.doMock("../src/seed/showcase", (): Partial<Seed> => ({
      createShowcaseDemoModel: ((modelId = "showcase-demo") => { builds.push(modelId); return build(modelId); }) as Seed["createShowcaseDemoModel"],
    }));
    check(require("../src/seed/showcase-copy").copyOfShowcase);
  });
  return builds;
}

const fake = (modelId: string, label: string) => ({ modelId, revision: 0, connections: [], settings: {}, elements: { a: { id: "a", kind: "level", name: label, elevationMm: 0 } } });

test("builds once, then every copy is detached and carries its own id", () => {
  const builds = withFakeSeed((id) => fake(id, "Level 1"), (copyOfShowcase) => {
    const first = copyOfShowcase("m-first");
    const second = copyOfShowcase("m-second");
    expect([first.modelId, second.modelId]).toEqual(["m-first", "m-second"]);
    expect(first.elements).toEqual(second.elements);
    expect(first.elements.a).not.toBe(second.elements.a);
    expect(copyOfShowcase().modelId).toBe("showcase-demo");
  });
  expect(builds).toHaveLength(1);
});

test("a seed that names its own model id is built afresh under the id asked for", () => {
  const builds = withFakeSeed((id) => fake(id, `Datum of ${id}`), (copyOfShowcase) => {
    const copy = copyOfShowcase("m-own");
    expect(copy.modelId).toBe("m-own");
    expect(copy.elements.a).toMatchObject({ name: "Datum of m-own" });
  });
  expect(builds.slice(1)).toEqual(["m-own"]);
});
