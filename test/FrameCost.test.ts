/**
 * What one animation frame costs when N meshes rotate:
 *
 * - `FrameLoop`: each mesh has a `Spin` mount whose step mutates the node.
 *   No message, no `update`, no view, no diff.
 * - `Elm`: the angle lives in the Model and a `Ticked` message per frame
 *   re-runs the view, which the renderer diffs and the host applies.
 *
 * Timings print with `FRAME_COST=1` (and `FRAME_COST_N` for the mesh count);
 * the assertions only pin the work that reaches three.js, which does not
 * depend on the machine.
 */
import * as Clock from "effect/Clock"
import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as UiSchema from "effect/ui/UiSchema"

import { assert, describe, it } from "@effect/vitest"

import { Spin } from "../example/Spinners.ts"
import * as Three from "../src/Three.ts"
import * as ThreeTest from "../src/testing/ThreeTest.ts"

const FRAMES = 60
const DELTA = 1 / 60

const meshCountConfig = Config.Int("FRAME_COST_N").pipe(Config.withDefault(500))
const reportEnabledConfig = Config.option(Config.String("FRAME_COST"))

const nowMs: Effect.Effect<number> = Effect.map(Clock.monotonicTimeNanos, (nanos) => Number(nanos) / 1_000_000)

const tick: Effect.Effect<void> = Effect.callback((resume) => {
  setImmediate(() => {
    resume(Effect.void)
  })
})

/** The time `FRAMES` bare ticks take, to subtract from each run. */
const idle = Effect.gen(function* () {
  const start = yield* nowMs

  for (let idx = 0; idx < FRAMES; idx += 1) {
    yield* tick
  }

  return (yield* nowMs) - start
})

const StepSpinners = Three.component({
  name: "StepSpinners",
  props: Schema.Struct({ count: Schema.Finite }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: (model) => model,
  view: (h) =>
    h.group(
      ...Array.from({ length: h.props.count }, (_, id) =>
        h.mesh
          .key(String(id))
          .set({ position: [id, 0, 0] })
          .onMount(Spin({ speed: 1 })),
      ),
    ),
})

const ElmMessage = UiSchema.TaggedEnum({ Ticked: { delta: Schema.Finite } })

const ElmSpinners = Three.component({
  name: "ElmSpinners",
  props: Schema.Struct({ count: Schema.Finite }),
  model: Schema.Struct({ angle: Schema.Finite }),
  message: ElmMessage,
}).make({
  init: () => ({ angle: 0 }),
  update: { Ticked: ($, { delta }) => $.evolve({ angle: (angle) => angle + delta }) },
  view: (h, { angle }) =>
    h.group(
      ...Array.from({ length: h.props.count }, (_, id) =>
        h.mesh.key(String(id)).set({
          position: [id, 0, 0],
          rotation: [angle * 0.5, angle, 0],
        }),
      ),
    ),
})

const report = Effect.fnUntraced(function* (label: string, ms: number, meshCount: number) {
  const enabled = yield* reportEnabledConfig

  if (Option.isSome(enabled)) {
    yield* Console.log(`${label}: ${(ms / FRAMES).toFixed(3)} ms/frame for ${meshCount} meshes`)
  }
})

describe("frame cost", () => {
  it.effect("a FrameLoop step reaches three.js without touching the renderer", () =>
    Effect.gen(function* () {
      const meshCount = yield* meshCountConfig
      const { runtime } = yield* ThreeTest.mount(StepSpinners, { count: meshCount })
      const { loop, threeHost } = runtime
      yield* tick
      // The steps, and Interaction's own step in `FrameLoop.Input`.
      assert.strictEqual(loop.stats().steps, meshCount + 1)
      const before = threeHost.stats()
      const start = yield* nowMs

      for (let idx = 0; idx < FRAMES; idx += 1) {
        loop.advance(DELTA)
        yield* tick
      }

      const elapsed = (yield* nowMs) - start
      const baseline = yield* idle
      yield* report("FrameLoop", elapsed - baseline, meshCount)
      assert.strictEqual(threeHost.stats().setProp, before.setProp)
      const mesh = threeHost.service.scene.children[0]!.children[0]!
      assert.closeTo(mesh.rotation.y, FRAMES * DELTA, 1e-9)
    }).pipe(Effect.scoped),
  )

  it.effect("an Elm message per frame re-runs the view and applies every rotation", () =>
    Effect.gen(function* () {
      const meshCount = yield* meshCountConfig

      const { root, runtime } = yield* ThreeTest.mount(ElmSpinners, {
        count: meshCount,
      })

      const { threeHost } = runtime
      yield* tick
      const before = threeHost.stats()
      const start = yield* nowMs

      for (let idx = 0; idx < FRAMES; idx += 1) {
        root.send(ElmMessage.Ticked({ delta: DELTA }))
        yield* tick
      }

      const elapsed = (yield* nowMs) - start
      const baseline = yield* idle
      yield* report("Elm", elapsed - baseline, meshCount)
      const after = threeHost.stats()
      // Every frame visits both props of every mesh; only the rotation changes.
      assert.strictEqual(after.setProp - before.setProp, FRAMES * meshCount * 2)
      assert.strictEqual(after.applied - before.applied, FRAMES * meshCount)
      const mesh = threeHost.service.scene.children[0]!.children[0]!
      assert.closeTo(mesh.rotation.y, FRAMES * DELTA, 1e-9)
    }).pipe(Effect.scoped),
  )
})
