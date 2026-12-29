---
name: inline-single-use-schema-and-decision-definitions
purpose: Keep lightweight definitions near their use and avoid names that add
  navigation without a meaningful boundary.
subject: Single-use schemas, transcoders, and lightweight Decision.make definitions.
requirement: "Prefer inlining single-use schemas, schema transcoder definitions,
  and lightweight Decision.make definitions at their call sites instead of
  adding separate constants and names: DecisionModel.decide(Decision.make({
  input: Schema.Struct({ text: Schema.String }), decisions: { ... } }), options). Extract
  definitions when reused, when needed for readability, or when profiling shows
  meaningful construction overhead."
applicability: |-
  File types or languages: text/typescript, text/tsx.
  Exception: When extracting a schema, transcoder, or Decision.make definition
  is needed for readability or justified by profiled construction overhead.
  Exception: A compiled transcoder used inside a function is hoisted to module
  level, as `effectrc/hoist-schema-compile` requires. The schema itself may stay
  inline in that constant.
---
```diff
-const inputSchema = Schema.Struct({ text: Schema.String }) // Used once, no meaningful boundary.
-const decodeInput = Schema.decodeUnknownEffect(inputSchema)
+const decodeInput = Schema.decodeUnknownEffect(Schema.Struct({ text: Schema.String }))
```
