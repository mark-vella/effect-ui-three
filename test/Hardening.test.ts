/**
 * Prototype 1 Verification Suite: proves all P0/P1 engine fixes in the hardened
 * `mark-vella/effect-ui-three` fork on `effect@4.2.2`.
 */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as TestClock from "effect/testing/TestClock"
import * as TestAnimationFrames from "effect/ui/html/testing/TestAnimationFrames"
import * as THREE from "three"

import { assert, describe, it } from "@effect/vitest"

import * as AssetPool from "../src/AssetPool.ts"
import * as FrameLoop from "../src/FrameLoop.ts"
import * as GpuResource from "../src/GpuResource.ts"
import * as Interaction from "../src/Interaction.ts"
import * as Packs from "../src/Packs.ts"
import * as Three from "../src/Three.ts"
import * as ThreeHost from "../src/ThreeHost.ts"
import * as ThreeRenderer from "../src/ThreeRenderer.ts"
import * as Viewport from "../src/Viewport.ts"
import * as TestThreeRenderer from "../src/testing/TestThreeRenderer.ts"
import * as ThreeTest from "../src/testing/ThreeTest.ts"

describe("Prototype 1 — hardened @effect/ui-three core", () => {
  it("FrameLoop P0-2: on-demand settling step (invalidate: 'never') stays awake until settled, then sleeps", () => {
    const frames = TestAnimationFrames.make()
    const loop = FrameLoop.make({ mode: "on-demand", frames, maxDelta: 0.05 })
    let position = 0
    const target = 1
    let ticks = 0

    loop.add(
      (frame) => {
        ticks += 1
        position = Math.min(target, position + frame.delta * 10)

        if (position < target) {
          frame.invalidate()
        }
      },
      { invalidate: "never" },
    )

    // Should stay listening across multiple frames until position reaches target!
    for (let idx = 0; idx < 15; idx += 1) {
      if (!loop.stats().listening) {
        break
      }

      frames.fire(20)
    }

    assert.strictEqual(position, target)
    assert.isAtLeast(ticks, 5)
    assert.isFalse(loop.stats().listening)
    loop.close()
  })

  it("Interaction P0-3/P0-4: non-interactive wall blocks raycast, invisible objects skipped, detach cancels capture", () => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.set(0, 0, 5)
    camera.lookAt(0, 0, 0)

    // Non-interactive wall at z = 2
    const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 0.2), new THREE.MeshBasicMaterial())
    wall.name = "corridor-wall"
    wall.position.set(0, 0, 2)
    scene.add(wall)

    // Interactive cube behind wall at z = 0
    const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    cube.name = "living-cube"
    cube.position.set(0, 0, 0)
    scene.add(cube)

    const host = ThreeHost.makeHost({ scene, camera, catalogue: Three.core })
    const fired: Array<string> = []
    host.host.setEvents(
      cube,
      {
        click: () => "clicked",
        pointerdown: () => "down",
        pointercancel: () => "cancelled",
      },
      (type) => {
        fired.push(type)

        return true
      },
      {},
    )

    const loop = FrameLoop.make({ mode: "manual" })

    const interaction = Interaction.make({
      scene,
      camera: () => camera,
      events: host.events,
      loop,
      viewport: Viewport.make({ width: 800, height: 800 }),
      occluders: () => [wall],
    })

    host.setDetachedObserver(interaction.onNodeDetached)

    // 1. Blocked by opaque non-interactive wall
    assert.isUndefined(interaction.pick({ type: "pointermove", ndc: { x: 0, y: 0 } }))

    // 2. Hide wall -> cube becomes pickable
    wall.visible = false
    const hit = interaction.pick({ type: "pointermove", ndc: { x: 0, y: 0 } })
    assert.strictEqual(hit?.object, cube)

    // 3. Hide cube -> skipInvisible blocks pick
    cube.visible = false
    assert.isUndefined(interaction.pick({ type: "pointermove", ndc: { x: 0, y: 0 } }))
    cube.visible = true

    // 4. Capture pointer, then detach cube -> fires pointercancel cleanly
    assert.isTrue(interaction.input({ type: "pointerdown", ndc: { x: 0, y: 0 }, pointerId: 1 }))
    interaction.onNodeDetached(cube)
    assert.deepStrictEqual(fired, ["pointerdown", "pointercancel"])

    interaction.close()
    loop.close()
    GpuResource.disposeObjectTree(scene)
  })

  it("Interaction P1-2: pure intersectPlane computes exact O(1) wall-plane hit", () => {
    const point = Interaction.intersectPlane(
      { origin: { x: 1, y: 1.5, z: 3 }, direction: { x: -1, y: 0, z: 0 } },
      { x: 1, y: 0, z: 0 },
      0,
    )

    assert.deepStrictEqual(point, { x: 0, y: 1.5, z: 3 })
  })

  it("ThreeHost P0-6/P0-7/P1-2: assign(null), DirectionalLight.target auto-parent, shadow.camera projection, static freeze", () => {
    const scene = new THREE.Scene()
    const host = ThreeHost.makeHost({ scene, catalogue: Three.core })

    // 1. assign(null) on scene.background
    scene.background = new THREE.Color("#112233")
    host.host.setProp(scene, "background", null)
    assert.isNull(scene.background)

    // 2. DirectionalLight.target auto-parented & shadow.camera.left updates projection matrix
    // SAFETY: `createElement("directionalLight", {})` constructs `THREE.DirectionalLight`.
    const light = host.host.createElement("directionalLight", {}) as THREE.DirectionalLight
    host.host.insertBefore(scene, light, undefined)
    assert.strictEqual(light.target.parent, scene)

    const beforeProj = light.shadow.camera.projectionMatrix.elements[0]
    host.host.setProp(light, "shadow.camera.left", -12)
    host.host.setProp(light, "shadow.camera.right", 12)
    assert.notStrictEqual(light.shadow.camera.projectionMatrix.elements[0], beforeProj)

    // 3. Static freeze disables matrixAutoUpdate and flushes transforms on commit
    // SAFETY: `createElement("mesh", {})` constructs `THREE.Mesh`.
    const mesh = host.host.createElement("mesh", {}) as THREE.Mesh
    host.host.insertBefore(scene, mesh, undefined)
    host.host.setProp(mesh, "static", true)
    host.host.setProp(mesh, "position", [2, 3, 4])
    assert.isFalse(mesh.matrixAutoUpdate)
    assert.isFalse(mesh.matrixWorldAutoUpdate)
    host.host.commit?.()
    assert.deepStrictEqual(mesh.matrixWorld.elements.slice(12, 15), [2, 3, 4])

    // 4. Geometry args change disposes old VBO before copy
    // SAFETY: `createElement("boxGeometry", ...)` constructs `THREE.BoxGeometry`.
    const geom = host.host.createElement("boxGeometry", { args: [1, 1, 1] }) as THREE.BoxGeometry
    let disposedCount = 0
    geom.addEventListener("dispose", () => {
      disposedCount += 1
    })
    host.host.setProp(geom, "args", [2, 3, 4])
    assert.strictEqual(disposedCount, 1)

    host.disposeAll()
  })

  it("ThreeRenderer P1-4: shadowMode 'on-demand' yields 0 shadow updates during camera walk", () => {
    const testRenderer = TestThreeRenderer.make()
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
    scene.add(mesh)

    ThreeRenderer.applySettings(testRenderer.renderer, {
      shadowMode: "on-demand",
      shadowMapType: "pcf",
      toneMapping: "agx",
      exposure: 1.1,
    })

    const loop = FrameLoop.make({ mode: "always" })
    loop.add(
      () => {
        if (
          testRenderer.renderer.shadowMap.enabled &&
          testRenderer.renderer.shadowMap.autoUpdate === false &&
          loop.consumeShadowsDirty()
        ) {
          testRenderer.renderer.shadowMap.needsUpdate = true
        }

        testRenderer.renderer.render(scene, camera)
      },
      { stage: FrameLoop.Render, invalidate: "never" },
    )

    // First frame renders shadows
    loop.advance(0.016)
    assert.strictEqual(testRenderer.state().shadowUpdates, 1)
    assert.strictEqual(testRenderer.state().toneMapping, THREE.AgXToneMapping)
    assert.strictEqual(testRenderer.state().shadowType, THREE.PCFShadowMap)

    // 120 camera-walk frames with fixed sun -> 0 additional shadow updates!
    for (let idx = 0; idx < 120; idx += 1) {
      camera.position.z = 5 - idx * 0.01
      loop.advance(0.016)
    }

    assert.strictEqual(testRenderer.state().shadowUpdates, 1)

    // Explicit sun shift -> exactly 1 more shadow update!
    loop.invalidateShadows()
    loop.advance(0.016)
    assert.strictEqual(testRenderer.state().shadowUpdates, 2)

    loop.close()
    GpuResource.disposeObjectTree(scene)
  })

  it.effect("AssetPool (RcMap): 10-cycle seasonal branch swap leaks 0 geometries & textures", () =>
    Effect.gen(function* () {
      const testRenderer = TestThreeRenderer.make()
      const scene = new THREE.Scene()
      const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)

      const pool = yield* AssetPool.make({
        idleTimeToLive: Duration.seconds(5),
        lookup: (key) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const geometry = new THREE.BoxGeometry(1, 1, 1)
              const texture = new THREE.DataTexture(new Uint8Array([255, 200, 150, 255]), 1, 1)
              const material = new THREE.MeshStandardMaterial({ map: texture })
              const mesh = new THREE.Mesh(geometry, material)
              mesh.name = key

              return { mesh, geometry, material, texture }
            }),
            ({ geometry, material }) =>
              Effect.sync(() => {
                geometry.dispose()
                GpuResource.disposeMaterial(material)
              }),
          ),
      })

      const branches = ["summer", "winter", "christmas"] as const

      for (let cycle = 0; cycle < 10; cycle += 1) {
        for (const branch of branches) {
          const branchScope = yield* Scope.make()
          const shared = yield* pool.acquire("shared-corridor-wall").pipe(Scope.provide(branchScope))
          const prop = yield* pool.acquire(`branch-${branch}-prop`).pipe(Scope.provide(branchScope))
          scene.add(shared.mesh, prop.mesh)
          testRenderer.renderer.render(scene, camera)
          scene.remove(shared.mesh, prop.mesh)
          yield* Scope.close(branchScope, Exit.void)
        }
      }

      // Advance TestClock past idleTimeToLive so all idle RcMap entries dispose deterministically
      yield* TestClock.adjust(Duration.seconds(10))

      assert.strictEqual(testRenderer.state().memory.geometries, 0)
      assert.strictEqual(testRenderer.state().memory.textures, 0)
      assert.deepStrictEqual(pool.stats().activeKeys, [])
      assert.strictEqual(pool.stats().loads, pool.stats().disposals)
    }).pipe(Effect.scoped),
  )

  it.effect("Three.extend & Packs + FrameLoop.stepScoped (zero-fiber mount)", () =>
    Effect.gen(function* () {
      const HomeVocab = Three.extend(Three.Core, Packs.architecture)
      let ticks = 0

      const TickScoped = FrameLoop.stepScoped("TickScoped", { invalidate: "always" }, (node: THREE.Object3D) =>
        Effect.succeed((frame) => {
          ticks += 1
          node.rotation.y += frame.delta
        }),
      )

      const Scene = HomeVocab.component({
        name: "ScopedScene",
        model: Schema.Null,
        message: Schema.Never,
      }).make({
        init: () => null,
        update: (model) => model,
        view: (h) =>
          h.mesh.set({ name: "scoped-cube" }).onMount(TickScoped({})).children(h.boxGeometry, h.meshBasicMaterial),
      })

      const app = yield* ThreeTest.mount(Scene, {}, { vocabulary: HomeVocab })
      yield* app.advanceFrames(5, 16)
      assert.isAtLeast(ticks, 5)
      assert.isAbove(app.play.find("scoped-cube").rotation.y, 0)
    }).pipe(Effect.scoped),
  )
})
