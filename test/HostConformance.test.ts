/**
 * How the host follows what the renderer asks of it: the tree, props, attach,
 * ownership and the end of a flush. Each test drives a `Stage` component
 * through views given as steps, and checks the three.js objects.
 */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import * as THREE from "three"

import { assert, describe, it } from "@effect/vitest"

import * as Three from "../src/Three.ts"
import * as ThreeTest from "../src/testing/ThreeTest.ts"

type Step = (h: Three.H<number>) => View.Content<number>

/** A component whose Model is the index of the step its view renders. */
const stage = (steps: ReadonlyArray<Step>) =>
  Three.component({
    name: "Stage",
    model: Schema.Finite,
    message: Schema.Finite,
  }).make({
    init: () => 0,
    update: (_, step) => step,
    view: (h, step) => steps[step]!(h),
  })

const setup = Effect.fnUntraced(function* (steps: ReadonlyArray<Step>) {
  const { root, runtime, settle } = yield* ThreeTest.mount(stage(steps), {})
  const { scene, threeHost } = runtime

  const go = (step: number) =>
    Effect.andThen(
      Effect.sync(() => root.send(step)),
      settle,
    )

  const top = () => scene.children[0]!
  const names = (object: THREE.Object3D) => object.children.map((child) => child.name)

  return {
    scene,
    threeHost,
    go,
    top,
    names,
    invalidations: () => threeHost.stats().invalidated,
  }
})

const onDispose = (object: { addEventListener: (...args: any) => void }) => {
  const seen = { disposed: false }
  object.addEventListener("dispose", () => {
    seen.disposed = true
  })

  return seen
}

const group = (h: Three.H<number>, name: string) => h.group.key(name).set({ name })

describe("host conformance", () => {
  describe("tree", () => {
    it.effect("follows keyed inserts, moves and removals, keeping each object", () =>
      Effect.gen(function* () {
        const { go, names, top } = yield* setup([
          (h) => h.group(group(h, "a"), group(h, "b"), group(h, "c")),
          (h) => h.group(group(h, "c"), group(h, "a"), group(h, "b")),
          (h) => h.group(group(h, "a"), group(h, "x"), group(h, "b")),
          (h) => h.group(group(h, "b")),
        ])

        assert.deepStrictEqual(names(top()), ["a", "b", "c"])
        const [first, second, third] = top().children
        yield* go(1)
        assert.deepStrictEqual(names(top()), ["c", "a", "b"])
        assert.deepStrictEqual(top().children, [third, first, second])
        yield* go(2)
        assert.deepStrictEqual(names(top()), ["a", "x", "b"])
        assert.strictEqual(top().children[0], first)
        assert.strictEqual(top().children[2], second)
        assert.isNull(third!.parent)
        yield* go(3)
        assert.deepStrictEqual(top().children, [second])
      }).pipe(Effect.scoped),
    )

    it.effect("keeps a node moved within one flush, and its owned children", () =>
      Effect.gen(function* () {
        const mesh = (h: Three.H<number>, name: string) => h.mesh.key(name).set({ name }).children(h.meshBasicMaterial)

        const { go, names, top } = yield* setup([
          (h) => h.group(mesh(h, "a"), mesh(h, "b")),
          (h) => h.group(mesh(h, "b"), mesh(h, "a")),
        ])

        // SAFETY: first child of `h.group(mesh(...), ...)` is a `THREE.Mesh`.
        const first = top().children[0] as THREE.Mesh
        // SAFETY: `mesh` attaches a single `MeshBasicMaterial`.
        const material = onDispose(first.material as THREE.Material)
        yield* go(1)
        assert.deepStrictEqual(names(top()), ["b", "a"])
        assert.strictEqual(top().children[1], first)
        assert.isFalse(material.disposed)
      }).pipe(Effect.scoped),
    )

    it.effect("preserves a bound child's Model when unplaced and recreates its scene node on re-place", () =>
      Effect.gen(function* () {
        const Child = Three.component({
          name: "Child",
          model: Schema.Finite,
          message: Schema.Literals(["Bump"]),
        }).make({
          init: () => 0,
          update: ($) => $.model + 1,
          view: (h, model) =>
            h.mesh
              .set({ name: `kept-${model}` })
              .on("click", "Bump")
              .children(h.boxGeometry, h.meshBasicMaterial),
        })

        const Parent = Three.component({
          name: "Parent",
          model: Schema.Boolean,
          message: Schema.Boolean,
          children: () => ({ kept: Component.child(Child, { key: "c" }) }),
        }).make({
          init: () => true,
          update: (_$, message) => message,
          view: (h, show) => h.group(show && h.children.kept()),
        })

        const app = yield* ThreeTest.mount(Parent, {})

        const top = () => {
          // SAFETY: `Parent` renders `h.group(...)` at the scene root.
          return app.runtime.scene.children[0] as THREE.Group
        }

        // SAFETY: `Child` renders `h.mesh(...)`.
        const first = top().children[0] as THREE.Mesh
        assert.strictEqual(first.name, "kept-0")
        // SAFETY: `Child` attaches a single `MeshBasicMaterial`.
        const material = onDispose(first.material as THREE.Material)

        app.play.click("kept-0")
        yield* app.settle
        // SAFETY: `Child` renders `h.mesh(...)`.
        assert.strictEqual((top().children[0] as THREE.Mesh).name, "kept-1")

        app.root.send(false)
        yield* app.settle
        assert.deepStrictEqual(top().children, [])
        assert.isTrue(material.disposed)

        app.root.send(true)
        yield* app.settle
        // SAFETY: `Child` re-mounts `h.mesh(...)`.
        const restored = top().children[0] as THREE.Mesh
        assert.strictEqual(restored.name, "kept-1")
      }).pipe(Effect.scoped),
    )
  })

  describe("props", () => {
    it.effect("restores what a prop's target held once the prop goes away", () =>
      Effect.gen(function* () {
        const { go, top } = yield* setup([
          (h) =>
            h.group(
              h.mesh
                .set({ position: [1, 2, 3], scale: 2, visible: false })
                .children(h.meshStandardMaterial.set({ color: "red" })),
            ),
          (h) => h.group(h.mesh.children(h.meshStandardMaterial)),
        ])

        // SAFETY: step renders `h.group(h.mesh(...))`.
        const mesh = top().children[0] as THREE.Mesh
        assert.deepStrictEqual(mesh.position.toArray(), [1, 2, 3])
        assert.deepStrictEqual(mesh.scale.toArray(), [2, 2, 2])
        assert.isFalse(mesh.visible)
        yield* go(1)
        assert.strictEqual(top().children[0], mesh)
        assert.deepStrictEqual(mesh.position.toArray(), [0, 0, 0])
        assert.deepStrictEqual(mesh.scale.toArray(), [1, 1, 1])
        assert.isTrue(mesh.visible)
        // SAFETY: step attaches a single `MeshStandardMaterial`.
        const material = mesh.material as THREE.MeshStandardMaterial
        assert.strictEqual(material.color.getHexString(), "ffffff")
      }).pipe(Effect.scoped),
    )

    it.effect("skips values identical to the last ones, fresh arrays included", () =>
      Effect.gen(function* () {
        const view: Step = (h) => h.group(h.mesh.set({ position: [1, 2, 3], visible: true }))
        const { go, threeHost } = yield* setup([view, view])
        const before = threeHost.stats()
        yield* go(1)
        const after = threeHost.stats()
        assert.isAbove(after.setProp, before.setProp)
        assert.strictEqual(after.applied, before.applied)
      }).pipe(Effect.scoped),
    )
  })

  describe("constructor arguments", () => {
    it.effect("constructs with the args the renderer passes at creation", () =>
      Effect.gen(function* () {
        const { threeHost, top } = yield* setup([
          (h) =>
            h.group(
              h.instancedMesh
                .set({ name: "many" })
                .args(undefined, undefined, 5)
                .children(h.boxGeometry.args(2, 3, 4), h.meshBasicMaterial),
            ),
        ])

        // An InstancedMesh sizes its instance buffer only in its constructor.
        // SAFETY: step renders `h.group(h.instancedMesh(...))`.
        const mesh = top().children[0] as THREE.InstancedMesh
        assert.strictEqual(mesh.count, 5)
        assert.strictEqual(mesh.instanceMatrix.count, 5)
        assert.instanceOf(mesh.geometry, THREE.BoxGeometry)
        assert.deepStrictEqual(mesh.geometry.parameters, {
          width: 2,
          height: 3,
          depth: 4,
          widthSegments: 1,
          heightSegments: 1,
          depthSegments: 1,
        })
        // The args reach `setProp` again after creation and are skipped; only
        // the mesh's name is applied.
        assert.strictEqual(threeHost.stats().applied, 1)
      }).pipe(Effect.scoped),
    )

    it.effect("copies new args into a geometry, keeping the object", () =>
      Effect.gen(function* () {
        const { go, top } = yield* setup([
          (h) => h.group(h.mesh(h.boxGeometry.args(1, 1, 1))),
          (h) => h.group(h.mesh(h.boxGeometry.args(2, 3, 4))),
        ])

        // SAFETY: step renders `h.group(h.mesh(...))`.
        const mesh = top().children[0] as THREE.Mesh
        assert.instanceOf(mesh.geometry, THREE.BoxGeometry)
        const geometry = mesh.geometry
        assert.strictEqual(geometry.parameters.width, 1)
        yield* go(1)
        assert.strictEqual(mesh.geometry, geometry)
        assert.strictEqual(geometry.parameters.width, 2)
        geometry.computeBoundingBox()
        assert.deepStrictEqual(geometry.boundingBox!.max.toArray(), [1, 1.5, 2])
      }).pipe(Effect.scoped),
    )
  })

  describe("attach", () => {
    it.effect("assigns material and geometry children and restores the defaults", () =>
      Effect.gen(function* () {
        const { go, top } = yield* setup([
          (h) => h.group(h.mesh(h.sphereGeometry, h.meshStandardMaterial.set({ color: "red" }))),
          (h) => h.group(h.mesh),
        ])

        // SAFETY: step renders `h.group(h.mesh(...))`.
        const mesh = top().children[0] as THREE.Mesh
        assert.instanceOf(mesh.geometry, THREE.SphereGeometry)
        assert.instanceOf(mesh.material, THREE.MeshStandardMaterial)
        const geometry = onDispose(mesh.geometry)
        const material = onDispose(mesh.material)
        yield* go(1)
        assert.strictEqual(top().children[0], mesh)
        assert.notInstanceOf(mesh.geometry, THREE.SphereGeometry)
        assert.instanceOf(mesh.material, THREE.MeshBasicMaterial)
        assert.isTrue(geometry.disposed)
        assert.isTrue(material.disposed)
      }).pipe(Effect.scoped),
    )

    it.effect("assigns a child to the path given with attach instead of adding it", () =>
      Effect.gen(function* () {
        const { go, top } = yield* setup([
          (h) => h.group(h.mesh(h.perspectiveCamera.attach("userData.camera"))),
          (h) => h.group(h.mesh),
        ])

        // SAFETY: step renders `h.group(h.mesh(...))`.
        const mesh = top().children[0] as THREE.Mesh
        assert.deepStrictEqual(mesh.children, [])
        assert.instanceOf(mesh.userData["camera"], THREE.PerspectiveCamera)
        yield* go(1)
        assert.isUndefined(mesh.userData["camera"])
      }).pipe(Effect.scoped),
    )

    it.effect("lets an attached child win over the parent's prop of the same name", () =>
      Effect.gen(function* () {
        const shared = new THREE.MeshBasicMaterial({ color: "blue" })
        const sharedDisposed = onDispose(shared)

        const { go, top } = yield* setup([
          (h) => h.group(h.mesh.set({ material: shared }).children(h.meshStandardMaterial)),
          (h) => h.group(h.mesh.set({ material: shared })),
          (h) => h.group(),
        ])

        // SAFETY: step renders `h.group(h.mesh(...))`.
        const mesh = top().children[0] as THREE.Mesh
        const currentMaterial = () => mesh.material
        assert.instanceOf(currentMaterial(), THREE.MeshStandardMaterial)
        yield* go(1)
        assert.strictEqual(currentMaterial(), shared)
        yield* go(2)
        assert.isFalse(sharedDisposed.disposed)
      }).pipe(Effect.scoped),
    )
  })

  describe("ownership", () => {
    it.effect("disposes what it constructed, never what came in as a prop", () =>
      Effect.gen(function* () {
        const external = new THREE.BoxGeometry()
        const externalDisposed = onDispose(external)

        const { go, threeHost, top } = yield* setup([
          (h) => h.group(h.mesh.set({ geometry: external }).children(h.meshBasicMaterial)),
          (h) => h.group(),
        ])

        // SAFETY: step renders `h.group(h.mesh(...))`.
        const mesh = top().children[0] as THREE.Mesh
        // SAFETY: child attaches a single `MeshBasicMaterial`.
        const material = onDispose(mesh.material as THREE.Material)
        yield* go(1)
        assert.isTrue(material.disposed)
        assert.isFalse(externalDisposed.disposed)
        assert.isAbove(threeHost.stats().disposed, 0)
      }).pipe(Effect.scoped),
    )

    it.effect("disposes everything it still owns when its Layer closes", () =>
      Effect.gen(function* () {
        const seen = yield* setup([(h) => h.group(h.mesh(h.boxGeometry, h.meshBasicMaterial))]).pipe(
          Effect.map(({ top }) => {
            // SAFETY: step renders `h.group(h.mesh(...))`.
            const mesh = top().children[0] as THREE.Mesh

            return {
              geometry: onDispose(mesh.geometry),
              // SAFETY: child attaches a single `MeshBasicMaterial`.
              material: onDispose(mesh.material as THREE.Material),
            }
          }),
          Effect.scoped,
        )

        assert.isTrue(seen.geometry.disposed)
        assert.isTrue(seen.material.disposed)
      }),
    )
  })

  describe("commit", () => {
    it.effect("invalidates once per flush that changed the scene, and not otherwise", () =>
      Effect.gen(function* () {
        const still: Step = (h) => h.group(h.mesh.set({ position: [1, 0, 0] }))

        const { go, invalidations } = yield* setup([
          still,
          still,
          (h) => h.group(h.mesh.set({ position: [2, 0, 0], scale: 3, visible: false })),
        ])

        const start = invalidations()
        assert.isAbove(start, 0)
        yield* go(1)
        assert.strictEqual(invalidations(), start)
        yield* go(2)
        assert.strictEqual(invalidations(), start + 1)
      }).pipe(Effect.scoped),
    )
  })
})
