---
name: static-imports-first
purpose: Make module dependencies easy to discover before reading declarations and executable behavior.
subject: Static module import declarations.
requirement: 'Place all static import declarations at the top of a module,
  before executable statements and other declarations: import * as Layer from
  "effect/Layer" before export default ..., never after it. Dynamic import()
  expressions may remain where needed.'
applicability: |-
  Applies when adding or reorganizing static module imports.
  File types or languages: text/typescript, text/tsx, text/javascript, text/jsx.
---
```diff
-export const value = 1
 import * as Layer from "effect/Layer"
+export const value = 1
```
