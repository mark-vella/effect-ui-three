/**
 * Subscriptions that bring the three.js runtime's inputs into a component's
 * Model as messages, plus zero-fiber `onFrame` subscriptions.
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Predicate from "effect/Predicate"
import * as Subscription from "effect/ui/Subscription"
import type * as View from "effect/ui/View"

import * as FrameLoop from "./FrameLoop.ts"
import * as Interaction from "./Interaction.ts"
import type * as Three from "./Three.ts"
import * as Viewport from "./Viewport.ts"

export interface ResizePayload {
  readonly width: number
  readonly height: number
  readonly dpr: number
}

interface DeclaredResize<Msg> {
  readonly handler: View.Handler<Msg, ResizePayload>
}

const invokeHandler = <Msg, Payload>(handler: View.Handler<Msg, Payload>, payload: Payload): Msg | undefined =>
  Predicate.isFunction(handler) ? handler(payload) : handler

/**
 * Sends `handler`'s message with the viewport's size once when the
 * Subscription starts, then after each change.
 */
export const onResize = <Msg>(
  handler: View.Handler<Msg, ResizePayload>,
): Subscription.Subscription<Msg, Viewport.Viewport> =>
  Subscription.direct<DeclaredResize<Msg>, Msg, Viewport.Viewport>(
    "@effect/ui-three/resize",
    undefined,
    { handler },
    (context, { emit, enter, fail }) => {
      const viewport = Context.get(context, Viewport.Viewport)
      let open = true

      const send = (size: Viewport.Size, dpr: number): void =>
        enter((latest) => {
          try {
            const message = invokeHandler(latest.handler, {
              width: size.width,
              height: size.height,
              dpr,
            })

            if (message !== undefined) {
              emit(message)
            }
          } catch (error) {
            fail(Cause.die(error))
          }
        })

      queueMicrotask(() => {
        if (open) {
          send(viewport.size(), viewport.dpr())
        }
      })
      const unlisten = viewport.listen(send)

      return () => {
        open = false
        unlisten()
      }
    },
  )

interface DeclaredMissed<Msg> {
  readonly handler: View.Handler<Msg, Three.PointerInfo>
}

const makeMissedSubscription = <Msg>(
  key: string,
  event: Interaction.MissedEvent,
  handler: View.Handler<Msg, Three.PointerInfo>,
): Subscription.Subscription<Msg, Interaction.Interaction> =>
  Subscription.direct<DeclaredMissed<Msg>, Msg, Interaction.Interaction>(
    key,
    undefined,
    { handler },
    (context, { emit, enter, fail }) =>
      Context.get(context, Interaction.Interaction).onMissed(
        (info) =>
          enter((latest) => {
            try {
              const message = invokeHandler(latest.handler, info)

              if (message !== undefined) {
                emit(message)
              }
            } catch (error) {
              fail(Cause.die(error))
            }
          }),
        { event },
      ),
  )

/** Sends `handler`'s message for each click that no element got (e.g. deselect). */
export const onPointerMissed = <Msg>(
  handler: View.Handler<Msg, Three.PointerInfo>,
): Subscription.Subscription<Msg, Interaction.Interaction> =>
  makeMissedSubscription("@effect/ui-three/pointermissed", "click", handler)

/** Sends `handler`'s message for each `pointerdown` that missed all interactive elements (e.g. background drag-look). */
export const onPointerDownMissed = <Msg>(
  handler: View.Handler<Msg, Three.PointerInfo>,
): Subscription.Subscription<Msg, Interaction.Interaction> =>
  makeMissedSubscription("@effect/ui-three/pointerdownmissed", "pointerdown", handler)

/** Sends `handler`'s message for each `wheel` event that missed all interactive elements (e.g. camera zoom). */
export const onWheelMissed = <Msg>(
  handler: View.Handler<Msg, Three.PointerInfo>,
): Subscription.Subscription<Msg, Interaction.Interaction> =>
  makeMissedSubscription("@effect/ui-three/wheelmissed", "wheel", handler)

interface DeclaredFrame<Msg> {
  readonly handler: (frame: FrameLoop.Frame) => Msg | undefined
}

/**
 * Registers a zero-fiber frame-loop callback tied to a component's Subscriptions.
 * Return `undefined` on frames that don't need to dispatch an Elm message.
 */
export const onFrame = <Msg>(
  key: string,
  handler: (frame: FrameLoop.Frame) => Msg | undefined,
  options?: {
    readonly stage?: FrameLoop.Stage | undefined
    readonly order?: number | undefined
    readonly invalidate?: "always" | "never" | undefined
  },
): Subscription.Subscription<Msg, FrameLoop.FrameLoop> =>
  Subscription.direct<DeclaredFrame<Msg>, Msg, FrameLoop.FrameLoop>(
    `@effect/ui-three/frame:${key}`,
    undefined,
    { handler },
    (context, { emit, enter, fail }) =>
      Context.get(context, FrameLoop.FrameLoop).add(
        (frame) =>
          enter((latest) => {
            try {
              const message = latest.handler(frame)

              if (message !== undefined) {
                emit(message)
              }
            } catch (error) {
              fail(Cause.die(error))
            }
          }),
        {
          stage: options?.stage,
          order: options?.order,
          invalidate: options?.invalidate ?? "never",
          onError: (cause) => fail(Cause.die(cause)),
        },
      ),
  )
