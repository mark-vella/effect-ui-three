// at: ./bad.test.ts
// expect: effectrc/no-shared-signal x3
import { assert, describe, it } from "@effect/vitest"

import { load } from "./load.ts"

const request = { signal: AbortSignal.timeout(30_000) }
const controller = new AbortController()

describe("load", () => {
  const signal = AbortSignal.timeout(5000)

  it("loads", async () => {
    assert.strictEqual(await load(request, controller.signal, signal), "ok")
  })
})

// at: ./good.test.ts
// accept: effectrc/no-shared-signal
import { assert, it } from "@effect/vitest"

import { load } from "./load.ts"

const request = () => ({ signal: AbortSignal.timeout(30_000) })

it("loads", async () => {
  const controller = new AbortController()

  assert.strictEqual(await load(request(), controller.signal), "ok")
})
