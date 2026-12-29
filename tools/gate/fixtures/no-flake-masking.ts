// at: ./bad.test.ts
// expect: effectrc/no-flake-masking x2
import { it } from "@effect/vitest"

it("processes job", { retry: 2, timeout: 30_000 }, () => runJob())

// at: ./good.test.ts
// accept: effectrc/no-flake-masking
import * as Effect from "effect/Effect"
import { assert, it } from "@effect/vitest"

it.effect("processes job", () => Effect.map(runJob(), (job) => assert.strictEqual(job.status, "done")))

// at: ./bad-forms.test.ts
// expect: effectrc/no-flake-masking x3
import { it } from "@effect/vitest"
import { test as base } from "vitest"

import { TIMEOUT } from "./options.ts"
import { check } from "./check.ts"

const effect = it.effect
const test = base.extend({})

effect("retries through an alias", { retry: 2 }, () => check)

test("sets a timeout through an extended test", { timeout: 10_000 }, () => check)

it("sets a trailing timeout", () => check, TIMEOUT)

// at: ./good-forms.test.ts
// accept: effectrc/no-flake-masking
import * as Effect from "effect/Effect"

import { assert, it } from "@effect/vitest"

import { options } from "./options.ts"

function body() {
  assert.strictEqual(options.name, "ledger")
}

const effectBody = Effect.fn("effectBody")(function* () {
  yield* Effect.void
  assert.strictEqual(options.name, "ledger")
})

it("runs a named body with imported options", options, body)

it.effect("runs a named effect body with imported options", options, effectBody)
