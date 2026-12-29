import { defineRule } from "@oxlint/plugins";

import { keyName, unwrapExpression } from "../shared/effect-modules.ts";
import { propertyValue } from "../shared/effect-ui.ts";
import { resolveVariable } from "../shared/scope.ts";

import type { ESTree } from "@oxlint/plugins";

const definers: ReadonlySet<string> = new Set(["component", "define"]);

/** Whether an expression is `Schema.Struct({})`. */
function isEmptyStruct(expression: ESTree.Expression): boolean {
  const call = unwrapExpression(expression);
  if (call.type !== "CallExpression") {
    return false;
  }
  const callee = unwrapExpression(call.callee);
  const [fields] = call.arguments;
  return (
    callee.type === "MemberExpression" &&
    keyName(callee.property) === "Struct" &&
    fields?.type === "ObjectExpression" &&
    fields.properties.length === 0
  );
}

/** Declare the Model of an Effect UI component that keeps no state as `Schema.Null`. */
export const useNullForAModelWithoutStateRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require `Schema.Null` for the Model of an Effect UI component that keeps no state, not `Schema.Struct({})`.",
    },
    messages: {
      emptyModel:
        "`Schema.Struct({})` types this Model as `{}`, which accepts almost any value. Use `model: Schema.Null` and return `null` from `init`.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        const [options] = node.arguments;
        if (
          callee.type !== "MemberExpression" ||
          !definers.has(keyName(callee.property) ?? "") ||
          options?.type !== "ObjectExpression"
        ) {
          return;
        }
        const model = propertyValue(options, "model");
        const definition =
          model?.type === "Identifier"
            ? resolveVariable(context.sourceCode, model)?.defs[0]?.node
            : undefined;
        const schema = definition?.type === "VariableDeclarator" ? definition.init : model;
        if (model !== null && schema !== null && isEmptyStruct(schema)) {
          context.report({ node: model, messageId: "emptyModel" });
        }
      },
    };
  },
});
