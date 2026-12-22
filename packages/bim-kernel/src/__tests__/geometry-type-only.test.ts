/** @jest-environment node */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  isCallExpression, isExportDeclaration, isExternalModuleReference, isIdentifier, isImportDeclaration, isImportEqualsDeclaration,
  isStringLiteralLikeNode, SyntaxKind, type Node,
} from "@typescript/native/ast";
import { API } from "@typescript/native/sync";

const SRC = path.resolve(__dirname, "..");
const GEOMETRY = /^@permitzip\/bim-geometry(?:\/|$)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(file);
    }
    return /\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name) ? [file] : [];
  });
}

function runtimeSpecifier(node: Node): Node | undefined {
  // Use declaration-level type imports so the module edge is erased as well as its bindings.
  if (isImportDeclaration(node) && node.importClause?.phaseModifier !== SyntaxKind.TypeKeyword) return node.moduleSpecifier;
  if (isExportDeclaration(node) && !node.isTypeOnly) return node.moduleSpecifier;
  if (isImportEqualsDeclaration(node) && !node.isTypeOnly && isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression;
  }
  if (isCallExpression(node)) {
    const callee = node.expression;
    if (callee.kind === SyntaxKind.ImportKeyword || (isIdentifier(callee) && callee.text === "require")) {
      return node.arguments[0];
    }
  }
  return undefined;
}

it("keeps non-test kernel imports of @permitzip/bim-geometry type-only", () => {
  const offenders: string[] = [];
  const api = new API();
  for (const file of sourceFiles(SRC).sort()) {
    const source = api.createSourceFile(file, readFileSync(file, "utf8")).sourceFile;
    const visit = (node: Node): void => {
      const specifier = runtimeSpecifier(node);
      if (specifier && isStringLiteralLikeNode(specifier) && GEOMETRY.test(specifier.text)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        offenders.push(`${path.relative(SRC, file)}:${line + 1} imports ${specifier.text} at runtime`);
      }
      node.forEachChild(visit);
    };
    visit(source);
  }
  api.close();
  expect(offenders).toEqual([]);
});
