---
name: namespace-imports-for-local-modules
purpose: Make related local exports visibly belong to their module without repetitive aliases or crowded named imports.
subject: Imports of multiple related exports from local project modules.
requirement: For local project modules, prefer namespace imports and qualified
  member access when importing more than two exports or when multiple exports
  would otherwise have aliases sharing a module-name prefix. For example, use
  import * as Trait from "./Trait.ts" with Trait.parse, Trait.serialize,
  Trait.Trait, and Trait.TraitName.
applicability: |-
  Applies to relative module imports (`./` and `../`) when importing more than two exports or giving multiple local exports aliases with a shared module-name prefix. Workspace packages imported by package name (such as `@scope/pkg`) are not local modules for this rule.
  File types or languages: text/typescript, text/tsx, text/javascript, text/jsx.
---
```diff
-import { parse, serialize, Trait } from "./Trait.ts"
+import * as Trait from "./Trait.ts"
```
