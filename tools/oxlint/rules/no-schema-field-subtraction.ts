import { defineRule } from "@oxlint/plugins";

import { unwrapExpression } from "../shared/effect-modules.ts";
import { resolveVariable } from "../shared/scope.ts";

import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";

/** Calls that take a record of schema fields: `Schema.Struct`, `Model.Class`, `variants.Struct`, `X.mapFields`. */
const fieldConsumers: ReadonlySet<string> = new Set([
  "Class",
  "Struct",
  "TaggedClass",
  "TaggedError",
  "TaggedStruct",
  "fieldsAssign",
  "mapFields",
]);

const composers: ReadonlySet<string> = new Set(["flow", "pipe"]);

/** Parents that hand their child's value on unchanged, or spread into a wider record. */
const passesThrough: ReadonlySet<string> = new Set([
  "ObjectExpression",
  "ParenthesizedExpression",
  "SpreadElement",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
]);

function memberName(node: ESTree.Node): string | null {
  return node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier"
    ? node.property.name
    : null;
}

/** The called name, looking through a curried factory such as `Schema.Class<X>("X")(fields)`. */
function calledName(call: ESTree.CallExpression): string | null {
  const callee = unwrapExpression(call.callee);
  if (callee.type === "CallExpression") {
    return calledName(callee);
  }
  return callee.type === "Identifier" ? callee.name : memberName(callee);
}

/** Whether `node` is `omit` from Effect's `Struct` module. */
function isStructOmit(source: SourceCode, node: ESTree.Expression): boolean {
  const callee = unwrapExpression(node);
  const root = callee.type === "MemberExpression" ? callee.object : callee;
  if (root.type !== "Identifier") {
    return false;
  }
  const definition = resolveVariable(source, root)?.defs.find(({ type }) => type === "ImportBinding");
  const declaration = definition?.parent;
  if (definition === undefined || declaration?.type !== "ImportDeclaration") {
    return false;
  }
  const specifier = definition.node;
  const imported =
    specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier"
      ? specifier.imported.name
      : null;
  if (callee.type === "MemberExpression") {
    return (
      memberName(callee) === "omit" &&
      (declaration.source.value === "effect/Struct" ||
        (declaration.source.value === "effect" && imported === "Struct"))
    );
  }
  return declaration.source.value === "effect/Struct" && imported === "omit";
}

/** Whether any read of `variable` ends up as the fields of a schema. */
function variableFeedsSchema(
  source: SourceCode,
  variable: Variable,
  seen: ReadonlySet<Variable>,
): boolean {
  return (
    !seen.has(variable) &&
    variable.references.some(
      (reference) =>
        reference.isRead() && feedsSchema(source, reference.identifier, new Set([...seen, variable])),
    )
  );
}

/** Whether the value of `node` ends up as the fields of a schema. */
function feedsSchema(
  source: SourceCode,
  node: ESTree.Node,
  seen: ReadonlySet<Variable>,
): boolean {
  let current = node;
  while (current.parent !== null) {
    const { parent } = current;
    if (parent.type === "CallExpression") {
      const index = parent.arguments.findIndex((argument) => argument === current);
      const name = calledName(parent);
      if (index < 0 || name === null) {
        return false;
      }
      if (fieldConsumers.has(name)) {
        return true;
      }
      if (!composers.has(name)) {
        return false;
      }
      if (parent.arguments.slice(index + 1).some((step) => fieldConsumers.has(memberName(step) ?? ""))) {
        return true;
      }
    } else if (parent.type === "VariableDeclarator") {
      const { id } = parent;
      if (parent.init !== current || id.type !== "Identifier") {
        return false;
      }
      const variable = resolveVariable(source, id);
      return variable !== null && variableFeedsSchema(source, variable, seen);
    } else if (parent.type === "ReturnStatement") {
      let owner: ESTree.Node = parent;
      while (
        owner.parent !== null &&
        owner.type !== "ArrowFunctionExpression" &&
        owner.type !== "FunctionExpression" &&
        owner.type !== "FunctionDeclaration"
      ) {
        owner = owner.parent;
      }
      current = owner;
      continue;
    } else if (parent.type === "ArrowFunctionExpression" ? parent.body !== current : !passesThrough.has(parent.type)) {
      return false;
    }
    current = parent;
  }
  return false;
}

/**
 * Do not build a schema by taking fields away from a wider one. A field added to the wider schema
 * later joins the narrow one, and nothing says so.
 *
 * Reported when the result becomes the fields of a schema: `Struct.omit`, data-first, data-last, in
 * `pipe`, or in `mapFields`, and the rest element of a destructured field record.
 *
 * Not reported, on purpose: `Struct.pick`, `Struct.omit` or a rest element on a plain value, and a
 * plain field in `VariantSchema`, which joins every variant unless `FieldOnly` limits it.
 */
export const noSchemaFieldSubtractionRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow deriving a schema by removing fields from a wider one, with `Struct.omit` or a destructured rest.",
    },
    messages: {
      subtraction:
        "This schema is a wider schema minus some fields, so any field added to the wider one later joins it too, private ones included. Fix: declare the narrow schema first and spread its `fields` into the wider one, or name the fields to keep with `Struct.pick`.",
    },
  },
  create(context) {
    const source = context.sourceCode;
    return {
      CallExpression(node) {
        if (isStructOmit(source, node.callee) && feedsSchema(source, node, new Set())) {
          context.report({ node, messageId: "subtraction" });
        }
      },
      RestElement(node) {
        if (
          node.parent.type !== "ObjectPattern" ||
          node.parent.properties.length < 2 ||
          node.argument.type !== "Identifier"
        ) {
          return;
        }
        const variable = resolveVariable(source, node.argument);
        if (variable !== null && variableFeedsSchema(source, variable, new Set())) {
          context.report({ node, messageId: "subtraction" });
        }
      },
    };
  },
});
