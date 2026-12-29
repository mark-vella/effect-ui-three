---
name: declare-the-stored-shape-first
subject: Schemas for one thing at several boundaries, such as what is stored,
  what a request carries and what a screen shows.
requirement: >-
  Declare the narrowest shape first and build each wider schema by spreading
  its `fields` and adding to them. For a database model, or four or more
  shapes, use `Model.Class` or `VariantSchema`, and limit every private or
  computed field with `FieldOnly` or `FieldExcept`.
purpose: >-
  Each schema says what it contains. A schema built by subtraction, or a
  variant whose field is not limited, silently gains a computed or private
  field that was never meant to be stored or sent.
---
```diff
- export const RequestView = Schema.Struct({ requestId: RequestId, prompt: RequestPrompt, canDecide: Schema.Boolean })
- export const RequestState = RequestView.mapFields(Struct.omit(["requestId", "canDecide"]))
+ export const RequestState = Schema.Struct({ prompt: RequestPrompt })
+ export const RequestView = Schema.Struct({
+   requestId: RequestId,
+   ...RequestState.fields,
+   canDecide: Schema.Boolean,
+ })
```

`effectrc/no-schema-field-subtraction` reports the first form. It cannot see a variant field that lacks a limit:

```diff
  const request = variants.Struct({
    prompt: RequestPrompt,
-   reviewerNote: Schema.String,
+   reviewerNote: Schema.String.pipe(variants.FieldOnly(["view"])),
  })
```
