// at: ./bad.test.ts
// expect: effectrc/use-null-for-a-model-without-state x1
import * as Schema from "effect/Schema"
import * as Html from "effect/ui/html/Html"

export const Home = Html.component({ name: "Home", model: Schema.Struct({}) })

// at: ./good.test.ts
// accept: effectrc/use-null-for-a-model-without-state
import * as Schema from "effect/Schema"
import * as Html from "effect/ui/html/Html"

export const Home = Html.component({ name: "Home", model: Schema.Null })
