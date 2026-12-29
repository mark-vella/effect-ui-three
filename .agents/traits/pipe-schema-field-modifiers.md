---
name: pipe-schema-field-modifiers
purpose: Keep a field's base schema and its presence or nullability policy readable in a consistent order.
subject: Optional, nullable, and similar modifiers on Effect Schema fields.
requirement: "For optional or nullable Effect Schema fields, apply the field
  modifier using the schema’s own .pipe method, even for a single modifier:
  location: SourceLocation.pipe(Schema.optional), not location:
  Schema.optional(SourceLocation). Apply the same rule to Schema.optionalKey, Schema.NullOr,
  Schema.UndefinedOr, and similar field modifiers. This schema-field convention
  requires .pipe even when there is no chain of successive transformations."
applicability: |-
  File types or languages: text/typescript, text/tsx.
---
```diff
-location: Schema.optional(SourceLocation)
+location: SourceLocation.pipe(Schema.optional)
```
