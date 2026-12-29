// at: ./bad.test.ts
// expect: effectrc/no-module-mocking x1
import { vi } from "vitest"

vi.mock("./Mailer.ts")

// at: ./bad-effect.test.ts
// expect: effectrc/no-module-mocking x1
import { vi } from "@effect/vitest"

vi.doMock("./Mailer.ts")

// at: ./good.test.ts
// accept: effectrc/no-module-mocking
import { vi } from "@effect/vitest"

export const send = vi.fn()

// at: ./bad-forms.test.ts
// expect: effectrc/no-module-mocking x4
import * as Vitest from "vitest"

import { vi } from "@effect/vitest"
import { vitest } from "vitest"

vi.mock("./mailer.ts")
vi.doMock("./mailer.ts")
vitest.mock("./mailer.ts")
Vitest.vi.mock("./mailer.ts")

// at: ./good-forms.test.ts
// accept: effectrc/no-module-mocking
import { vi } from "@effect/vitest"

import { registry } from "./registry.ts"

export const send = vi.fn()

registry.mock("./mailer.ts")
