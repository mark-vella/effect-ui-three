---
name: effect-based-exception-handling
purpose: Keep throwable failures in composable Effect error channels with
  explicit recovery and propagation.
subject: Throwable synchronous operations and Promise failures in application code.
requirement: "Do not use JavaScript try/catch in application code. Model
  throwable synchronous operations with `Effect.try({ try, catch })` (mapping
  thrown errors to a tagged domain error) and fallible Promise operations with
  `Effect.tryPromise({ try, catch })`, then recover with Effect combinators such
  as `catchTags`. Preserve intentional fallback behavior and let other
  operational errors propagate to the layer that settles them."
applicability: |-
  File types or languages: text/typescript, text/tsx, text/javascript, text/jsx.
---
```diff
-try { return decodeCustom(raw) } catch { return fallback }
+return yield* Effect.try({ try: () => decodeCustom(raw), catch: (cause) => DecodeFailed.make({ cause }) }).pipe(
+  Effect.catchTags({ DecodeFailed: () => Effect.succeed(fallback) }),
+)
```
