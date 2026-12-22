/**
 * MutinyBIM: data from outside (a reply, a file, stored JSON) is checked
 * before it gets a type.
 *
 * `no-restricted-syntax` refuses `JSON.parse(text) as Thing`. This rule
 * catches the forms it and TypeScript's own checks let through:
 *
 *   (await res.json()) as Thing
 *   const body: unknown = await res.json(); … return body as Thing
 *   res.json().then((body) => use(body as Thing))
 *
 * Casts that claim nothing about the fields are fine: `unknown`,
 * `Record<string, unknown>` and `{ error?: unknown }`, with or without null.
 */

const PASS_THROUGH = new Set(["TSNonNullExpression", "ChainExpression", "TSSatisfiesExpression"]);
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression"]);

const methodOf = (call) => (call.callee.type === "MemberExpression" && !call.callee.computed ? call.callee.property.name : null);

/** The expressions a value can come from, seen through await, `.catch()`, `??` and casts. */
function origins(node) {
  if (!node) return [];
  if (node.type === "AwaitExpression") return origins(node.argument);
  if (PASS_THROUGH.has(node.type)) return origins(node.expression);
  if (node.type === "TSAsExpression") return origins(node.expression);
  if (node.type === "LogicalExpression") return [...origins(node.left), ...origins(node.right)];
  if (node.type === "ConditionalExpression") return [...origins(node.consequent), ...origins(node.alternate)];
  if (node.type === "CallExpression" && methodOf(node) === "catch") return origins(node.callee.object);
  return [node];
}

const isJsonParse = (node) =>
  node.type === "CallExpression" && methodOf(node) === "parse" && node.callee.object.type === "Identifier" && node.callee.object.name === "JSON";
const isReply = (node) => node.type === "CallExpression" && methodOf(node) === "json" && node.arguments.length === 0;

/** `res.json()`, or a promise whose last `.then` returns one. */
function yieldsReply(node) {
  return origins(node).some((from) => {
    if (isReply(from)) return true;
    if (from.type !== "CallExpression" || methodOf(from) !== "then") return false;
    const next = from.arguments[0];
    return Boolean(next && FUNCTIONS.has(next.type) && next.body.type !== "BlockStatement" && yieldsReply(next.body));
  });
}

const isOutside = (node) => origins(node).some((from) => isJsonParse(from) || isReply(from));

function claimsNothing(type) {
  switch (type.type) {
    case "TSUnknownKeyword":
    case "TSNullKeyword":
    case "TSUndefinedKeyword":
      return true;
    case "TSUnionType":
      return type.types.every(claimsNothing);
    case "TSTypeLiteral":
      return type.members.every((m) => m.type === "TSPropertySignature" && m.typeAnnotation?.typeAnnotation.type === "TSUnknownKeyword");
    case "TSTypeReference": {
      const args = (type.typeArguments ?? type.typeParameters)?.params ?? [];
      return type.typeName.name === "Record" && args.length === 2 && claimsNothing(args[1]);
    }
    default:
      return false;
  }
}

function variableNamed(scope, name) {
  for (let s = scope; s; s = s.upper) {
    const found = s.set.get(name);
    if (found) return found;
  }
  return null;
}

/** Whether a variable was given outside data: when declared, later, or as a `.then` callback's value. */
function holdsOutside(variable) {
  if (variable.references.some((ref) => ref.writeExpr && ref.identifier.parent.type !== "Property" && isOutside(ref.writeExpr))) return true;
  return variable.defs.some((def) => {
    if (def.type !== "Parameter" || def.node.params[0] !== def.name) return false;
    const call = def.node.parent;
    return call.type === "CallExpression" && call.arguments[0] === def.node && methodOf(call) === "then" && yieldsReply(call.callee.object);
  });
}

const noUncheckedJson = {
  meta: {
    type: "problem",
    docs: { description: "Data from a reply, a file or stored JSON is checked with a schema before it gets a type." },
    schema: [],
    messages: {
      unchecked:
        "This gives outside data a type without checking it. Read it with a Zod schema: `readAnswer(res, schema, what)` for a reply in the editor, `schema.safeParse(value)` elsewhere. See “Data from outside” in AGENTS.md.",
    },
  },
  create(context) {
    function check(node) {
      if (claimsNothing(node.typeAnnotation)) return;
      const { expression } = node;
      // `no-restricted-syntax` already reports this one.
      if (isJsonParse(expression)) return;
      const outside = origins(expression).some((from) => {
        if (from.type !== "Identifier") return isJsonParse(from) || isReply(from);
        const variable = variableNamed(context.sourceCode.getScope(node), from.name);
        return variable !== null && holdsOutside(variable);
      });
      if (outside) context.report({ node, messageId: "unchecked" });
    }
    return { TSAsExpression: check, TSTypeAssertion: check };
  },
};

export default { rules: { "no-unchecked-json": noUncheckedJson } };
