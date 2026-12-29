// at: ./bad.test.ts
// expect: effectrc/no-parameter-branch x3
import { assert, describe, expect, it } from "@effect/vitest"

import { price } from "./price.ts"

it.each([true, false])("prices member %s", (member) => {
  expect(price(member)).toBe(member ? 80 : 100)
})

it.for([{ member: true }])("prices $member", ({ member }) => {
  assert.strictEqual(price(member), member ? 80 : 100)
})

describe.each([true, false])("member %s", (member) => {
  it("prices", () => {
    expect(price(member)).toBe(member ? 80 : 100)
  })
})

// at: ./good.test.ts
// accept: effectrc/no-parameter-branch
import { assert, expect, it } from "@effect/vitest"

import { price } from "./price.ts"

it.each([
  { member: true, expected: 80 },
  { member: false, expected: 100 },
])("prices $member", ({ expected, member }) => {
  expect(price(member)).toBe(expected)
  assert.strictEqual(price(member), expected, member ? "member" : "guest")
})
