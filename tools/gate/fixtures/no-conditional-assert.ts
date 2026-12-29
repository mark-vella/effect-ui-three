// at: ./bad.test.ts
// expect: effectrc/no-conditional-assert x4
import { assert, it } from "@effect/vitest"

import { invoice, isPaid, pay } from "./invoice.ts"

it("pays", () => {
  if (isPaid) {
    assert.strictEqual(invoice.total, 0)
  }
})

it("pays or not", () => {
  isPaid ? assert.strictEqual(invoice.total, 0) : pay()
})

it("pays when open", () => {
  isPaid && assert.strictEqual(invoice.total, 0)
})

it("rejects", () => pay().catch((cause) => assert.strictEqual(cause, "closed")))

// at: ./good.test.ts
// accept: effectrc/no-conditional-assert
import { assert, it } from "@effect/vitest"

import { invoice, isPaid } from "./invoice.ts"

it("pays", () => {
  assert.strictEqual(isPaid, true)
  assert.strictEqual(invoice.total, 0)
})

it("pays or fails", () => {
  if (isPaid) {
    assert.strictEqual(invoice.total, 0)
  } else {
    assert.fail("invoice is open")
  }
})
