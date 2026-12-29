import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Mount from "effect/ui/Mount"
import type * as Html from "effect/ui/html/Html"
import { describe, expect, it } from "tstyche"

import { Spinners } from "../example/Spinners.ts"
import type { SpinnersEvents } from "../example/Spinners.ts"
import * as FrameLoop from "../src/FrameLoop.ts"
import * as Three from "../src/Three.ts"
import * as ThreeCanvas from "../src/ThreeCanvas.ts"

type RequirementsOf<F> = F extends Mount.Factory<infer _Args, infer _Out, infer _Node, infer R> ? R : never

class Telemetry extends Context.Service<Telemetry, { readonly n: number }>()(
  "effect-ui-three/typetest/ThreeCanvas.tst/Telemetry",
) {}

const Tick = FrameLoop.step("Tick", { args: {} }, () => Telemetry.pipe(Effect.as(() => {})))

const Measured = Three.component({
  name: "Measured",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: (model) => model,
  view: (h) => h.group.onMount(Tick()),
})

const SpinnersCanvas = ThreeCanvas.make("SpinnersCanvas", Spinners)
const MeasuredCanvas = ThreeCanvas.make("MeasuredCanvas", Measured)

declare const page: Html.Tags<"Msg">

const MovedEvent = Schema.TaggedStruct("Moved", {})

describe("ThreeCanvas", () => {
  it("takes the scene's props as the mount's props", () => {
    expect(SpinnersCanvas).type.toBeCallableWith({
      props: { count: 3, speed: 1 },
      renderer: "webgl",
      settings: {},
    })
    expect(SpinnersCanvas).type.not.toBeCallableWith({
      props: { count: "3", speed: 1 },
      renderer: "webgl",
      settings: {},
    })
  })

  it("needs the services the scene needs, except the ones the canvas provides", () => {
    expect<RequirementsOf<typeof MeasuredCanvas>>().type.toBe<Telemetry>()
    // Spinners' steps need the frame loop, which the canvas provides.
    expect<RequirementsOf<typeof SpinnersCanvas>>().type.toBe<never>()
  })

  it("types the view's handlers by the scene's events", () => {
    expect(ThreeCanvas.view).type.toBeCallableWith(page, SpinnersCanvas, {
      props: { count: 3, speed: 1 },
      onEmit: (event: typeof SpinnersEvents.Type) => (event.id > 0 ? "Msg" : undefined),
    })
    expect(ThreeCanvas.view).type.not.toBeCallableWith(page, SpinnersCanvas, {
      props: { count: 3, speed: 1 },
      onEmit: (event: typeof MovedEvent.Type) => (Predicate.isTagged(event, "Moved") ? "Msg" : undefined),
    })
    expect(ThreeCanvas.view).type.not.toBeCallableWith(page, SpinnersCanvas, {
      props: { count: "3", speed: 1 },
    })
  })
})
