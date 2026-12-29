import { defineRule } from "@oxlint/plugins";

import { unwrapExpression, unwrapNode } from "../shared/effect-modules.ts";

import type { ESTree } from "@oxlint/plugins";

/** Members of the view helper `h` whose arguments are not children. */
const nonElementHelpers: ReadonlySet<string> = new Set(["el", "id", "isRunning", "lazy"]);

/** Whether an expression renders nothing: `null`, `undefined`, or `false`. */
function isHole(expression: ESTree.Expression): boolean {
  const value = unwrapExpression(expression);
  return (
    (value.type === "Literal" && (value.raw === "null" || value.value === false)) ||
    (value.type === "Identifier" && value.name === "undefined")
  );
}

/** Whether a call takes children: `x.children(...)` or `h.<tag>(...)`. */
function takesChildren(call: ESTree.CallExpression): boolean {
  const callee = unwrapExpression(call.callee);
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") {
    return false;
  }
  const owner = unwrapExpression(callee.object);
  return (
    callee.property.name === "children" ||
    (owner.type === "Identifier" && owner.name === "h" && !nonElementHelpers.has(callee.property.name))
  );
}

/** Whether an expression is markup built from `h`, such as `h.p("Saved")` or `h.el("p").children("Saved")`. */
function isMarkup(expression: ESTree.Expression): boolean {
  let current = unwrapExpression(expression);
  while (current.type === "CallExpression") {
    const callee = unwrapExpression(current.callee);
    if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") {
      return false;
    }
    const owner = unwrapExpression(callee.object);
    if (owner.type === "Identifier" && owner.name === "h") {
      return callee.property.name === "el" || !nonElementHelpers.has(callee.property.name);
    }
    current = owner;
  }
  return false;
}

/** Whether a node is a child of an element, directly or in an array of children. */
function isChild(node: ESTree.Node): boolean {
  let current = node;
  while (current.parent !== null) {
    const { parent } = current;
    if (parent.type === "CallExpression") {
      return parent.arguments.some((argument) => argument === current) && takesChildren(parent);
    }
    if (parent.type !== "ArrayExpression" && unwrapNode(parent) === parent) {
      return false;
    }
    current = parent;
  }
  return false;
}

/**
 * Render an optional child with `condition && child`, not with a ternary whose other branch is empty.
 *
 * Reported: a ternary with one `null`, `undefined`, or `false` branch, when it is a child of an
 * element or its other branch is markup built from `h`.
 *
 * Not reported, on purpose: an attribute value, a ternary with markup in both branches, and a child
 * built by a helper and returned from a function.
 */
export const renderOptionalChildrenWithAndRule = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Require `condition && child` for an optional child in an Effect UI view, not a ternary with an empty branch.",
    },
    messages: {
      emptyBranch:
        "This ternary renders nothing in one branch. Write `condition && child`, or `!condition && child` when the first branch is the empty one. Test an `Option` with `Option.isSome` first.",
    },
  },
  create(context) {
    return {
      ConditionalExpression(node) {
        if (isHole(node.consequent) === isHole(node.alternate)) {
          return;
        }
        const rendered = isHole(node.consequent) ? node.alternate : node.consequent;
        if (isMarkup(rendered) || isChild(node)) {
          context.report({ node, messageId: "emptyBranch" });
        }
      },
    };
  },
});
