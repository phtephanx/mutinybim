/** Type-checks in-memory files with the TypeScript 7 API, the way an editor checks a script against the kit's declarations. */
import { createFileSystemLayer } from "@typescript/native/fs";
import { API, flattenDiagnosticMessage, ModuleKind, ModuleResolutionKind, ScriptTarget, type Checker, type Program } from "@typescript/native/sync";

const OPTIONS = {
  strict: true,
  noEmit: true,
  target: ScriptTarget.ES2022,
  module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.Bundler,
  lib: ["lib.es2022.d.ts"],
  types: [],
};

export interface Finding {
  /** The in-memory file, or "(global)" for an error that belongs to no file. */
  readonly file: string;
  readonly line: number;
  readonly code: number;
  readonly text: string;
}

/** Compiles the in-memory files and hands the program to `read`. Anything else they import resolves from disk. */
export function withProgram<T>(files: ReadonlyMap<string, string>, read: (program: Program, checker: Checker) => T, skipLibCheck = true): T {
  const api = new API();
  try {
    const snapshot = api.createSnapshot({
      fileSystem: createFileSystemLayer([...files]),
      createPrograms: [{ rootFiles: [...files.keys()], compilerOptions: { ...OPTIONS, skipLibCheck } }],
    });
    const program = snapshot.operation.createdPrograms[0];
    // A file the compiler never read has no errors, so a missing one must not pass as clean.
    for (const [name, text] of files) if (program.getSourceFile(name)?.text !== text) throw new Error(`not in program: ${name}`);
    const project = snapshot.getProject(program.id);
    if (!project) throw new Error("the snapshot has no project for its program");
    return read(program, project.checker);
  } finally {
    api.close();
  }
}

/** Check the entire program, including imports. Only declaration comparisons that
 * import the real runtime restrict diagnostics to the in-memory comparison files.
 * `skipLibCheck: false` checks `.d.ts` files too. */
export function typeCheck(files: ReadonlyMap<string, string>, { skipLibCheck = true, rootsOnly = false } = {}): Finding[] {
  return withProgram(files, (program) => {
    const names = rootsOnly ? [...files.keys()] : undefined;
    return [
      ...program.getProgramDiagnostics(),
      ...program.getGlobalDiagnostics(),
      ...program.getSyntacticDiagnostics(names),
      ...program.getSemanticDiagnostics(names),
    ].map((d) => ({
      file: d.fileName ?? "(global)",
      line: d.startPosition ? d.startPosition.line + 1 : 0,
      code: d.code,
      text: flattenDiagnosticMessage(d, "\n"),
    }));
  }, skipLibCheck);
}
