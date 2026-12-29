import { defineRule } from "@oxlint/plugins";

import { keyName, unwrapExpression, walk } from "../shared/effect-modules.ts";
import { boundNames, isHandlerRecord, updateFunctions } from "../shared/effect-ui.ts";

import type { ESTree } from "@oxlint/plugins";

/** The identifier a property path starts at, such as `message` in `message.body.kind`. */
function pathRoot(expression: ESTree.Node | undefined): string | null {
  let current = expression;
  while (current?.type === "MemberExpression") {
    current = current.object;
  }
  return current?.type === "Identifier" ? current.name : null;
}

/** The case records of every `X.match(message, { ... })` in a handler, where `message` is its payload. */
function messageMatches(update: ESTree.Node): readonly ESTree.ObjectExpression[] {
  const records: ESTree.ObjectExpression[] = [];
  for (const handler of updateFunctions(update)) {
    const payload = new Set(boundNames(handler.params[1]));
    walk(handler, (node) => {
      if (node.type === "CallExpression") {
        const callee = unwrapExpression(node.callee);
        const [subject, cases] = node.arguments;
        if (
          callee.type === "MemberExpression" &&
          keyName(callee.property) === "match" &&
          payload.has(pathRoot(subject) ?? "") &&
          isHandlerRecord(cases)
        ) {
          records.push(cases);
        }
      }
      return true;
    });
  }
  return records;
}

/**
 * Put a blank line between the handlers of an Effect UI component's `update`, and between the cases
 * of a `match` on a message inside one.
 *
 * Checked: `update: { ... }`, `Definition.update({ ... })`, and `update` as one function that
 * matches its message. An object counts only when every key is a PascalCase tag and one value is a
 * function, so `table.update({ where, data })` does not.
 */
export const separateUpdateHandlersRule = defineRule({
  meta: {
    type: "layout",
    fixable: "whitespace",
    docs: {
      description:
        "Require a blank line between the handlers of an Effect UI `update`, and between the cases of a `match` on a message inside one.",
    },
    messages: {
      separate: "Put a blank line between update handlers.",
    },
  },
  create(context) {
    const source = context.sourceCode;

    function checkRecord(record: ESTree.ObjectExpression): void {
      for (const [index, property] of record.properties.entries()) {
        const previous = record.properties[index - 1];
        const comma = previous === undefined ? null : source.getTokenAfter(previous);
        if (comma === null) {
          continue;
        }
        const between = source.text.slice(comma.range[1], property.range[0]);
        if (!/\n[^\S\n]*\r?\n/u.test(between)) {
          context.report({
            node: property,
            messageId: "separate",
            fix: (fixer) => {
              const lineEnd = between.indexOf("\n");
              const at = lineEnd < 0 ? property.range[0] : comma.range[1] + lineEnd;
              return fixer.insertTextBeforeRange([at, at], lineEnd < 0 ? "\n\n" : "\n");
            },
          });
        }
      }
    }

    function checkUpdate(update: ESTree.Node): void {
      if (isHandlerRecord(update)) {
        checkRecord(update);
      }
      for (const record of messageMatches(update)) {
        checkRecord(record);
      }
    }

    return {
      Property(node) {
        if (node.parent.type === "ObjectExpression" && !node.computed && keyName(node.key) === "update") {
          checkUpdate(node.value);
        }
      },
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        const [update] = node.arguments;
        if (
          update !== undefined &&
          callee.type === "MemberExpression" &&
          keyName(callee.property) === "update"
        ) {
          checkUpdate(update);
        }
      },
    };
  },
});
