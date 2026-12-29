// @vitest-environment happy-dom
/**
 * Real canvases, in a DOM, with a renderer that draws nothing: a scene
 * embedded in a page with `ThreeCanvas`, and a three.js app mounted on a
 * canvas with `ThreeHost.mountEffect`.
 */
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as BrowserHost from "effect/ui/html/BrowserHost"
import * as Html from "effect/ui/html/Html"
import type * as THREE from "three"

import { assert, describe, it } from "@effect/vitest"

import { App } from "../example/App.ts"
import { Spinners, SpinnersEvents } from "../example/Spinners.ts"
import * as Three from "../src/Three.ts"
import * as ThreeCanvas from "../src/ThreeCanvas.ts"
import * as ThreeHost from "../src/ThreeHost.ts"
import * as ThreeRenderer from "../src/ThreeRenderer.ts"
import * as TestThreeRenderer from "../src/testing/TestThreeRenderer.ts"
import * as ThreePlay from "../src/testing/ThreePlay.ts"

const nextAnimationFrame: Effect.Effect<void> = Effect.callback((resume) => {
  requestAnimationFrame(() => {
    resume(Effect.void)
  })
})

const settle: Effect.Effect<void> = Effect.andThen(nextAnimationFrame, nextAnimationFrame)

const element = <K extends keyof HTMLElementTagNameMap>(tag: K) => {
  const node = document.createElement(tag)
  document.body.append(node)

  return node
}

const button = (root: Element, text: string) => {
  // SAFETY: queried from `button` elements in the rendered DOM.
  return [...root.querySelectorAll("button")].find((btn) => btn.textContent === text) as HTMLButtonElement
}

const isMesh = (child: THREE.Object3D): child is THREE.Mesh =>
  Predicate.hasProperty(child, "isMesh") && child.isMesh === true

const meshes = (scene: THREE.Scene) => scene.children[0]!.children.filter(isMesh)

describe("ThreeCanvas", () => {
  it.effect("carries props into the scene and the scene's events back to the page", () =>
    Effect.gen(function* () {
      const renderer = TestThreeRenderer.make()
      const page = element("div")
      yield* BrowserHost.mountEffect(App, {}, page).pipe(
        Effect.provideService(ThreeRenderer.RendererFactory, renderer.factory),
      )
      yield* settle
      assert.include(page.textContent, "Drawing with WebGL")
      const cubes = () => meshes(renderer.runtime().scene)
      assert.strictEqual(cubes().length, 3)

      button(page, "+ cube").click()
      yield* settle
      assert.strictEqual(cubes().length, 4)

      ThreePlay.make(renderer.runtime()).click("cube-1")
      yield* settle
      assert.include(page.textContent, "Picked cube 1.")
      assert.isAbove(renderer.draws(), 0)
    }).pipe(Effect.scoped),
  )

  it.effect("tells the page when the renderer can't start", () =>
    Effect.gen(function* () {
      const renderer = TestThreeRenderer.make({ unavailable: "no WebGL" })
      const page = element("div")
      yield* BrowserHost.mountEffect(App, {}, page).pipe(
        Effect.provideService(ThreeRenderer.RendererFactory, renderer.factory),
      )
      yield* settle
      assert.include(page.textContent, "Drawing with nothing: no WebGL")
    }).pipe(Effect.scoped),
  )

  it.effect("fails the page component when the scene crashes", () =>
    Effect.gen(function* () {
      const renderer = TestThreeRenderer.make()

      const Fragile = Three.component({
        name: "Fragile",
        props: Schema.Struct({ crash: Schema.Boolean }),
        model: Schema.Null,
        message: Schema.Never,
      }).make({
        init: () => null,
        update: (model) => model,
        view: (h) => {
          if (h.props.crash) {
            throw new Error("the scene broke")
          }

          return h.group()
        },
      })

      const FragileCanvas = ThreeCanvas.make("FragileCanvas", Fragile)

      const Page = Html.component({
        name: "Page",
        model: Schema.Boolean,
        message: Schema.Boolean,
      }).make({
        init: () => false,
        update: (_, crash) => crash,
        view: (h, crash) => ThreeCanvas.view(h, FragileCanvas, { props: { crash } }),
      })

      const root = yield* BrowserHost.mountEffect(Page, {}, element("div")).pipe(
        Effect.provideService(ThreeRenderer.RendererFactory, renderer.factory),
      )

      yield* settle
      assert.strictEqual(root.model(), false)
      renderer.runtime()
      root.send(true)
      yield* settle
      assert.isUndefined(root.model())
    }).pipe(Effect.scoped),
  )
})

describe("ThreeHost.mountEffect", () => {
  it.effect("mounts a three.js app on a canvas and draws it", () =>
    Effect.gen(function* () {
      const renderer = TestThreeRenderer.make()
      const emitted: Array<unknown> = []

      const root = yield* ThreeHost.mountEffect(Spinners, { count: 2, speed: 1 }, element("canvas"), {
        onEmit: (event) => emitted.push(event),
      }).pipe(Effect.provideService(ThreeRenderer.RendererFactory, renderer.factory))

      yield* settle
      const { scene } = renderer.runtime()
      assert.strictEqual(meshes(scene).length, 2)
      assert.isAbove(renderer.draws(), 0)

      root.setProps({ count: 3, speed: 1 })
      yield* settle
      assert.strictEqual(meshes(scene).length, 3)

      ThreePlay.make(renderer.runtime()).click("cube-2")
      assert.deepStrictEqual(emitted, [SpinnersEvents.Picked({ id: 2 })])
    }).pipe(Effect.scoped),
  )

  it.effect("fails with RendererUnavailable when the renderer can't start", () =>
    Effect.gen(function* () {
      const renderer = TestThreeRenderer.make({ unavailable: "no adapter" })

      const error = yield* ThreeHost.mountEffect(Spinners, { count: 1, speed: 1 }, element("canvas"), {
        renderer: "webgpu",
      }).pipe(Effect.provideService(ThreeRenderer.RendererFactory, renderer.factory), Effect.flip)

      assert.strictEqual(error._tag, "RendererUnavailable")
      assert.strictEqual(error.renderer, "webgpu")
      assert.strictEqual(error.reason, "no adapter")
    }).pipe(Effect.scoped),
  )
})
