---
name: preserve-built-in-effect-errors
purpose: Preserve established error information and interoperability without
  unnecessary custom error layers.
subject: Wrapping and mapping built-in Effect errors.
requirement: "Inside the package that owns the technology, preserve Effect’s
  built-in error types and let errors propagate naturally: prefer
  `fs.readFileString(file)` over
  `fs.readFileString(file).pipe(Effect.mapError(wrapError))`. Avoid custom error
  types or error mapping unless needed for recovery or at a meaningful boundary.
  A service interface that another package calls is such a boundary: there a
  built-in error is settled (see settle-errors-at-the-owning-layer), not
  re-exported."
applicability: |-
  File types or languages: text/typescript, text/tsx.
  Exception: When every custom error or error mapping under assessment is needed
  for recovery or a meaningful boundary rather than merely wrapping a built-in
  Effect error.
---
```diff
-const read = fs.readFileString(file).pipe(Effect.mapError(wrapError))
+const read = fs.readFileString(file)
```
