import { isArrayLiteralExpression, isCallExpression, isIdentifier, isPropertyAccessExpression, isStringLiteralLikeNode, type Node } from "@typescript/native/ast";
import { API } from "@typescript/native/sync";

/** Every module each file names: imports, re-exports, import types, `import()`, `require()` and `declare module` augmentations. */
export function moduleSpecifiers(files: Iterable<{ readonly path: string; readonly text: string }>): { path: string; spec: string }[] {
  const api = new API();
  try {
    return [...files].flatMap(({ path, text }) => {
      const source = api.createSourceFile(path, text).sourceFile;
      const named: Node[] = [...source.imports, ...source.moduleAugmentations];
      // Keep the old preprocessor's CommonJS and AMD checks even in TypeScript files.
      const visit = (node: Node): void => {
        if (isCallExpression(node)) {
          const callee = isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
          const [first, second] = node.arguments;
          if (first && isIdentifier(callee)) {
            if (callee.text === "require") named.push(first);
            if (callee.text === "define") {
              // define([deps], factory) or define(name, [deps], factory).
              const deps = isStringLiteralLikeNode(first) ? second : first;
              if (deps && isArrayLiteralExpression(deps)) named.push(...deps.elements);
            }
          }
        }
        node.forEachChild(visit);
      };
      visit(source);
      return [...new Set(named.filter(isStringLiteralLikeNode).map((node) => node.text))].map((spec) => ({ path, spec }));
    });
  } finally {
    api.close();
  }
}
