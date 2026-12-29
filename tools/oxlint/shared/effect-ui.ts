import { isFunction, keyName, unwrapExpression } from "./effect-modules.ts";

import type { FunctionNode } from "./effect-modules.ts";
import type { ESTree } from "@oxlint/plugins";

const PASCAL_CASE = /^[A-Z]/u;

/** The value of the property called `name` in an object literal, or null. */
export function propertyValue(object: ESTree.ObjectExpression, name: string): ESTree.Expression | null {
  for (const property of object.properties) {
    if (property.type === "Property" && !property.computed && keyName(property.key) === name) {
      return unwrapExpression(property.value);
    }
  }
  return null;
}

/** Whether every key is a PascalCase tag, so the object maps messages or variants to handlers. */
export function isHandlerRecord(node: ESTree.Node | null | undefined): node is ESTree.ObjectExpression {
  return (
    node?.type === "ObjectExpression" &&
    node.properties.some((property) => property.type === "Property" && isFunction(property.value)) &&
    node.properties.every(
      (property) =>
        property.type === "SpreadElement" ||
        (!property.computed && PASCAL_CASE.test(keyName(property.key) ?? "")),
    )
  );
}

/** The names a parameter binds, through destructuring and defaults. */
export function boundNames(pattern: ESTree.Node | undefined): readonly string[] {
  switch (pattern?.type) {
    case "Identifier":
      return [pattern.name];
    case "AssignmentPattern":
      return boundNames(pattern.left);
    case "RestElement":
      return boundNames(pattern.argument);
    case "ArrayPattern":
      return pattern.elements.flatMap((element) => (element === null ? [] : boundNames(element)));
    case "ObjectPattern":
      return pattern.properties.flatMap((property) =>
        boundNames(property.type === "Property" ? property.value : property),
      );
    default:
      return [];
  }
}

/** The function bodies an `update` value holds: itself, or each handler of its record. */
export function updateFunctions(update: ESTree.Node): readonly FunctionNode[] {
  if (isFunction(update)) {
    return [update];
  }
  return isHandlerRecord(update)
    ? update.properties.flatMap((property) =>
        property.type === "Property" && isFunction(property.value) ? [property.value] : [],
      )
    : [];
}
