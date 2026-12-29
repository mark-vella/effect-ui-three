// at: ./bad.ts
// expect: effectrc/no-silent-catch x4
import { flush } from "./flush.ts"

flush().catch(() => {})
void flush().catch(() => undefined)
flush().then(flush, () => null)
flush()
  .catch(() => {})
  .finally(flush)

// at: ./good.ts
// accept: effectrc/no-silent-catch
import * as Effect from "effect/Effect"

import { flush, record } from "./flush.ts"

flush().catch((cause) => {
  record(cause)
})

export const cached = flush().catch(() => null)

export const flushed = Effect.tryPromise(flush).pipe(
  Effect.tapCause((cause) => Effect.logError("flush failed", cause)),
  Effect.ignore,
)
