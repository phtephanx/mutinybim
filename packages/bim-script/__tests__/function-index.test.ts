/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
import { indexNames } from "../src/function-index";
import { KIT_ENTRIES, kitFunctionIndex } from "../src/reference";

it("resolves every built-in name as before, including mixed case and duplicate keys", () => {
  for (const entry of KIT_ENTRIES) {
    const name = entry.name.toLowerCase();
    expect(kitFunctionIndex().find(" " + name + " ")).toBe(KIT_ENTRIES.find(e => e.name.toLowerCase() === name));
  }
  expect(kitFunctionIndex().find("routes.")).toBeUndefined();
});

it("pages a large namespace in stable order and stops at the next namespace", () => {
  const names = Array.from({ length: 10_000 }, (_, i) => "kit.fn" + String(i).padStart(5, "0"));
  const entries = ["before", ...names, "kitZ.after"].reverse().map(name => ({ name }));
  const index = indexNames(entries);
  const found: string[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page = index.list("KIT.", offset);
    expect(page.names.length).toBeLessThanOrEqual(32);
    found.push(...page.names);
    if (page.next !== null) expect(page.next).toBeGreaterThan(offset);
    offset = page.next;
  }
  expect(found).toEqual(names);
  expect(index.list("kit.", names.length)).toEqual({ names: [], next: null });
  expect(index.list("missing")).toEqual({ names: [], next: null });
  expect(index.find("kit.fn09999")?.name).toBe(names.at(-1));
  expect(() => index.list("kit.", -1)).toThrow(RangeError);
});
