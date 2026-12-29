// at: ./bad.test.ts
// expect: effectrc/no-schema-field-subtraction x3
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"

import { View } from "./View.ts"

const { id, ...stored } = View.fields

export const Mapped = View.mapFields(Struct.omit(["id"]))

export const Spread = Schema.Struct({ ...Struct.omit(View.fields, ["id"]), note: Schema.String })

export const Rest = Schema.Struct(stored)

export { id }

// at: ./good.test.ts
// accept: effectrc/no-schema-field-subtraction
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"

const Stored = Schema.Struct({ prompt: Schema.String })

export const View = Schema.Struct({ id: Schema.String, ...Stored.fields })

export const Picked = View.mapFields(Struct.pick(["prompt"]))
