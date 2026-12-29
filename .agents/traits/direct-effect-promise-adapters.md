---
name: direct-effect-promise-adapters
purpose: Make asynchronous boundaries explicit without wrappers that add indirection but no behavior.
subject: Adapters from Promise-returning operations to Effect.
requirement: "Use `Effect.promise` (infallible) or `Effect.tryPromise`
  (fallible) directly at Promise boundaries instead of introducing generic
  wrapper helpers: `Effect.promise(() => client.run())` or
  `Effect.tryPromise({ try: () => client.run(), catch })`, not
  `fromPromise(() => client.run())` where `fromPromise` merely wraps the Effect
  Promise adapter."
applicability: |-
  File types or languages: text/typescript, text/tsx.
---
```diff
-const result = fromPromise(() => client.run()) // Helper only wraps Effect.promise.
+const result = Effect.promise(() => client.run())
```
