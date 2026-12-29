import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const LOCAL_SOURCE = /^(?:[./#]|[@~]\/)/u;
const MODULE_NAME = /^[A-Z][A-Za-z0-9]*$/u;

/** The scope of the nearest named `package.json`, such as `@app/`, per directory. */
const scopes = new Map<string, string | null>();

function readScope(directory: string): string | null {
  const manifest = join(directory, "package.json");
  if (existsSync(manifest)) {
    const name = /"name"\s*:\s*"([^"]+)"/u.exec(readFileSync(manifest, "utf8"))?.[1];
    if (name !== undefined) {
      return /^@[^/]+\//u.exec(name)?.[0] ?? null;
    }
  }
  const parent = dirname(directory);
  return parent === directory ? null : packageScope(parent);
}

function packageScope(directory: string): string | null {
  const known = scopes.get(directory);
  if (known !== undefined) {
    return known;
  }
  const scope = readScope(directory);
  scopes.set(directory, scope);
  return scope;
}

interface LibraryImport {
  readonly specifier: ESTree.ImportSpecifier | ESTree.ImportNamespaceSpecifier;
  readonly name: string;
  readonly source: string;
}

/** The name the library gives an import, or null when the library does not name it. */
function libraryName(
  specifier: ESTree.ImportDeclaration["specifiers"][number],
  source: string,
): string | null {
  if (specifier.type === "ImportSpecifier") {
    const { imported } = specifier;
    const name = imported.type === "Identifier" ? imported.name : imported.value;
    return name === "default" ? null : name;
  }
  const segment = source.split("/").at(-1)?.replace(/\.[cm]?js$/u, "") ?? "";
  return specifier.type === "ImportNamespaceSpecifier" && MODULE_NAME.test(segment) ? segment : null;
}

function libraryImports(program: ESTree.Program, ownScope: string | null): readonly LibraryImport[] {
  return program.body.flatMap((statement) => {
    if (statement.type !== "ImportDeclaration") {
      return [];
    }
    const source = statement.source.value;
    if (LOCAL_SOURCE.test(source) || (ownScope !== null && source.startsWith(ownScope))) {
      return [];
    }
    return statement.specifiers.flatMap((specifier) => {
      const name = libraryName(specifier, source);
      return name === null || specifier.type === "ImportDefaultSpecifier"
        ? []
        : [{ specifier, name, source }];
    });
  });
}

/**
 * Keep the name a library gives its module or export.
 *
 * Reported: `import * as Arr from "effect/Array"` and `import { Menu as KitMenu } from "effect/ui/kit"`,
 * with or without `type`.
 *
 * Not reported, on purpose: a default import, a namespace whose last path segment is not a PascalCase
 * module name (`node:path`, `effect/ui`), a relative, `#`, `@/` or `~/` import, a package in the
 * project's own npm scope, a re-export, and an alias in a file that imports the same name from two
 * libraries.
 */
export const noRenamedLibraryImportsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow renaming a library's module or export on import; `effect/Array` is `Array`, not `Arr`.",
    },
    messages: {
      renamed:
        "`{{local}}` renames `{{name}}` from `{{source}}`. Import it as `{{name}}`. If that collides with a name in this project, rename the project's own. Reach a shadowed global through `globalThis`, such as `globalThis.Array`.",
    },
  },
  create(context) {
    return {
      Program(program) {
        const imports = libraryImports(program, packageScope(dirname(context.physicalFilename)));
        for (const { specifier, name, source } of imports) {
          const collides = imports.some((other) => other.name === name && other.source !== source);
          if (specifier.local.name !== name && !collides) {
            context.report({
              node: specifier,
              messageId: "renamed",
              data: { local: specifier.local.name, name, source },
            });
          }
        }
      },
    };
  },
});
