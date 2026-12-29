import { defineRule } from "@oxlint/plugins";

import { fromOxlintContext } from "../shared/effect-oxlint/RuleContext.ts";
import { isTestModule } from "../shared/effect-rules/_test-files.ts";
import { isCallback } from "../shared/landmines-syntax.ts";
import { chainPath, dottedPath, isGlobalName } from "../shared/test-assertions.ts";

import type { ESTree, SourceCode } from "@oxlint/plugins";

/** Calls whose callback runs once to collect tests, not once per test. */
const collectors: ReadonlySet<string> = new Set(["describe", "describeWrapped", "layer", "suite"]);
const testNames: ReadonlySet<string> = new Set(["it", "test"]);

function isCollectorCallback(node: ESTree.Node): boolean {
  const call = node.parent;
  return (
    isCallback(node) &&
    call?.type === "CallExpression" &&
    call.arguments.some((argument) => argument === node) &&
    chainPath(call.callee).some((name) => collectors.has(name))
  );
}

/** Whether `node` is stored where every test in the file reads it: module scope or a suite callback. */
function isSharedAcrossTests(node: ESTree.Node): boolean {
  let stored = false;
  for (let current = node.parent; current !== null; current = current.parent) {
    if (
      current.type === "VariableDeclarator" ||
      current.type === "AssignmentExpression" ||
      current.type === "PropertyDefinition"
    ) {
      stored = true;
    }
    // `const ready = await fetch(url, { signal })` stores the response, not the signal.
    if (current.type === "AwaitExpression" && !stored) {
      return false;
    }
    if (
      (isCallback(current) || current.type === "FunctionDeclaration") &&
      !isCollectorCallback(current)
    ) {
      return false;
    }
  }
  return stored;
}

function isTimeoutSignal(source: SourceCode, node: ESTree.CallExpression): boolean {
  return (
    node.callee.type === "MemberExpression" &&
    isGlobalName(source, node.callee.object, "AbortSignal") &&
    dottedPath(node.callee)?.[1] === "timeout"
  );
}

/** `const controller = new AbortController()`. A `let` may be replaced in `beforeEach`. */
function isConstController(source: SourceCode, node: ESTree.NewExpression): boolean {
  return (
    isGlobalName(source, node.callee, "AbortController") &&
    node.parent.type === "VariableDeclarator" &&
    node.parent.parent.type === "VariableDeclaration" &&
    node.parent.parent.kind === "const"
  );
}

/**
 * Disallow an abort signal that several tests share: an `AbortSignal.timeout` stored at module or
 * suite scope, or one `const` `AbortController` there.
 *
 * Not reported, on purpose: a signal made inside a test, a hook, or a function that returns a fresh
 * one; a signal a top-level `await` uses at once; and a file that is not `*.test.*` or `*.spec.*` and
 * is not listed in `settings.effect.testFiles`.
 */
export const noSharedSignalRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow storing an `AbortSignal.timeout` at module or suite scope of a test file, and sharing one `AbortController` across its tests.",
    },
    messages: {
      timeout:
        "This `AbortSignal.timeout` starts counting when the module loads, so setup and earlier tests spend its budget and a later request aborts. Fix: create the signal where the request is made, or use `Effect.timeout` in Effect code.",
      controller:
        "Every test in this file shares this `AbortController`. Once one test aborts it, each later test sees an aborted signal. Fix: create the controller inside the test, or use `Effect.abortSignal` in Effect code.",
    },
  },
  create(context) {
    if (!isTestModule(fromOxlintContext(context))) {
      return {};
    }
    const source = context.sourceCode;
    const controllers: Array<ESTree.NewExpression> = [];
    let hasTests = false;

    return {
      CallExpression(node) {
        hasTests ||= testNames.has(chainPath(node.callee)[0] ?? "");
        if (isTimeoutSignal(source, node) && isSharedAcrossTests(node)) {
          context.report({ node, messageId: "timeout" });
        }
      },
      NewExpression(node) {
        if (isConstController(source, node) && isSharedAcrossTests(node)) {
          controllers.push(node);
        }
      },
      "Program:exit"() {
        for (const node of hasTests ? controllers : []) {
          context.report({ node, messageId: "controller" });
        }
      },
    };
  },
});
