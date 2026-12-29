---
name: defects-for-internal-invariants
purpose: Keep public error channels focused on actionable failures while
  exposing internal invariant violations as defects.
subject: Library error channels for internal validation and encoding invariants.
requirement: "In any package that other code calls, distinguish internal
  invariant violations from
  expected operational failures. Treat validation or encoding failures of
  internally constructed, already-typed data as defects when consumers cannot
  meaningfully recover: pipe(value, Schema.encodeEffect(schema), Effect.orDie),
  rather than exposing SchemaError in the public error channel. Keep a typed
  error for invalid caller input and for every operational failure a caller of
  this operation can act on. A handler not catching an error does not make it a
  defect; no caller being able to act on it does (see
  settle-errors-at-the-owning-layer)."
applicability: |-
  Applies when designing library error channels for validation or encoding of
  internally constructed data.
  File types or languages: text/typescript, text/tsx.
---
```diff
-return pipe(internallyConstructed, Schema.encodeEffect(schema))
+return pipe(internallyConstructed, Schema.encodeEffect(schema), Effect.orDie)
```
