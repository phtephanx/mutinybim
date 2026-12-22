// SPDX-License-Identifier: Apache-2.0
import { linkedAuthoringTool, linkedToolDisplayName } from "../src/linked-authoring-tool";

const identify = (name: string, source: "application" | "header") =>
  name === "Example 2" || (source === "header" && name === "Writer 2") ? "Example" : null;

it("lets the adapter recognize aliases while retaining application precedence", () => {
  expect(linkedAuthoringTool({ applications: ["Example 2", "Example"], originatingSystem: "Other" }, identify)).toBe("Example");
  expect(linkedAuthoringTool({ applications: ["Writer 2"] }, identify)).toBe("Writer 2");
  expect(linkedAuthoringTool({ applications: ["Unknown"], originatingSystem: "Writer 2" }, identify)).toBe("Example");
  expect(linkedAuthoringTool({ originatingSystem: "Unfamiliar" }, identify)).toBeNull();
});

it("stays neutral on conflicting, incomplete or unsafe application evidence", () => {
  for (const name of ["Other", "x".repeat(256), "file.ifc", "path/to/name", "Unsafe”"]) {
    expect(linkedAuthoringTool({ applications: ["Example", name], originatingSystem: "Writer 2" }, identify)).toBeNull();
  }
  expect(linkedToolDisplayName("  Custom\u200b  app ")).toBe("Custom app");
  expect(linkedToolDisplayName("path/to/name")).toBeNull();
});
