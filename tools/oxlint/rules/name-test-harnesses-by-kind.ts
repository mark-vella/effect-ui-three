import { defineRule } from "@oxlint/plugins";

import { unwrapExpression } from "../shared/effect-modules.ts";
import { resolveVariable } from "../shared/scope.ts";

import type { ESTree, SourceCode } from "@oxlint/plugins";

const TESTING_MODULE = /^@?effect\/.*\btesting\b/u;
const HARNESS = /(?:Play|Scene|Story)$/u;

interface Harness {
  readonly kind: string;
  /** `make` gives an Effect of the harness, `start` the harness itself. */
  readonly effectful: boolean;
}

/** The harness a call creates, directly or through the steps chained on `start`. */
function createdHarness(source: SourceCode, expression: ESTree.Expression): Harness | null {
  const call = unwrapExpression(expression);
  if (call.type !== "CallExpression") {
    return null;
  }
  const callee = unwrapExpression(call.callee);
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") {
    return null;
  }
  const step = callee.property.name;
  const owner = unwrapExpression(callee.object);
  if (owner.type !== "Identifier") {
    const started = step === "pipe" ? null : createdHarness(source, owner);
    return started?.effectful === false ? started : null;
  }
  const kind = HARNESS.exec(owner.name)?.[0];
  const imported = resolveVariable(source, owner)?.defs.some(
    ({ parent, type }) =>
      type === "ImportBinding" &&
      parent?.type === "ImportDeclaration" &&
      TESTING_MODULE.test(parent.source.value),
  );
  return kind !== undefined && imported === true && (step === "make" || step === "start")
    ? { kind, effectful: step === "make" }
    : null;
}

/** The kind of harness a declaration's initializer holds, following one `const make = Story.make(...)`. */
function heldKind(source: SourceCode, init: ESTree.Expression): string | null {
  const value = unwrapExpression(init);
  if (value.type !== "YieldExpression") {
    const harness = createdHarness(source, value);
    return harness?.effectful === false ? harness.kind : null;
  }
  if (value.argument === null) {
    return null;
  }
  const argument = unwrapExpression(value.argument);
  const definition =
    argument.type === "Identifier" ? resolveVariable(source, argument)?.defs[0]?.node : undefined;
  const created = definition?.type === "VariableDeclarator" ? definition.init : argument;
  const harness = created === null ? null : createdHarness(source, created);
  return harness?.effectful === true ? harness.kind : null;
}

/**
 * Name an Effect UI test harness for its kind: `story`, `scene`, or `play`, or with the kind as a
 * suffix, such as `hostStory`.
 *
 * Not reported, on purpose: a harness from a helper call or through `.pipe(...)`, whose result the
 * syntax does not show.
 */
export const nameTestHarnessesByKindRule = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Require a binding that holds an Effect UI `Story`, `Scene`, or `Play` to be named for it, such as `story` or `hostStory`.",
    },
    messages: {
      harness:
        "`{{name}}` holds a {{kind}}. Name it `{{expected}}`, or end its name in `{{kind}}` when a test needs two.",
    },
  },
  create(context) {
    return {
      VariableDeclarator(node) {
        if (node.id.type !== "Identifier" || node.init === null) {
          return;
        }
        const { name } = node.id;
        const kind = heldKind(context.sourceCode, node.init);
        if (kind === null || name === kind.toLowerCase() || name.endsWith(kind)) {
          return;
        }
        context.report({
          node: node.id,
          messageId: "harness",
          data: { name, kind, expected: kind.toLowerCase() },
        });
      },
    };
  },
});
