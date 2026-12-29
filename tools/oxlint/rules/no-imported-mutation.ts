import { defineRule } from "@oxlint/plugins";

import { fromOxlintContext } from "../shared/effect-oxlint/RuleContext.ts";
import { isTestModule } from "../shared/effect-rules/_test-files.ts";
import { resolveVariable } from "../shared/scope.ts";
import { dottedPath, isGlobalName, objectWriters, unwrap } from "../shared/test-assertions.ts";

import type { ESTree, SourceCode } from "@oxlint/plugins";

/** Whether `node` is an import, or a property path that starts at one, through any cast. */
function startsAtImport(source: SourceCode, node: ESTree.Node): boolean {
  let current = unwrap(node);
  while (current.type === "MemberExpression") {
    current = unwrap(current.object);
  }
  return (
    current.type === "Identifier" &&
    (resolveVariable(source, current)?.defs.some(({ type }) => type === "ImportBinding") ?? false)
  );
}

/** The object a call in `objectWriters` writes to, when `Object` and `Reflect` are the globals. */
function writtenArgument(
  source: SourceCode,
  node: ESTree.CallExpression,
): ESTree.Node | undefined {
  const callee = unwrap(node.callee);
  const [target] = node.arguments;
  if (
    callee.type !== "MemberExpression" ||
    target === undefined ||
    target.type === "SpreadElement" ||
    !objectWriters.has(dottedPath(callee)?.join(".") ?? "")
  ) {
    return undefined;
  }
  return isGlobalName(source, callee.object, "Object") ||
    isGlobalName(source, callee.object, "Reflect")
    ? target
    : undefined;
}

/**
 * Disallow writes to an imported object in test modules. Every test that imports the module reads
 * the same object, so the write leaks past the test that made it.
 *
 * Reported: assignment, update, or `delete` of a property of an import, at any depth, and a call in
 * `objectWriters` on it. A cast does not hide it.
 *
 * Not reported, on purpose: a mutating method (`imported.list.push(x)`), a write through a local
 * alias, a destructuring target, a copy, and a file that is not `*.test.*` or `*.spec.*` and is not
 * listed in `settings.effect.testFiles`.
 */
export const noImportedMutationRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow writing to a property of an imported object in tests, by assignment, `delete`, `Object.assign`, `Object.defineProperty`, or `Reflect.set`.",
    },
    messages: {
      importedWrite:
        "This test writes to an imported object. Every other test that imports it reads the change, and a failed restore leaks it. Fix: provide the value through a `Layer` or a parameter, or change a copy.",
    },
  },
  create(context) {
    if (!isTestModule(fromOxlintContext(context))) {
      return {};
    }
    const source = context.sourceCode;

    function checkMember(node: ESTree.Node, target: ESTree.Node): void {
      const written = unwrap(target);
      if (written.type === "MemberExpression" && startsAtImport(source, written)) {
        context.report({ node, messageId: "importedWrite" });
      }
    }

    return {
      AssignmentExpression(node) {
        checkMember(node, node.left);
      },
      UpdateExpression(node) {
        checkMember(node, node.argument);
      },
      UnaryExpression(node) {
        if (node.operator === "delete") {
          checkMember(node, node.argument);
        }
      },
      CallExpression(node) {
        const target = writtenArgument(source, node);
        if (target !== undefined && startsAtImport(source, target)) {
          context.report({ node, messageId: "importedWrite" });
        }
      },
    };
  },
});
