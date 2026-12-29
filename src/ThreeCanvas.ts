/**
 * Embeds a three.js scene in an HTML view: a mount on `<canvas>` that mounts
 * the scene component as a second root on the three host.
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import * as Queue from "effect/Queue"
import * as Stream from "effect/Stream"
import * as Component from "effect/ui/Component"
import * as Mount from "effect/ui/Mount"
import * as Renderer from "effect/ui/Renderer"
import type * as View from "effect/ui/View"
import type * as Canvas from "effect/ui/html/Canvas"
import type * as THREE from "three"

import type * as FrameLoop from "./FrameLoop.ts"
import type * as Interaction from "./Interaction.ts"
import type * as Three from "./Three.ts"
import * as ThreeHost from "./ThreeHost.ts"
import * as ThreeRenderer from "./ThreeRenderer.ts"

export const RendererKind = ThreeRenderer.RendererKind

export type RendererKind = ThreeRenderer.RendererKind

export type Backend = ThreeRenderer.Backend

// ---------------------------------------------------------------------------
// what the mount reports
// ---------------------------------------------------------------------------

export type Report<Events = unknown> = Data.TaggedEnum<{
  readonly Emitted: { readonly event: Events }
  readonly RendererReady: { readonly backend: Backend }
  readonly RendererUnavailable: { readonly renderer: RendererKind; readonly reason: string }
}>

export interface ReportDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Report<this["A"]>
}

export const Report = Data.taggedEnum<ReportDefinition>()

export type Emitted<Events> = ReturnType<typeof Report.Emitted<Events>>

export type RendererReady = ReturnType<typeof Report.RendererReady>

export type RendererUnavailable = ReturnType<typeof Report.RendererUnavailable>

/** The mount's args. */
export interface Args<Props> {
  readonly props: Props
  readonly renderer: RendererKind
  readonly settings: ThreeRenderer.Settings
}

// ---------------------------------------------------------------------------
// the mount
// ---------------------------------------------------------------------------

export interface Options {
  readonly vocabulary?: Three.Vocabulary<any> | undefined
  readonly mode?: FrameLoop.RenderMode | undefined
  readonly maxDelta?: number | undefined
  readonly maxDpr?: number | undefined
  readonly autoRender?: boolean | undefined
  readonly rendererOptions?: ThreeRenderer.CreationOptions | undefined
  readonly camera?: (() => THREE.Camera) | undefined
  readonly interaction?: Interaction.Options | undefined
}

/** What the canvas provides to the scene, so it isn't required from the page. */
export type Provided = ThreeHost.Services | ThreeRenderer.ThreeRenderer

export const make = <SceneName extends string, Props, Model, Msg, Events, R, V extends View.Elements>(
  name: string,
  scene: Component.Members<SceneName, Props, Model, Msg, Events, R, V, any>,
  options?: Options,
): Mount.Factory<Args<Props>, Report<Events>, HTMLCanvasElement, Exclude<R, Provided | Renderer.HostOf<V>>> =>
  // SAFETY: `Mount.makeStream` erases the stream's environment across `Layer.build` + `Effect.provideContext`.
  Mount.makeStream(
    name,
    {
      args: {
        props: scene.props,
        renderer: RendererKind,
        settings: ThreeRenderer.Settings,
      },
    },
    (canvas: HTMLCanvasElement, rawArgs, changes) =>
      Stream.callback<Report<Events>, never, any>((queue) =>
        Effect.gen(function* () {
          // SAFETY: `Mount.makeStream` decoded `rawArgs` from `{ props: scene.props, renderer, settings }`.
          const args = rawArgs as Args<Props>
          let lastSettings = args.settings

          const context = yield* Layer.build(
            ThreeHost.layerFromCanvas(canvas, {
              vocabulary: options?.vocabulary,
              renderer: args.renderer,
              rendererOptions: options?.rendererOptions,
              settings: args.settings,
              camera: options?.camera?.(),
              mode: options?.mode,
              maxDelta: options?.maxDelta,
              maxDpr: options?.maxDpr,
              autoRender: options?.autoRender,
              interaction: options?.interaction,
            }),
          ).pipe(
            Effect.map((built): Context.Context<ThreeHost.Services | ThreeRenderer.ThreeRenderer> | undefined => built),
            Effect.catchTag("RendererUnavailable", (error) =>
              Effect.sync(() => {
                Queue.offerUnsafe(queue, Report.RendererUnavailable({ renderer: error.renderer, reason: error.reason }))
                Queue.endUnsafe(queue)

                return undefined
              }),
            ),
          )

          if (context === undefined) {
            return
          }

          const rendering = Context.get(context, ThreeRenderer.ThreeRenderer)
          const runtime = Context.get(context, ThreeHost.Runtime)
          Queue.offerUnsafe(queue, Report.RendererReady({ backend: rendering.backend }))

          // SAFETY: `args.props` was decoded by `scene.props`.
          const root = yield* Effect.provideContext(
            Renderer.mount(scene, args.props as Component.PropsInput<Props>, runtime.scene, {
              key: name,
              head: false,
              onEmit: (event) => {
                Queue.offerUnsafe(queue, Report.Emitted({ event }))
              },
              fallback: (failure, h) => {
                Queue.failCauseUnsafe(queue, failure.cause.pipe(Cause.squash, Cause.die))

                return h.el("group")
              },
            }),
            context,
          )

          yield* changes.pipe(
            Stream.runForEach((raw) =>
              Effect.sync(() => {
                // SAFETY: `changes` emits decoded `Args<Props>` values.
                const next = raw as Args<Props>

                if (!ThreeRenderer.settingsEqual(lastSettings, next.settings)) {
                  lastSettings = next.settings

                  if (ThreeRenderer.applySettings(rendering.renderer, next.settings)) {
                    runtime.loop.invalidateShadows()
                    runtime.loop.invalidate()
                  }
                }

                root.setProps(next.props)
              }),
            ),
            Effect.forkScoped,
          )
        }),
      ),
  ) as Mount.Factory<Args<Props>, Report<Events>, HTMLCanvasElement, Exclude<R, Provided | Renderer.HostOf<V>>>

// ---------------------------------------------------------------------------
// the view helper
// ---------------------------------------------------------------------------

type ArgsOf<F> = F extends Mount.Factory<infer A, any, any, any> ? A : never

type EventsOf<F> = F extends Mount.Factory<any, Report<infer E>, any, any> ? E : never

type RequirementsOf<F> = F extends Mount.Factory<any, any, any, infer R> ? R : never

export interface ViewOptions<Msg, Props, Events> {
  readonly props: Props
  readonly renderer?: RendererKind | undefined
  readonly settings?: ThreeRenderer.Settings | undefined
  readonly onEmit?: ((event: Events) => Msg | undefined) | undefined
  readonly onReady?: ((ready: RendererReady) => Msg | undefined) | undefined
  readonly onUnavailable?: ((unavailable: RendererUnavailable) => Msg | undefined) | undefined
}

export const view = <Msg, F extends Mount.Factory<any, any, HTMLCanvasElement, any>>(
  h: { readonly canvas: Canvas.CanvasElement<Msg> },
  canvas: F,
  options: ViewOptions<NoInfer<Msg>, ArgsOf<F>["props"], EventsOf<F>>,
): Canvas.CanvasElement<Msg, RequirementsOf<F>> => {
  const args: Args<unknown> = {
    props: options.props,
    renderer: options.renderer ?? "webgl",
    settings: options.settings ?? {},
  }

  // SAFETY: `canvas` is a `Mount.Factory` accepting `Args<Props>` and emitting `Report<Events>`.
  const issued = (
    canvas as (value: Args<unknown>) => Mount.Issued<Report<EventsOf<F>>, RequirementsOf<F>, HTMLCanvasElement, never>
  )(args).pipe(
    Mount.map((report: Report<EventsOf<F>>): Msg | Component.Noop => {
      if (Predicate.isTagged(report, "Emitted")) {
        const message = options.onEmit?.(report.event)

        return message === undefined ? Component.noop : message
      }

      if (Predicate.isTagged(report, "RendererReady")) {
        const message = options.onReady?.(report)

        return message === undefined ? Component.noop : message
      }

      const message = options.onUnavailable?.(report)

      return message === undefined ? Component.noop : message
    }),
  )

  return h.canvas.onMount(issued)
}
