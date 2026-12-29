import { defineRule } from "@oxlint/plugins";

import { isCallback, runner } from "../shared/landmines-syntax.ts";
import { assertionOf, enclosingTest } from "../shared/test-assertions.ts";

import type { Definition, ESTree, Scope, SourceCode } from "@oxlint/plugins";

type Branch = ESTree.ConditionalExpression | ESTree.IfStatement | ESTree.SwitchStatement;

/** `assert` methods whose second argument is a message, not an expected value. */
const messageOnly = /^(?:ok|notOk|fail)$|^is(?!Above|AtLeast|AtMost|Below)/u;

function contains(outer: ESTree.Node, inner: ESTree.Node): boolean {
  return inner.range[0] >= outer.range[0] && inner.range[1] <= outer.range[1];
}

/** Whether `node` sits in the expected value of an assertion, not in what the assertion checks. */
function isInExpectedValue(source: SourceCode, node: ESTree.Node): boolean {
  for (let current = node.parent; current !== null; current = current.parent) {
    if (current.type !== "CallExpression") {
      continue;
    }
    const assertion = assertionOf(source, current);
    if (assertion === undefined) {
      continue;
    }
    const expected =
      assertion.api === "expect"
        ? assertion.expected
        : assertion.expected.slice(0, messageOnly.test(assertion.method) ? 0 : 1);
    return expected.some((value) => contains(value, node));
  }
  return false;
}

/** Whether a definition is the case of an `each` or `for` table. `for` passes the test context second. */
function isCaseParameter(source: SourceCode, { type, name, node }: Definition): boolean {
  if (type !== "Parameter" || !isCallback(node) || node.parent?.type !== "CallExpression") {
    return false;
  }
  const members = runner(source, node.parent)?.members ?? [];
  if (members.includes("each")) {
    return true;
  }
  const [row] = node.params;
  return members.includes("for") && row !== undefined && contains(row, name);
}

function readsCaseParameter(source: SourceCode, condition: ESTree.Node): boolean {
  for (let scope: Scope | null = source.getScope(condition); scope !== null; scope = scope.upper) {
    const reads = scope.variables.some(
      (variable) =>
        variable.defs.some((definition) => isCaseParameter(source, definition)) &&
        variable.references.some(
          (reference) => reference.isRead() && contains(condition, reference.identifier),
        ),
    );
    if (reads) {
      return true;
    }
  }
  return false;
}

/**
 * Keep the expected value of each case in its table. A branch on the case parameter inside an
 * expected value hides which cases expect what.
 *
 * Reported: a ternary, `if`, or `switch` on an `each` or `for` parameter, inside the argument of an
 * `expect` matcher or the expected value of an `assert` method.
 *
 * Not reported, on purpose: a branch in the value under test, in setup, or in an assertion message;
 * a value chosen into a `const` first; and the test context that `for` passes second.
 */
export const noParameterBranchRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep the expected value of a parameterised test in the case table, not in a branch on the case parameter.",
    },
    messages: {
      branch:
        "This expected value branches on the case parameter, so the table does not show what each case expects. Fix: add an expected column to the table, or split the test.",
    },
  },
  create(context) {
    const source = context.sourceCode;

    function check(node: Branch): void {
      const condition = node.type === "SwitchStatement" ? node.discriminant : node.test;
      if (
        isInExpectedValue(source, node) &&
        enclosingTest(source, node) !== undefined &&
        readsCaseParameter(source, condition)
      ) {
        context.report({ node, messageId: "branch" });
      }
    }

    return {
      ConditionalExpression: check,
      IfStatement: check,
      SwitchStatement: check,
    };
  },
});
