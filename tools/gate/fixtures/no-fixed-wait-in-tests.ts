// at: ./bad.test.ts
// expect: effectrc/no-fixed-wait-in-tests x1
import * as Effect from "effect/Effect"

const wait = Effect.gen(function* () {
  yield* Effect.sleep("500 millis")
})

// at: ./good.test.ts
// accept: effectrc/no-fixed-wait-in-tests
import * as Effect from "effect/Effect"
import * as TestClock from "effect/testing/TestClock"

const wait = Effect.gen(function* () {
  yield* TestClock.adjust("500 millis")
})

// at: ./bad-forms.test.ts
// expect: effectrc/no-fixed-wait-in-tests x5
import * as Effect from "effect/Effect"
import * as timers from "node:timers/promises"
import { scheduler } from "node:timers/promises"

import { it } from "@effect/vitest"

it.live("returns a sleep", () => Effect.sleep("5 millis"))

it("waits on a timer callback", async () => {
  await new Promise<void>((resolve) => setTimeout(() => resolve(), 5))
})

it("waits on the global timer", async () => {
  await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 5))
})

it("waits on the scheduler", async () => {
  await scheduler.wait(5)
})

it("waits on the timer module", async () => {
  await timers.setTimeout(5)
})

// at: ./good-forms.test.ts
// accept: effectrc/no-fixed-wait-in-tests
import * as Effect from "effect/Effect"

import { assert, it } from "@effect/vitest"

import { load } from "./load.ts"

it.effect("passes a slow fake", () =>
  Effect.gen(function* () {
    const loaded = yield* load({ read: () => Effect.sleep("1 second") })

    assert.strictEqual(loaded, "ok")
  }),
)
