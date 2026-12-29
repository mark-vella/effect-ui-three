// at: ./bad.test.ts
// expect: effectrc/no-imported-mutation x5
import * as state from "./state.ts"
import { config } from "./config.ts"

config.region = "eu"
state.counters.total += 1
delete config.region
Object.assign(config, { region: "eu" })
Reflect.set(state.counters, "total", 0)

// at: ./good.test.ts
// accept: effectrc/no-imported-mutation
import { config } from "./config.ts"

export const copy = { ...config }

copy.region = "eu"

export const merged = Object.assign({}, config)
