// at: ./bad.test.ts
// expect: effectrc/no-elapsed-time-bound x3
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"

import { assert, expect, it } from "@effect/vitest"

import { run } from "./run.ts"

it("is quick", () => {
  const start = performance.now()

  run()

  expect(performance.now() - start).toBeLessThan(50)
})

it("is quick for assert", () => {
  const start = performance.now()

  run()

  assert.isBelow(performance.now() - start, 50)
})

it.live("is quick on the real clock", () =>
  Effect.gen(function* () {
    const start = yield* Clock.currentTimeMillis
    const end = yield* Clock.currentTimeMillis

    assert.isAtMost(end - start, 50)
  }),
)

// at: ./good.test.ts
// accept: effectrc/no-elapsed-time-bound
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"

import { assert, expect, it } from "@effect/vitest"

import { run } from "./run.ts"

it("waits at least", () => {
  const start = performance.now()

  run()

  expect(performance.now() - start).toBeGreaterThanOrEqual(50)
})

it.effect("is exact on the test clock", () =>
  Effect.gen(function* () {
    const start = yield* Clock.currentTimeMillis
    const end = yield* Clock.currentTimeMillis

    assert.isAtMost(end - start, 50)
  }),
)
