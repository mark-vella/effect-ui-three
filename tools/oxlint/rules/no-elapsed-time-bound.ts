import { defineRule } from "@oxlint/plugins";

import { fromOxlintContext } from "../shared/effect-oxlint/RuleContext.ts";
import { isTestModule } from "../shared/effect-rules/_test-files.ts";
import {
  assertionOf,
  chainPath,
  dottedPath,
  enclosingTest,
  isGlobalName,
  moduleMember,
  resolvedValue,
} from "../shared/test-assertions.ts";

import type { Assertion } from "../shared/test-assertions.ts";
import type { ESTree, SourceCode } from "@oxlint/plugins";

const upperMatchers: ReadonlySet<string> = new Set(["toBeLessThan", "toBeLessThanOrEqual"]);
const lowerMatchers: ReadonlySet<string> = new Set(["toBeGreaterThan", "toBeGreaterThanOrEqual"]);
const upperAsserts: ReadonlySet<string> = new Set(["isBelow", "isAtMost"]);
const truthyAsserts: ReadonlySet<string> = new Set(["ok", "isOk", "isTrue"]);
const clockReads: ReadonlySet<string> = new Set([
  "Clock.currentTimeMillis",
  "Clock.currentTimeNanos",
  "currentTimeMillis",
  "currentTimeNanos",
]);

/** `performance.now()`, or `Clock.currentTimeMillis` in an `it.live` test, where it reads real time. */
function readsWallClock(source: SourceCode, node: ESTree.Node, live: boolean): boolean {
  const value = resolvedValue(source, node);
  if (value.type === "CallExpression") {
    const callee = value.callee;
    return (
      callee.type === "MemberExpression" &&
      isGlobalName(source, callee.object, "performance") &&
      dottedPath(callee)?.[1] === "now"
    );
  }
  const member = live ? moduleMember(source, value) : undefined;
  return (
    member !== undefined &&
    (member.from === "effect/Clock" || member.from === "effect") &&
    clockReads.has(member.names.join("."))
  );
}

/** Whether `node` is `later - earlier` over two wall-clock reads, or over one and a stored start. */
function isElapsed(source: SourceCode, node: ESTree.Node, live: boolean): boolean {
  const value = resolvedValue(source, node);
  return (
    value.type === "BinaryExpression" &&
    value.operator === "-" &&
    readsWallClock(source, value.left, live)
  );
}

/** Whether a comparison bounds elapsed time from above: `elapsed < 50` or `50 > elapsed`. */
function isUpperComparison(source: SourceCode, node: ESTree.Node, live: boolean): boolean {
  const value = resolvedValue(source, node);
  if (value.type !== "BinaryExpression") {
    return false;
  }
  return (
    ((value.operator === "<" || value.operator === "<=") && isElapsed(source, value.left, live)) ||
    ((value.operator === ">" || value.operator === ">=") && isElapsed(source, value.right, live))
  );
}

function boundsElapsed(source: SourceCode, assertion: Assertion, live: boolean): boolean {
  const { subject } = assertion;
  if (subject === undefined) {
    return false;
  }
  if (assertion.api === "assert") {
    return upperAsserts.has(assertion.method)
      ? isElapsed(source, subject, live)
      : truthyAsserts.has(assertion.method) && isUpperComparison(source, subject, live);
  }
  const matchers = assertion.modifiers.includes("not") ? lowerMatchers : upperMatchers;
  return matchers.has(assertion.method) && isElapsed(source, subject, live);
}

/**
 * Disallow an upper bound on elapsed real time in a test. It measures how busy the machine was.
 *
 * Reported: an `expect` or `assert` upper bound on a difference that starts from `performance.now()`,
 * or from `Clock` inside `it.live`. The `globalDate` diagnostic owns `Date.now()`.
 *
 * Not reported, on purpose: a lower bound, since a timer never fires early; `Clock` in `it.effect`,
 * where `TestClock` makes the difference exact; a `let` start or end; and a file that calls
 * `useFakeTimers`.
 */
export const noElapsedTimeBoundRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow asserting an upper bound on elapsed real time in tests; assert the order of events or use `TestClock`.",
    },
    messages: {
      elapsed:
        "This assertion puts an upper bound on elapsed real time, so it fails when the machine is busy. Fix: run the test with `it.effect` and advance `TestClock`, or assert the order of events that proves the deadline.",
    },
  },
  create(context) {
    if (!isTestModule(fromOxlintContext(context))) {
      return {};
    }
    const source = context.sourceCode;
    const found: Array<ESTree.CallExpression> = [];
    let fakesTimers = false;

    return {
      CallExpression(node) {
        fakesTimers ||= chainPath(node.callee).at(-1) === "useFakeTimers";
        const assertion = assertionOf(source, node);
        if (
          assertion !== undefined &&
          boundsElapsed(source, assertion, enclosingTest(source, node)?.live ?? false)
        ) {
          found.push(node);
        }
      },
      "Program:exit"() {
        for (const node of fakesTimers ? [] : found) {
          context.report({ node, messageId: "elapsed" });
        }
      },
    };
  },
});
