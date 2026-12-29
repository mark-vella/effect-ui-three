---
name: pipe-immediate-curried-applications
purpose: Make the transformed value and curried operation readable in forward execution order.
subject: Immediate application of functions returned by curried calls.
requirement: "When a function call returns a function that is immediately
  applied to a value, use `pipe(value, fn(args))`, never `fn(args)(value)`.
  Inspect nested call expressions even across line breaks and inside `yield*`:
  use `yield* pipe(decomposed, Schema.encodeEffect(schema))`, not `yield*
  Schema.encodeEffect(schema)(decomposed)`. This applies even to one transformation
  and when no data-first overload exists. It does not prohibit calling a
  previously stored function or using a genuine data-first overload such as
  `Array.map(items, f)`."
applicability: |-
  File types or languages: text/typescript, text/tsx, text/javascript, text/jsx.
  Exception: A curried call that declares a function or class rather than transforming a value keeps its curried form: `Effect.fn(name)(body, ...transforms)`, class factories such as `Context.Service<Self, Shape>()(key)` and `Schema.TaggedError<Self, Brand>()(tag, fields)`, and test builders such as `@effect/vitest`'s `it.layer(layer)(name, tests)`.
  Exception: A type guard applied in a condition keeps its curried form, such as `DeskState.is("Failed")(desk)`, because `pipe` drops the narrowing.
---
```diff
-const decoded = yield* Schema.decodeUnknownEffect(schema)(input)
+const decoded = yield* pipe(input, Schema.decodeUnknownEffect(schema))
```
