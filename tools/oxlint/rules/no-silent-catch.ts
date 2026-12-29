import { defineRule } from "@oxlint/plugins";

import { fromOxlintContext } from "../shared/effect-oxlint/RuleContext.ts";
import { isTestModule } from "../shared/effect-rules/_test-files.ts";
import { isCallback, memberName } from "../shared/landmines-syntax.ts";
import { unwrap } from "../shared/test-assertions.ts";

import type { ESTree } from "@oxlint/plugins";

const chainMethods: ReadonlySet<string> = new Set(["catch", "finally", "then"]);

/** `undefined`, `null`, or `void 0`. */
function isEmptyValue(node: ESTree.Node): boolean {
  const value = unwrap(node);
  return (
    (value.type === "Identifier" && value.name === "undefined") ||
    (value.type === "Literal" && value.value === null && !("regex" in value)) ||
    (value.type === "UnaryExpression" &&
      value.operator === "void" &&
      value.argument.type === "Literal")
  );
}

/** A handler that does nothing with the rejection: `() => {}`, `() => undefined`, or `() => { return }`. */
function isSilentHandler(node: ESTree.Node | undefined): boolean {
  if (!isCallback(node) || node.body === null) {
    return false;
  }
  if (node.body.type !== "BlockStatement") {
    return isEmptyValue(node.body);
  }
  const [statement, ...rest] = node.body.body;
  if (statement === undefined) {
    return true;
  }
  return (
    rest.length === 0 &&
    statement.type === "ReturnStatement" &&
    (statement.argument === null || isEmptyValue(statement.argument))
  );
}

function methodName(node: ESTree.CallExpression): string | undefined {
  const callee = unwrap(node.callee);
  return callee.type === "MemberExpression" ? memberName(callee) : undefined;
}

function silencesRejection(node: ESTree.CallExpression): boolean {
  const method = methodName(node);
  return (
    (method === "catch" && isSilentHandler(node.arguments[0])) ||
    (method === "then" && isSilentHandler(node.arguments[1]))
  );
}

/** The next `.then`, `.catch`, or `.finally` call on `node`, or the optional chain around it. */
function chainedOn(node: ESTree.Node): ESTree.Node | undefined {
  const { parent } = node;
  if (parent?.type === "ChainExpression" || parent?.type === "ParenthesizedExpression") {
    return parent;
  }
  if (parent?.type !== "MemberExpression" || parent.object !== node) {
    return undefined;
  }
  const call = parent.parent;
  return call.type === "CallExpression" &&
    call.callee === parent &&
    chainMethods.has(memberName(parent) ?? "")
    ? call
    : undefined;
}

/** Whether nothing reads the promise: a bare statement, or `void promise`. */
function isDiscarded(node: ESTree.Node): boolean {
  let current = node;
  for (let next = chainedOn(current); next !== undefined; next = chainedOn(current)) {
    current = next;
  }
  const { parent } = current;
  return (
    parent?.type === "ExpressionStatement" ||
    (parent?.type === "UnaryExpression" && parent.operator === "void")
  );
}

/**
 * Disallow an empty rejection handler on a promise nothing awaits. The handler satisfies
 * `typescript/no-floating-promises`, and the failure disappears.
 *
 * Not reported, on purpose: an awaited, returned, assigned, or passed promise, since its caller sees
 * the fallback value; a handler this file does not show inline (`.catch(noop)`); and test modules.
 */
export const noSilentCatchRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow an empty rejection handler on a discarded promise; handle or record the rejection.",
    },
    messages: {
      silentCatch:
        "This promise is discarded and its rejection handler is empty, so the failure disappears. Fix: wrap the call in `Effect.tryPromise` and log the cause before ignoring it, or record the error in the handler.",
    },
  },
  create(context) {
    if (isTestModule(fromOxlintContext(context))) {
      return {};
    }
    return {
      CallExpression(node) {
        if (silencesRejection(node) && isDiscarded(node)) {
          context.report({ node, messageId: "silentCatch" });
        }
      },
    };
  },
});
