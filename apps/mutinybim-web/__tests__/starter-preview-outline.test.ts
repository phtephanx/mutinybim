/** @jest-environment node */
// My models draws the starter cards in a request. Those cards must come from
// the outline the Showcase seed declares, never from building the campus:
// that build takes seconds and grows with every Showcase sheet.

test("the starter cards are read without building the Showcase", () => {
  const actual: typeof import("@permitzip/bim-first-party/seed") = jest.requireActual("@permitzip/bim-first-party/seed");
  const builds: string[] = [];
  jest.isolateModules(() => {
    jest.doMock("@permitzip/bim-first-party/seed", () => ({
      ...actual,
      createShowcaseDemoModel: (modelId?: string) => {
        builds.push(modelId ?? "showcase-demo");
        throw new Error("a starter card built the Showcase");
      },
    }));
    const models: typeof import("../src/models") = require("../src/models");
    const sample = models.previewOfStarter("sample");
    expect(sample).toMatchObject({ kind: "sample", label: "The sample building showcase" });
    expect({ levels: sample?.levels, sheets: sample?.sheets, pins: sample?.pins }).toEqual(actual.SHOWCASE_OUTLINE);
    expect(models.previewsOfStarters().map(({ kind }) => kind)).toEqual(["blank", "sample"]);
  });
  expect(builds).toEqual([]);
});
