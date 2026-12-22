/**
 * MutinyBIM: a model check that crashes says so (#1915).
 *
 * A lint rule that catches an error and carries on finds nothing, and finding
 * nothing reads as "nothing wrong here". So a `catch` in the code that checks
 * models ends, on every path, in `emitNotChecked(...)` or a `throw`. When it
 * is right to carry on, a comment in the `catch` says why:
 *
 *   } catch {
 *     // not skipped: the pair is kept and reported as unverified
 *   }
 *
 * It reads all of bim-lint, and an add-on's files that use bim-lint. It can't
 * see a crash swallowed by a helper elsewhere, or by a promise's `.catch()`.
 */

const REASON = /\bnot skipped:\s*\S/i;
const RULE_BINDINGS = new Set(["RuleContext", "RuleDef", "LINT_RULE_POINT", "emitNotChecked"]);
const LINT = "@permitzip/bim-lint";
const RUNTIME = "@permitzip/bim-pack/runtime";

function usesLint(node, sourceCode) {
  if (node.source.value === LINT) return true;
  if (node.source.value !== RUNTIME) return false;
  return node.specifiers.some((s) => {
    if (s.type === "ImportSpecifier") return RULE_BINDINGS.has(s.imported.name);
    if (s.type !== "ImportNamespaceSpecifier") return false;
    return sourceCode.getDeclaredVariables(s).some((variable) =>
      variable.references.some(({ identifier }) => RULE_BINDINGS.has(identifier.parent.property?.name ?? identifier.parent.right?.name)),
    );
  });
}

/** Follow aliases through imports. A local function with the same name does not count. */
function isReport(node, sourceCode) {
  if (node?.type !== "CallExpression") return false;
  const { callee } = node;
  const member = callee.type === "MemberExpression" && !callee.computed && callee.property.name === "emitNotChecked";
  const id = member ? callee.object : callee;
  if (id.type !== "Identifier") return false;
  for (let scope = sourceCode.getScope(id); scope; scope = scope.upper) {
    const binding = scope.set.get(id.name);
    if (!binding) continue;
    const def = binding.defs[0];
    if (def?.type !== "ImportBinding") return false;
    const path = def.parent.source.value;
    if (path !== LINT && path !== RUNTIME && !path.endsWith("/not-checked")) return false;
    return member ? def.node.type === "ImportNamespaceSpecifier" : def.node.imported?.name === "emitNotChecked";
  }
  return !member && id.name === "emitNotChecked";
}

/** A report survives a return in finally. A throw can be silenced by it. */
function endings(node, sourceCode) {
  switch (node.type) {
    case "ThrowStatement":
      return ["throw"];
    case "ExpressionStatement":
      return [isReport(node.expression, sourceCode) ? "report" : "open"];
    case "ReturnStatement":
      return [isReport(node.argument, sourceCode) ? "report" : "silent"];
    case "BreakStatement":
      return [node.label ? "silent" : "break"];
    case "ContinueStatement":
      return [node.label ? "silent" : "continue"];
    case "BlockStatement":
      return inOrder(node.body, sourceCode);
    case "LabeledStatement":
      return endings(node.body, sourceCode);
    case "IfStatement":
      return [...endings(node.consequent, sourceCode), ...(node.alternate ? endings(node.alternate, sourceCode) : ["open"])];
    case "SwitchStatement": {
      // Walk backwards so falling through a case reuses the next case's endings.
      const ends = new Set();
      let next = ["open"];
      for (let i = node.cases.length - 1; i >= 0; --i) {
        next = inOrder(node.cases[i].consequent, sourceCode, next);
        for (const end of next) ends.add(end === "break" ? "open" : end);
      }
      if (!node.cases.some((c) => c.test === null)) ends.add("open");
      return [...ends];
    }
    case "TryStatement": {
      let prior = endings(node.block, sourceCode);
      if (node.handler) prior = [...prior.filter((end) => end !== "throw"), ...endings(node.handler.body, sourceCode)];
      if (!node.finalizer) return prior;
      const after = endings(node.finalizer, sourceCode);
      return [...new Set(prior.flatMap((end) => end === "report" ? [end] : after.map((last) => last === "open" ? end : last)))];
    }
    case "DoWhileStatement":
      return endings(node.body, sourceCode).map((end) => end === "break" || end === "continue" ? "open" : end);
    case "ForStatement":
    case "ForInStatement":
    case "ForOfStatement":
    case "WhileStatement":
      return ["open", ...endings(node.body, sourceCode).filter((end) => end !== "break" && end !== "continue")];
    default:
      return ["open"];
  }
}

function inOrder(statements, sourceCode, fallthrough = ["open"]) {
  const ends = new Set();
  for (const statement of statements) {
    const next = endings(statement, sourceCode);
    for (const end of next) if (end !== "open") ends.add(end);
    if (!next.includes("open")) return [...ends];
  }
  return [...new Set([...ends, ...fallthrough])];
}

/** The innermost `catch` a comment is written in. */
function catchAround(sourceCode, comment) {
  let node = sourceCode.getNodeByRangeIndex(comment.range[0]);
  while (node && node.type !== "CatchClause") {
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") return null;
    node = node.parent;
  }
  return node;
}

const noSilentCatch = {
  meta: {
    type: "problem",
    docs: { description: "A lint rule that catches an error reports that it couldn't check." },
    schema: [],
    messages: {
      silent:
        "This catches an error and carries on, so a check that crashed looks like one that found nothing. Report it with `emitNotChecked(ctx, rule, elementId, what, err)`, or throw. If nothing goes unchecked, say why in the catch: `// not skipped: <reason>`.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    const inLint = context.filename.replaceAll("\\", "/").includes("packages/bim-lint/src/");
    if (!inLint && !sourceCode.ast.body.some((node) => node.type === "ImportDeclaration" && usesLint(node, sourceCode))) return {};
    return {
      CatchClause(node) {
        if (endings(node.body, sourceCode).every((end) => end === "report" || end === "throw")) return;
        if (sourceCode.getCommentsInside(node.body).some((comment) => REASON.test(comment.value) && catchAround(sourceCode, comment) === node)) return;
        context.report({ node, messageId: "silent" });
      },
    };
  },
};

export default { rules: { "no-silent-catch": noSilentCatch } };
