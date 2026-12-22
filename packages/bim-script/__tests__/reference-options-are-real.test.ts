/**
 * The options the reference names for a kit function are fields its
 * parameters really take (PR #284 review). building.floor and building.roof
 * take `Omit<ChainSpec, "topLevel" | "topOffset" | …>`, so a search for
 * "topLevel" must not offer them those fields; and a command name asked for
 * as itself (`lock_elements`) is that command, not its opposite.
 *
 * The check reads each function's parameters with the TypeScript compiler
 * from kitDeclarations(), so Omit, Pick, Extract, intersections and
 * `extends` resolve the way a script author's editor resolves them.
 */
import { isModuleDeclaration } from "@typescript/native/ast";
import { isUnionType, TypeFlags, type Symbol, type Type } from "@typescript/native/sync";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { KIT_ENTRIES, kitDeclarations, kitOptions, nearCommandNames, searchReference, type ReferenceHit } from "../src/reference";
import { withProgram } from "./support/type-check";

const optionsOf = (hits: readonly ReferenceHit[], name: string) => {
  const hit = hits.find((h) => h.name === name);
  return hit && "options" in hit ? hit.options : undefined;
};

/**
 * The property names each kit function's parameters take, read by the
 * compiler. A parameter whose type the declarations don't resolve (an error
 * type, which has no properties) leaves its function unchecked: null.
 */
function realParameterFields(): Map<string, Set<string> | null> {
  const file = "/kit/bim-script.d.ts";
  return withProgram(new Map([[file, kitDeclarations()]]), (program, checker) => {
    const decl = program.getSourceFile(file)?.statements.find(isModuleDeclaration);
    const moduleSymbol = decl ? checker.getSymbolAtLocation(decl.name) : undefined;
    if (!moduleSymbol) throw new Error("kitDeclarations() declares no module");
    const exports = new Map(checker.getExportsOfModule(moduleSymbol).map((s) => [s.name, s]));
    const out = new Map<string, Set<string> | null>();
    for (const entry of KIT_ENTRIES) {
      const [head = "", ...rest] = entry.name.split(".");
      // ctx.* and PartBuilder.* are members of the ScriptContext and PartBuilder interfaces; the rest are exports.
      const iface = head === "ctx" ? exports.get("ScriptContext") : head === "PartBuilder" ? exports.get("PartBuilder") : undefined;
      const headSymbol = exports.get(head);
      let type: Type | undefined = iface ? checker.getDeclaredTypeOfSymbol(iface) : headSymbol ? checker.getTypeOfSymbol(headSymbol) : undefined;
      for (const part of rest) {
        const prop: Symbol | undefined = type ? checker.getPropertyOfType(type, part) : undefined;
        type = prop ? checker.getTypeOfSymbol(prop) : undefined;
      }
      if (!type) continue;
      let fields: Set<string> | null = new Set<string>();
      for (const sig of type.getCallSignatures()) {
        for (const param of sig.getParameters()) {
          const t = checker.getNonNullableType(checker.getTypeOfSymbol(param));
          if (t.flags & TypeFlags.Any) fields = null;
          for (const member of isUnionType(t) ? t.getTypes() : [t]) for (const p of checker.getPropertiesOfType(member)) fields?.add(p.name);
        }
      }
      out.set(entry.name, fields);
    }
    return out;
  });
}

describe("reference-options-are-real", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("every option the reference names for a kit function is a field one of its parameters takes", () => {
    const real = realParameterFields();
    const checked = KIT_ENTRIES.filter((e) => real.get(e.name));
    expect(checked.length).toBeGreaterThan(KIT_ENTRIES.length * 0.9);
    const unreal = checked.flatMap((e) => {
      const fields = real.get(e.name) ?? new Set<string>();
      return kitOptions(e)
        .filter((o) => !fields.has(o))
        .map((o) => `${e.name}: ${o}`);
    });
    expect(unreal).toEqual([]);
  }, 120_000);

  it("building.floor and building.roof don't offer the ChainSpec fields their signatures leave out", () => {
    for (const name of ["building.floor", "building.roof"]) {
      const entry = KIT_ENTRIES.find((e) => e.name === name);
      expect(entry).toBeDefined();
      const options = entry ? kitOptions(entry) : [];
      expect(options).toEqual(expect.arrayContaining(["level", "points", "thickness", "baseOffset"]));
      for (const left of ["topLevel", "topOffset", "closed", "top", "base"]) expect(options).not.toContain(left);
    }
    const hits = searchReference("topLevel");
    expect(optionsOf(hits, "building.floor") ?? []).not.toContain("topLevel");
    expect(optionsOf(hits, "building.roof") ?? []).not.toContain("topLevel");
    expect(optionsOf(hits, "building.wall")).toContain("topLevel");
  });

  it("an interface that extends Omit<…> keeps its parent's fields but not the left-out one", () => {
    const entry = KIT_ENTRIES.find((e) => e.name === "electrical.runDaylightAnalysis");
    const options = entry ? kitOptions(entry) : [];
    expect(options).toEqual(expect.arrayContaining(["skyModel", "level", "gridSpacing"]));
    expect(options).not.toContain("daylight");
  });

  it("the routes options still include capEnd", () => {
    const entry = KIT_ENTRIES.find((e) => e.name === "routes.along");
    expect(entry ? kitOptions(entry) : []).toContain("capEnd");
  });

  it.each([["lock_elements"], ["demolish_elements"], ["Lock_Elements"], ["lock elements"]])("a real command name %s leads its own suggestions", (name) => {
    expect(nearCommandNames(name)[0]).toBe(name.toLowerCase().replace(/ /g, "_"));
  });
});
