/**
 * Opt-in runtime performance & GPU memory diagnostics service.
 *
 * Samples frame timings into a zero-allocation `Float64Array` ring buffer
 * inside `FrameLoop` (`invalidate: "never"` so idle `on-demand` sleep is never
 * disturbed) and publishes throttled snapshots to a `SubscriptionRef`.
 */
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as SubscriptionRef from "effect/SubscriptionRef"

import * as FrameLoop from "./FrameLoop.ts"
import * as ThreeHost from "./ThreeHost.ts"
import * as ThreeRenderer from "./ThreeRenderer.ts"

export interface DiagnosticsSnapshot {
  readonly frameMsP50: number
  readonly frameMsP95: number
  readonly drawCalls: number
  readonly triangles: number
  readonly geometries: number
  readonly textures: number
  readonly hostCreated: number
  readonly hostDisposed: number
  readonly loopFrames: number
  readonly loopDrawn: number
  readonly loopSteps: number
}

export interface SceneDiagnosticsApi {
  readonly current: () => DiagnosticsSnapshot
  readonly ref: SubscriptionRef.SubscriptionRef<DiagnosticsSnapshot>
}

export class SceneDiagnostics extends Context.Service<SceneDiagnostics, SceneDiagnosticsApi>()(
  "effect-ui-three/SceneDiagnostics",
) {}

const emptySnapshot: DiagnosticsSnapshot = {
  frameMsP50: 0,
  frameMsP95: 0,
  drawCalls: 0,
  triangles: 0,
  geometries: 0,
  textures: 0,
  hostCreated: 0,
  hostDisposed: 0,
  loopFrames: 0,
  loopDrawn: 0,
  loopSteps: 0,
}

const percentile = (sorted: ReadonlyArray<number>, ratio: number): number => {
  if (sorted.length === 0) {
    return 0
  }

  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * ratio)))

  return sorted[index] ?? 0
}

/** Provides `SceneDiagnostics`, hooking `FrameLoop.BeforeRender` and `FrameLoop.Render` without invalidating. */
export const layer = (options?: {
  readonly sampleWindow?: number | undefined
  readonly publishIntervalMs?: number | undefined
}): Layer.Layer<SceneDiagnostics, never, ThreeHost.Runtime | ThreeRenderer.ThreeRenderer> =>
  Layer.effect(
    SceneDiagnostics,
    Effect.gen(function* () {
      const runtime = yield* ThreeHost.Runtime
      const rendering = yield* ThreeRenderer.ThreeRenderer
      const clock = yield* Clock.Clock
      const services = yield* Effect.context()
      const runFork = Effect.runForkWith(services)
      const windowSize = options?.sampleWindow ?? 120
      const publishInterval = options?.publishIntervalMs ?? 250

      const samples = new Float64Array(windowSize)
      let sampleCount = 0
      let sampleCursor = 0
      let renderStart = 0
      let lastPublish = 0
      let latest = emptySnapshot

      const ref = yield* SubscriptionRef.make<DiagnosticsSnapshot>(emptySnapshot)

      const now = (): number => clock.currentTimeMillisUnsafe()

      const snapshotNow = (): DiagnosticsSnapshot => {
        const values: Array<number> = []

        for (let idx = 0; idx < sampleCount; idx += 1) {
          values.push(samples[idx] ?? 0)
        }

        values.sort((left, right) => left - right)
        const hostStats = runtime.threeHost.stats()
        const loopStats = runtime.loop.stats()
        const info = rendering.renderer.info

        return {
          frameMsP50: percentile(values, 0.5),
          frameMsP95: percentile(values, 0.95),
          drawCalls: info?.render.calls ?? 0,
          triangles: info?.render.triangles ?? 0,
          geometries: info?.memory.geometries ?? 0,
          textures: info?.memory.textures ?? 0,
          hostCreated: hostStats.created,
          hostDisposed: hostStats.disposed,
          loopFrames: loopStats.frames,
          loopDrawn: loopStats.drawn,
          loopSteps: loopStats.steps,
        }
      }

      const removeBefore = runtime.loop.add(
        () => {
          renderStart = now()
        },
        { stage: FrameLoop.BeforeRender, order: 10_000, invalidate: "never" },
      )

      const removeAfter = runtime.loop.add(
        () => {
          const end = now()
          const duration = Math.max(0, end - renderStart)
          samples[sampleCursor] = duration
          sampleCursor = (sampleCursor + 1) % windowSize

          if (sampleCount < windowSize) {
            sampleCount += 1
          }

          if (end - lastPublish >= publishInterval || lastPublish === 0) {
            lastPublish = end
            latest = snapshotNow()
            ref.pipe(SubscriptionRef.set(latest), runFork)
          }
        },
        { stage: FrameLoop.Render, order: 10_000, invalidate: "never" },
      )

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          removeBefore()
          removeAfter()
        }),
      )

      return {
        current: () => snapshotNow(),
        ref,
      }
    }),
  )
