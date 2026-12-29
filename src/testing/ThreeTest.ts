/**
 * A headless test harness: mounts a three.js component on `ThreeHost.layer`
 * with no renderer and no DOM, and deterministic `TestAnimationFrames`.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import type * as Component from "effect/ui/Component"
import * as Renderer from "effect/ui/Renderer"
import type * as View from "effect/ui/View"
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription"
import * as TestAnimationFrames from "effect/ui/html/testing/TestAnimationFrames"
import type * as THREE from "three"

import * as Three from "../Three.ts"
import * as ThreeHost from "../ThreeHost.ts"
import * as Viewport from "../Viewport.ts"
import * as ThreePlay from "./ThreePlay.ts"

/** Options for {@link mount}. */
export interface TestOptions<Events = unknown> extends Omit<ThreeHost.LayerOptions, "catalogue" | "viewport"> {
  /** The vocabulary the scene is written in. `Three.Core` by default. */
  readonly vocabulary?: Three.Vocabulary<any> | undefined
  /** The viewport's size in CSS pixels. 800 by 800 by default. */
  readonly size?: Viewport.Size | undefined
  readonly key?: string | undefined
  readonly onEmit?: ((event: Events) => void) | undefined
}

export interface MountedApp<out Model, in Msg, in Props = never> {
  readonly root: Renderer.Root<Model, Msg, Props>
  readonly runtime: ThreeHost.RuntimeApi
  /** Pointer steps against a real raycast. */
  readonly play: ThreePlay.ThreePlay
  /** Active camera. */
  readonly camera: () => THREE.Camera | undefined
  /** Resizes the viewport and settles. */
  readonly resize: (width: number, height: number, dpr?: number) => Effect.Effect<void>
  /** Lets renders and mounts started by the last input run. */
  readonly settle: Effect.Effect<void>
  /** Fires one animation frame `ms` after the last, then settles. */
  readonly frame: (ms?: number) => Effect.Effect<void>
  /** Fires `count` animation frames `ms` apart, then settles. */
  readonly advanceFrames: (count: number, ms?: number) => Effect.Effect<void>
  /** Steps frames until `predicate()` returns true or `maxFrames` is reached. */
  readonly stepUntil: (
    predicate: () => boolean,
    options?: { readonly maxFrames?: number | undefined; readonly ms?: number | undefined },
  ) => Effect.Effect<number>
}

const settleMicrotasks: Effect.Effect<void> = Effect.callback<void>((resume) => {
  let remaining = 8

  const tick = (): void => {
    remaining -= 1

    if (remaining <= 0) {
      resume(Effect.void)
    } else {
      queueMicrotask(tick)
    }
  }

  queueMicrotask(tick)
})

const settle: Effect.Effect<void> = Effect.andThen(Effect.yieldNow, settleMicrotasks)

/**
 * Mounts `component` with `props` and settles. It lives until the caller's
 * Scope closes.
 */
export const mount = <Name extends string, Props, Model, Msg, Events, R, V extends View.Elements>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, V, any>,
  props: Props,
  options?: TestOptions<Events>,
): Effect.Effect<
  MountedApp<Model, Msg, Props>,
  never,
  Exclude<R, ThreeHost.Services | Renderer.HostOf<V>> | Scope.Scope
> =>
  Effect.gen(function* () {
    const frames = TestAnimationFrames.make()
    const size = options?.size ?? { width: 800, height: 800 }
    const viewport = Viewport.make(size)

    const context = yield* Layer.build(
      ThreeHost.layer({
        catalogue: (options?.vocabulary ?? Three.Core).catalogue,
        scene: options?.scene,
        camera: options?.camera,
        mode: options?.mode,
        maxDelta: options?.maxDelta,
        interaction: options?.interaction,
        viewport,
      }),
    ).pipe(Effect.provideService(HtmlSubscription.AnimationFrames, frames))

    const runtime = Context.get(context, ThreeHost.Runtime)
    // SAFETY: `ThreeHost.layer` provides `ThreeHost.Services`, which satisfies `Renderer.HostOf<V>`.
    const hostLayer = Layer.succeedContext(context as Context.Context<ThreeHost.Services | Renderer.HostOf<V>>)

    // SAFETY: `props` matches `component`'s `Props` schema.
    const root = yield* Renderer.mount(component, props as Component.PropsInput<Props>, runtime.scene, {
      key: options?.key,
      onEmit: options?.onEmit,
      head: false,
    }).pipe(Effect.provide(hostLayer))

    yield* settle

    const frame = (ms = 16): Effect.Effect<void> =>
      Effect.andThen(
        Effect.sync(() => frames.fire(ms)),
        settle,
      )

    const advanceFrames = Effect.fnUntraced(function* (count: number, ms = 16) {
      for (let idx = 0; idx < count; idx += 1) {
        yield* frame(ms)
      }
    })

    const stepUntil = Effect.fnUntraced(function* (
      predicate: () => boolean,
      stepOptions?: { readonly maxFrames?: number | undefined; readonly ms?: number | undefined },
    ) {
      const maxFrames = stepOptions?.maxFrames ?? 120
      const ms = stepOptions?.ms ?? 16
      let steps = 0

      while (!predicate() && steps < maxFrames) {
        yield* frame(ms)
        steps += 1
      }

      return steps
    })

    return {
      root,
      runtime,
      play: ThreePlay.make(runtime),
      camera: () => runtime.threeHost.service.camera(),
      resize: (width: number, height: number, dpr?: number) =>
        Effect.andThen(
          Effect.sync(() => viewport.set({ width, height }, dpr)),
          settle,
        ),
      settle,
      frame,
      advanceFrames,
      stepUntil,
    }
  })
