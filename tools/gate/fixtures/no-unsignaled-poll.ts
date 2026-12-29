// at: ./bad.test.ts
// expect: effectrc/no-unsignaled-poll x1
import { expect } from "@effect/vitest"

await expect.poll(() => sendSpy.mock.calls.length).toBe(1)

// at: ./good.test.ts
// accept: effectrc/no-unsignaled-poll
import * as Deferred from "effect/Deferred"

const sent = yield * Deferred.make<void>()
yield * Deferred.await(sent)

// at: ./bad-forms.test.ts
// expect: effectrc/no-unsignaled-poll x3
import { expect, vi, vitest } from "vitest"

import { server } from "./server.ts"

const send = vi.fn()

await vi.waitUntil(() => send.mock.calls.length > 0)
await vitest.waitFor(() => expect(send).toHaveBeenCalled())
await expect.poll(async () => (await server()).requests.length).toBe(1)

// at: ./good-forms.test.ts
// accept: effectrc/no-unsignaled-poll
import { vi } from "vitest"

import { server } from "./server.ts"

await vi.waitUntil(() => server.status === "open")
