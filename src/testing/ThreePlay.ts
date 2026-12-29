/**
 * Pointer steps for tests, against a real raycast: find objects by name,
 * aim at the middle of their bounds, and send what a user's pointer would.
 */
import * as THREE from "three"

import type * as Interaction from "../Interaction.ts"
import type * as Three from "../Three.ts"
import type * as ThreeHost from "../ThreeHost.ts"

export interface ThreePlay {
  /** The object named `name`. */
  readonly find: (name: string) => THREE.Object3D
  /** All objects in the scene matching `predicate`. */
  readonly findAll: (predicate: (object: THREE.Object3D) => boolean) => ReadonlyArray<THREE.Object3D>
  /** World-space bounds of `name`. */
  readonly boundsOf: (name: string) => THREE.Box3
  /** Whether `name`'s center projects inside the active camera frustum. */
  readonly isInView: (name: string) => boolean
  /** Where the middle of `name`'s bounds is on screen. */
  readonly ndcOf: (name: string) => Three.Vec2
  /** Sends a pointer input as it is. Returns whether an element got it. */
  readonly pointer: (input: Interaction.PointerInput) => boolean
  /** Presses and releases over `name`, and clicks. */
  readonly click: (name: string, init?: Partial<Interaction.PointerInput>) => void
  /** Moves the pointer over `name`. */
  readonly hover: (name: string) => void
  /** Moves the pointer off the surface. */
  readonly leave: () => void
  /** Presses over `name`, moves to `to` and releases there. */
  readonly drag: (name: string, to: Three.Vec2) => void
  /** Presses over `name`, moves along `waypoints`, and releases at the last waypoint. */
  readonly dragPath: (name: string, waypoints: ReadonlyArray<Three.Vec2>) => void
  /** Sends a wheel event over `name`. */
  readonly wheel: (name: string, delta: { readonly x?: number; readonly y?: number; readonly z?: number }) => boolean
}

const within = (object: THREE.Object3D, ancestor: THREE.Object3D): boolean => {
  for (let current: THREE.Object3D | null = object; current !== null; current = current.parent) {
    if (current === ancestor) {
      return true
    }
  }

  return false
}

export const make = (runtime: ThreeHost.RuntimeApi): ThreePlay => {
  const { interaction, scene, threeHost } = runtime

  const find = (name: string): THREE.Object3D => {
    const object = scene.getObjectByName(name)

    if (object === undefined) {
      throw new Error(`ThreePlay: no object named "${name}"`)
    }

    return object
  }

  const findAll = (predicate: (object: THREE.Object3D) => boolean): ReadonlyArray<THREE.Object3D> => {
    const matches: Array<THREE.Object3D> = []
    scene.traverse((object) => {
      if (predicate(object)) {
        matches.push(object)
      }
    })

    return matches
  }

  const boundsOf = (name: string): THREE.Box3 => {
    const object = find(name)
    threeHost.service.flushTransforms()

    return new THREE.Box3().setFromObject(object)
  }

  const projectCenter = (name: string): THREE.Vector3 => {
    const object = find(name)
    const camera = threeHost.service.camera()

    if (camera === undefined) {
      throw new Error("ThreePlay: no camera")
    }

    threeHost.service.flushTransforms()
    camera.updateMatrixWorld()
    const box = new THREE.Box3().setFromObject(object)
    const center = box.isEmpty() ? object.getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3())

    return center.project(camera)
  }

  const ndcOf = (name: string): Three.Vec2 => {
    const projected = projectCenter(name)

    return { x: projected.x, y: projected.y }
  }

  const isInView = (name: string): boolean => {
    const projected = projectCenter(name)

    return Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1
  }

  const reach = (name: string, ndc: Three.Vec2): void => {
    const object = find(name)
    const pick = interaction.pick({ type: "pointermove", ndc })

    if (pick === undefined) {
      throw new Error(`ThreePlay: nothing interactive at "${name}"`)
    }

    if (!within(pick.object, object)) {
      const cover = pick.object.name === "" ? pick.object.type : pick.object.name
      throw new Error(`ThreePlay: "${name}" is covered by "${cover}"`)
    }
  }

  const pointer = (input: Interaction.PointerInput): boolean => interaction.input(input)

  return {
    find,
    findAll,
    boundsOf,
    isInView,
    ndcOf,
    pointer,
    click(name, init) {
      const ndc = ndcOf(name)
      reach(name, ndc)
      const base = { pointerType: "mouse" as const, ndc, ...init }
      pointer({ ...base, type: "pointerdown", buttons: 1 })
      pointer({ ...base, type: "pointerup" })

      if (!pointer({ ...base, type: "click" })) {
        throw new Error(`ThreePlay: nothing handles click on "${name}"`)
      }
    },
    hover(name) {
      const ndc = ndcOf(name)
      reach(name, ndc)
      pointer({ type: "pointermove", ndc, pointerType: "mouse" })
      interaction.flush()
    },
    leave() {
      pointer({ type: "pointerleave" })
    },
    drag(name, to) {
      const from = ndcOf(name)
      reach(name, from)
      pointer({ type: "pointerdown", ndc: from, buttons: 1 })
      pointer({ type: "pointermove", ndc: to, buttons: 1 })
      interaction.flush()
      pointer({ type: "pointerup", ndc: to })
    },
    dragPath(name, waypoints) {
      const from = ndcOf(name)
      reach(name, from)
      pointer({ type: "pointerdown", ndc: from, buttons: 1 })
      let last = from

      for (const next of waypoints) {
        pointer({ type: "pointermove", ndc: next, buttons: 1 })
        interaction.flush()
        last = next
      }

      pointer({ type: "pointerup", ndc: last })
    },
    wheel(name, delta) {
      const ndc = ndcOf(name)
      reach(name, ndc)

      return pointer({
        type: "wheel",
        ndc,
        deltaX: delta.x ?? 0,
        deltaY: delta.y ?? 0,
        deltaZ: delta.z ?? 0,
      })
    },
  }
}
