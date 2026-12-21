/** @jest-environment node */
import { cliGrant, permitsTool } from "../src/cli-grant";

test("only the exact Main write grant accepts the apply pin returned by a preview", () => {
  const apply = "bim_apply_output";
  const args = { model_id: "workshop", branch: "main", script: { source: "example" } };
  const member = cliGrant("cli:member:workshop")!;
  expect(permitsTool(member, apply, args)).toBe(true);
  expect(permitsTool(member, apply, { ...args, model_id: "elsewhere" })).toBe(false);
  expect(permitsTool(member, apply, { ...args, branch: "option" })).toBe(false);
  expect(permitsTool(member, apply, { ...args, script: undefined })).toBe(false);
  expect(permitsTool(member, "bim_run_script", args)).toBe(false);
  expect(permitsTool(member, "bim_model_summary", args)).toBe(false);
  for (const scope of ["cli:read", "cli:read:workshop", "cli:branch:workshop~option"]) {
    const grant = cliGrant(scope)!;
    expect(permitsTool(grant, apply, args)).toBe(false);
    expect(permitsTool(grant, apply, { ...args, model_id: "workshop~option" })).toBe(false);
  }
});
