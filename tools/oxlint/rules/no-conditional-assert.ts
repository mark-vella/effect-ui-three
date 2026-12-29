import { defineRule } from "@oxlint/plugins";

import { isCallback, memberName } from "../shared/landmines-syntax.ts";
import { assertionOf, chainPath, settled, testRunner } from "../shared/test-assertions.ts";

import type { ESTree, SourceCode } from "@oxlint/plugins";

/** Whether a branch cannot pass quietly: it throws, or calls `assert.fail` or `expect.fail`. */
function alwaysFails(node: ESTree.Node | null): boolean {
  if (node === null) {
    return false;
  }
  if (node.type === "BlockStatement") {
    return node.body.some((statement) => alwaysFails(statement));
  }
  if (node.type === "ThrowStatement") {
    return true;
  }
  const value = node.type === "ReturnStatement" ? node.argument : node;
  if (value === null) {
    return false;
  }
  const call = settled(value.type === "ExpressionStatement" ? value.expression : value);
  if (call.type !== "CallExpression") {
    return false;
  }
  const [root, method] = chainPath(call.callee);
  return (root === "assert" || root === "expect") && method === "fail";
}

/** Whether `child` is a rejection handler: `.catch(child)` or `.then(_, child)`. */
function isRejectionHandler(call: ESTree.CallExpression, child: ESTree.Node): boolean {
  if (!isCallback(child) || call.callee.type !== "MemberExpression") {
    return false;
  }
  const method = memberName(call.callee);
  return (
    (method === "catch" && call.arguments[0] === child) ||
    (method === "then" && call.arguments[1] === child)
  );
}

/** Whether `child` runs only on some paths through `parent`, and the other paths pass quietly. */
function isSkippable(parent: ESTree.Node, child: ESTree.Node): boolean {
  switch (parent.type) {
    case "IfStatement":
      return (
        (parent.consequent === child && !alwaysFails(parent.alternate)) ||
        (parent.alternate === child && !alwaysFails(parent.consequent))
      );
    case "ConditionalExpression":
      return (
        (parent.consequent === child && !alwaysFails(parent.alternate)) ||
        (parent.alternate === child && !alwaysFails(parent.consequent))
      );
    case "SwitchCase":
      return parent.test !== child;
    case "LogicalExpression":
      return parent.right === child;
    case "CatchClause":
      return true;
    case "CallExpression":
      return isRejectionHandler(parent, child);
    default:
      return false;
  }
}

/** Whether an assertion inside a test may never run. */
function isConditionalInTest(source: SourceCode, node: ESTree.Node): boolean {
  let conditional = false;
  let child = node;
  for (let { parent } = node; parent !== null; parent = parent.parent) {
    if (parent.type === "CallExpression" && testRunner(source, parent) !== undefined) {
      return conditional;
    }
    conditional ||= isSkippable(parent, child);
    child = parent;
  }
  return false;
}

/**
 * Disallow an `assert` that a branch can skip. The test passes when the branch never runs.
 * `vitest/no-conditional-expect` owns the same check for `expect`.
 *
 * Reported in a test from Vitest or `@effect/vitest`: a member of `assert`, or a helper from
 * `@effect/vitest/utils` or `node:assert`, in an `if`, a ternary, a `switch` case, the right side of
 * `&&`, `||`, or `??`, a `catch` block, or a rejection handler.
 *
 * Not reported, on purpose: `assert.fail`; a branch whose other side throws or calls `assert.fail`;
 * an assertion after a guarded `return`; and a helper declared outside the test.
 */
export const noConditionalAssertRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow `assert` calls inside a branch of a test, where the test passes when the branch never runs.",
    },
    messages: {
      conditional:
        "This assertion is inside a branch, so the test passes when the branch never runs. Fix: assert the condition first, compare the whole value, or make the other branch call `assert.fail`. For an expected failure, assert on `Effect.flip` or `Effect.exit`.",
    },
  },
  create(context) {
    const source = context.sourceCode;
    return {
      CallExpression(node) {
        const assertion = assertionOf(source, node);
        if (
          assertion?.api === "assert" &&
          assertion.method !== "fail" &&
          isConditionalInTest(source, node)
        ) {
          context.report({ node, messageId: "conditional" });
        }
      },
    };
  },
});
