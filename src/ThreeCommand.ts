/**
 * Imperative Commands on a mounted three.js tree: ref Commands (`measure`,
 * `project`, `projectPoint`, `projectMany`, `lookAt`, `invalidate`).
 */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Command from "effect/ui/Command"
import * as Component from "effect/ui/Component"
import * as Renderer from "effect/ui/Renderer"
import * as THREE from "three"

import * as Three from "./Three.ts"
import * as Viewport from "./Viewport.ts"

// ---------------------------------------------------------------------------
// results & schemas
// ---------------------------------------------------------------------------

export const Vec2Schema = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
})

export const Vec3Schema = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  z: Schema.Finite,
})

export const FoundSchema = Schema.Struct({
  found: Schema.Boolean,
})

export type Found = typeof FoundSchema.Type

export const BoundsSchema = Schema.Struct({
  min: Vec3Schema,
  max: Vec3Schema,
  center: Vec3Schema,
  size: Vec3Schema,
})

export type Bounds = typeof BoundsSchema.Type

export const ProjectionSchema = Schema.Struct({
  ndc: Vec2Schema,
  x: Schema.Finite,
  y: Schema.Finite,
  depth: Schema.Finite,
  visible: Schema.Boolean,
})

export type Projection = typeof ProjectionSchema.Type

const vec3 = (vector: THREE.Vector3): Three.Vec3 => ({ x: vector.x, y: vector.y, z: vector.z })

const isObject3D = (node: unknown): node is THREE.Object3D =>
  Predicate.isObject(node) && Predicate.hasProperty(node, "isObject3D") && node.isObject3D === true

const withNode = <N, A>(
  ref: Renderer.Ref<N>,
  run: (host: Three.ThreeApi, node: N) => Option.Option<A>,
): Effect.Effect<Option.Option<A>, never, Renderer.Refs | Three.Host> =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs
    const node = yield* refs.lookup(ref)

    if (Option.isNone(node)) {
      return Option.none()
    }

    const host = yield* Three.Host

    return run(host, node.value)
  })

const boundsOf = (host: Three.ThreeApi, object: THREE.Object3D): Bounds => {
  host.flushTransforms()
  const box = new THREE.Box3().setFromObject(object)
  const center = box.isEmpty() ? object.getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3())
  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3())

  return {
    min: vec3(box.isEmpty() ? center : box.min),
    max: vec3(box.isEmpty() ? center : box.max),
    center: vec3(center),
    size: vec3(size),
  }
}

const projectWorldPoint = (camera: THREE.Camera, size: Viewport.Size, point: Three.Vec3): Projection => {
  const inView = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(camera.matrixWorldInverse)
  const ndc = new THREE.Vector3(point.x, point.y, point.z).project(camera)

  return {
    ndc: { x: ndc.x, y: ndc.y },
    x: ((ndc.x + 1) / 2) * size.width,
    y: ((1 - ndc.y) / 2) * size.height,
    depth: -inView.z,
    visible: inView.z < 0 && Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 && Math.abs(ndc.z) <= 1,
  }
}

// ---------------------------------------------------------------------------
// definitions
// ---------------------------------------------------------------------------

/** The Command definition behind {@link measure}. */
export const Measure: Command.Factory<{ readonly ref: Renderer.Ref<any> }, Option.Option<Bounds>> = Command.make(
  "ThreeCommand.measure",
  { args: { ref: Renderer.Ref } },
  ({ ref }) => withNode(ref, (host, node) => (isObject3D(node) ? Option.some(boundsOf(host, node)) : Option.none())),
)

/** The Command definition behind {@link project}. */
export const Project: Command.Factory<{ readonly ref: Renderer.Ref<any> }, Option.Option<Projection>> = Command.make(
  "ThreeCommand.project",
  { args: { ref: Renderer.Ref } },
  ({ ref }) =>
    Effect.gen(function* () {
      const viewport = yield* Viewport.Viewport

      return yield* withNode(ref, (host, node) => {
        const camera = host.camera()

        if (!isObject3D(node) || camera === undefined) {
          return Option.none()
        }

        const { center } = boundsOf(host, node)
        camera.updateMatrixWorld()

        return Option.some(projectWorldPoint(camera, viewport.size(), center))
      })
    }),
)

/** Projects an arbitrary world point without needing a scene ref. */
export const ProjectPoint: Command.Factory<{ readonly point: Three.Vec3 }, Option.Option<Projection>> = Command.make(
  "ThreeCommand.projectPoint",
  { args: { point: Vec3Schema } },
  ({ point }) =>
    Effect.gen(function* () {
      const viewport = yield* Viewport.Viewport
      const host = yield* Three.Host
      const camera = host.camera()

      if (camera === undefined) {
        return Option.none()
      }

      camera.updateMatrixWorld()

      return Option.some(projectWorldPoint(camera, viewport.size(), point))
    }),
)

/** Projects a batch of world points in a single camera matrix pass. */
export const ProjectMany: Command.Factory<
  { readonly points: ReadonlyArray<Three.Vec3> },
  Array<Projection>
> = Command.make("ThreeCommand.projectMany", { args: { points: Schema.Array(Vec3Schema) } }, ({ points }) =>
  Effect.gen(function* () {
    const viewport = yield* Viewport.Viewport
    const host = yield* Three.Host
    const camera = host.camera()

    if (camera === undefined) {
      return []
    }

    camera.updateMatrixWorld()
    const size = viewport.size()

    return points.map((point) => projectWorldPoint(camera, size, point))
  }),
)

/** The Command definition behind {@link lookAt}. */
export const LookAt: Command.Factory<{ readonly ref: Renderer.Ref<any>; readonly target: Three.Vec3 }, Found> =
  Command.make("ThreeCommand.lookAt", { args: { ref: Renderer.Ref, target: Vec3Schema } }, ({ ref, target }) =>
    Effect.map(
      withNode(ref, (host, node) => {
        if (!isObject3D(node)) {
          return Option.none()
        }

        node.lookAt(target.x, target.y, target.z)
        host.invalidate()

        return Option.some(true)
      }),
      (done): Found => ({ found: Option.isSome(done) }),
    ),
  )

/** The Command definition behind {@link invalidate}. */
export const Invalidate = Command.make("ThreeCommand.invalidate", { args: {} }, () =>
  Effect.gen(function* () {
    const host = yield* Three.Host
    host.invalidate()

    return Component.noop
  }),
)

// ---------------------------------------------------------------------------
// commands
// ---------------------------------------------------------------------------

export const measure = <N extends THREE.Object3D, Msg>(
  ref: Renderer.Ref<N>,
  onResult: (bounds: Option.Option<Bounds>) => Msg,
) => Command.map(Measure.make({ ref }), onResult)

export const project = <N extends THREE.Object3D, Msg>(
  ref: Renderer.Ref<N>,
  onResult: (projection: Option.Option<Projection>) => Msg,
) => Command.map(Project.make({ ref }), onResult)

export const projectPoint = <Msg>(point: Three.Vec3, onResult: (projection: Option.Option<Projection>) => Msg) =>
  Command.map(ProjectPoint.make({ point }), onResult)

export const projectMany = <Msg>(
  points: ReadonlyArray<Three.Vec3>,
  onResult: (projections: ReadonlyArray<Projection>) => Msg,
) => Command.map(ProjectMany.make({ points }), onResult)

export const lookAt = <N extends THREE.Object3D, Msg>(
  ref: Renderer.Ref<N>,
  target: Three.Vec3,
  onResult: (result: Found) => Msg,
) => Command.map(LookAt.make({ ref, target }), onResult)

export const invalidate = () => Invalidate.make({})
