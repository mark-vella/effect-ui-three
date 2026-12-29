---
name: schema-validated-configuration
purpose: Reject invalid configuration and numeric domain values at their boundaries before they reach consumers.
subject: Configuration and numeric domain validation with Effect Schema.
requirement: "Validate configuration through Config.schema with appropriate
  schemas and checks, not Config.Number followed by manual conditions. For
  numeric schema fields in configuration and domain records, express both
  numeric kind and domain bounds: use Schema.Int for integral values and Schema.Finite
  when fractions are valid, then add positive, non-negative, or range checks
  according to the actual contract. One-based source positions and positive byte
  limits require positive integers. Do not weaken integer fields to Schema.Finite or
  add redundant finiteness checks to Schema.Int. Verify platform semantics before
  constraining process exit codes or other externally supplied numbers."
applicability: |-
  Applies when loading and validating configuration with Effect Config.
  File types or languages: text/typescript, text/tsx.
---
```diff
-const limit = Config.Number("LIMIT")
+const limit = Config.schema(Schema.Int.check(Schema.isGreaterThan(0)), "LIMIT")
```
