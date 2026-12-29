// at: ./bad.test.ts
// expect: effectrc/no-renamed-library-imports x3
import * as Arr from "effect/Array"
import * as Runtime from "@effect/platform-node/NodeRuntime"
import { Menu as KitMenu } from "effect/ui/kit"

export { Arr, KitMenu, Runtime }

// at: ./good.test.ts
// accept: effectrc/no-renamed-library-imports
import * as Array from "effect/Array"
import * as path from "node:path"

import { parse as parseTrait } from "./Trait.ts"

export { Array, parseTrait, path }
