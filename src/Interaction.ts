/**
 * Pointer input on a scene: raycasting, hover, capture, wall occlusion,
 * plane-intersection drag helpers, and clicks. Uses no DOM.
 */
import * as Context from "effect/Context"
import * as THREE from "three"

import * as FrameLoop from "./FrameLoop.ts"
import type * as Three from "./Three.ts"
import type * as ThreeHost from "./ThreeHost.ts"
import type * as Viewport from "./Viewport.ts"

export type InputType =
  | "pointerdown"
  | "pointerup"
  | "pointercancel"
  | "pointermove"
  | "pointerleave"
  | "click"
  | "dblclick"
  | "contextmenu"
  | "wheel"

export type MissedEvent = "click" | "pointerdown" | "wheel"

/** Controls how captured pointer moves raycast while dragging. */
export type CaptureRaycastMode = "all" | "target" | "ray-only"

/** A pointer event, from wherever it came. Absent fields take neutral values. */
export interface PointerInput {
  readonly type: InputType
  /** Where the pointer is, in normalized device coordinates. */
  readonly ndc?: Three.Vec2 | undefined
  /** Or the ray itself, for XR controllers. It wins over `ndc`. */
  readonly ray?: Three.Ray | undefined
  readonly pointerId?: number | undefined
  readonly pointerType?: Three.PointerType | undefined
  readonly button?: number | undefined
  readonly buttons?: number | undefined
  readonly shift?: boolean | undefined
  readonly ctrl?: boolean | undefined
  readonly alt?: boolean | undefined
  readonly meta?: boolean | undefined
  readonly deltaX?: number | undefined
  readonly deltaY?: number | undefined
  readonly deltaZ?: number | undefined
  readonly movementX?: number | undefined
  readonly movementY?: number | undefined
  readonly pointerLocked?: boolean | undefined
  /** Cancels the platform's default, for handlers with `preventDefault`. */
  readonly prevent?: (() => void) | undefined
}

export interface Options {
  /** How far, in CSS pixels, a press may move and still click. 8 by default. */
  readonly clickDistance?: number | undefined
  /** Skip meshes with `visible === false` or an invisible ancestor. `true` by default. */
  readonly skipInvisible?: boolean | undefined
  /** Optional non-interactive occluders (e.g. apartment walls) that block rays behind them. */
  readonly occluders?: (() => ReadonlyArray<THREE.Object3D>) | undefined
  /** Enables `raycaster.firstHitOnly` (for `three-mesh-bvh`). Defaults to `true` when `filter` is unset. */
  readonly firstHitOnly?: boolean | undefined
  /** Optional raycaster near/far reach bounds. */
  readonly near?: number | undefined
  readonly far?: number | undefined
  /** Optional raycaster layer bitmask. */
  readonly layersMask?: number | undefined
  /** Controls raycast work during pointer capture (`"ray-only"` avoids scene casts during drags). */
  readonly captureRaycastMode?: CaptureRaycastMode | undefined
  /** Narrows the hits, nearest first, before the nearest one decides. */
  readonly filter?: ((hits: ReadonlyArray<THREE.Intersection>) => ReadonlyArray<THREE.Intersection>) | undefined
}

/** The object the nearest hit decides on, and the hit. */
export interface Pick {
  readonly object: THREE.Object3D
  readonly intersection: THREE.Intersection
}

export interface InteractionApi {
  /** Handles `input`. Returns whether an element got it. */
  readonly input: (input: PointerInput) => boolean
  /** Runs coalesced moves now instead of in the next frame. */
  readonly flush: () => void
  /** The nearest hit at a position, without firing anything. */
  readonly pick: (input: PointerInput) => Pick | undefined
  /** Calls `listener` for each missed `click` (or specified event) no element got. */
  readonly onMissed: (
    listener: (info: Three.PointerInfo) => void,
    options?: { readonly event?: MissedEvent | undefined },
  ) => () => void
  /** Programmatically releases a captured pointer, optionally firing `pointercancel`. */
  readonly releaseCapture: (pointerId: number, options?: { readonly cancel?: boolean | undefined }) => void
  /** Releases all captures (e.g. on `window.blur`). */
  readonly releaseAllCaptures: (options?: { readonly cancel?: boolean | undefined }) => void
  /** Called by `ThreeHost` when an `Object3D` is detached/disposed so captures never go stale. */
  readonly onNodeDetached: (node: THREE.Object3D) => void
  readonly close: () => void
}

export class Interaction extends Context.Service<Interaction, InteractionApi>()("effect-ui-three/Interaction") {}

export interface MakeOptions extends Options {
  readonly scene: THREE.Scene
  readonly camera: () => THREE.Camera | undefined
  readonly events: ThreeHost.EventRegistry
  readonly loop: FrameLoop.FrameLoopApi
  readonly viewport: Viewport.ViewportApi
  readonly flushTransforms?: (() => void) | undefined
}

interface Press {
  readonly ndc: Three.Vec2 | undefined
  /** The element a click would go to when the pointer went down. */
  readonly target: THREE.Object3D | undefined
}

interface CastResult {
  readonly info: Three.PointerInfo
  readonly hit: THREE.Intersection | undefined
}

const vec3 = (vector: THREE.Vector3): Three.Vec3 => ({ x: vector.x, y: vector.y, z: vector.z })

/** Pure O(1) ray-plane intersection (`dot(normal, p) + constant = 0`) for 3D wall/floor dragging. */
export const intersectPlane = (ray: Three.Ray, normal: Three.Vec3, constant: number): Three.Vec3 | undefined => {
  const denom = normal.x * ray.direction.x + normal.y * ray.direction.y + normal.z * ray.direction.z

  if (Math.abs(denom) < 1e-8) {
    return undefined
  }

  const numer = -(normal.x * ray.origin.x + normal.y * ray.origin.y + normal.z * ray.origin.z + constant)
  const dist = numer / denom

  if (dist < 0) {
    return undefined
  }

  return {
    x: ray.origin.x + ray.direction.x * dist,
    y: ray.origin.y + ray.direction.y * dist,
    z: ray.origin.z + ray.direction.z * dist,
  }
}

const within = (object: THREE.Object3D, ancestor: THREE.Object3D): boolean => {
  for (let current: THREE.Object3D | null = object; current !== null; current = current.parent) {
    if (current === ancestor) {
      return true
    }
  }

  return false
}

const isTreeVisible = (object: THREE.Object3D): boolean => {
  for (let current: THREE.Object3D | null = object; current !== null; current = current.parent) {
    if (!current.visible) {
      return false
    }
  }

  return true
}

const hitOf = (hit: THREE.Intersection): Three.Hit => ({
  point: vec3(hit.point),
  distance: hit.distance,
  normal:
    hit.face === null || hit.face === undefined
      ? null
      : vec3(hit.face.normal.clone().transformDirection(hit.object.matrixWorld)),
  uv: hit.uv === undefined ? null : { x: hit.uv.x, y: hit.uv.y },
  faceIndex: hit.faceIndex ?? null,
  instanceId: hit.instanceId ?? null,
  object: hit.object.name,
})

/** Drops repeats of one hit, as when an object and its ancestor are both tested. */
const dedupe = (hits: ReadonlyArray<THREE.Intersection>): Array<THREE.Intersection> => {
  if (hits.length <= 1) {
    return [...hits]
  }

  const out: Array<THREE.Intersection> = []

  for (const hit of hits) {
    let duplicate = false

    for (const prev of out) {
      if (
        prev.object === hit.object &&
        prev.instanceId === hit.instanceId &&
        prev.faceIndex === hit.faceIndex &&
        prev.distance === hit.distance
      ) {
        duplicate = true
        break
      }
    }

    if (!duplicate) {
      out.push(hit)
    }
  }

  return out
}

export const make = (options: MakeOptions): InteractionApi => {
  const { camera, events, loop, scene, viewport } = options
  const clickDistance = options.clickDistance ?? 8
  const skipInvisible = options.skipInvisible ?? true
  const captureRaycastMode = options.captureRaycastMode ?? "all"

  const raycaster = new THREE.Raycaster()

  if (options.near !== undefined) {
    raycaster.near = options.near
  }

  if (options.far !== undefined) {
    raycaster.far = options.far
  }

  if (options.layersMask !== undefined) {
    raycaster.layers.mask = options.layersMask
  }

  const useFirstHitOnly = options.firstHitOnly ?? options.filter === undefined

  // SAFETY: `three-mesh-bvh` reads the optional `firstHitOnly` flag on `THREE.Raycaster`.
  const bvhRaycaster = raycaster as THREE.Raycaster & { firstHitOnly?: boolean }
  bvhRaycaster.firstHitOnly = useFirstHitOnly

  const ndcVector = new THREE.Vector2()
  const origin = new THREE.Vector3()
  const direction = new THREE.Vector3()

  const missedListeners: Record<MissedEvent, Set<{ readonly listener: (info: Three.PointerInfo) => void }>> = {
    click: new Set(),
    pointerdown: new Set(),
    wheel: new Set(),
  }

  const presses = new Map<number, Press>()
  const captured = new Map<number, THREE.Object3D>()
  const pendingMoves = new Map<number, PointerInput>()
  let hovered: ReadonlyArray<THREE.Object3D> = []
  let lastMove: PointerInput | undefined
  let lastInfo: Three.PointerInfo | undefined
  let movedThisFrame = false

  const hoverWanted = (): boolean => events.any("pointerenter") || events.any("pointerleave")

  const moveWanted = (): boolean =>
    events.any("pointermove") || hoverWanted() || captured.size > 0 || hovered.length > 0

  const buildRayAndInfo = (pointerInput: PointerInput): Three.PointerInfo | undefined => {
    const view = camera()

    if (pointerInput.ray !== undefined) {
      origin.set(pointerInput.ray.origin.x, pointerInput.ray.origin.y, pointerInput.ray.origin.z)
      direction
        .set(pointerInput.ray.direction.x, pointerInput.ray.direction.y, pointerInput.ray.direction.z)
        .normalize()
      raycaster.set(origin, direction)
    } else if (pointerInput.ndc !== undefined && view !== undefined) {
      raycaster.setFromCamera(ndcVector.set(pointerInput.ndc.x, pointerInput.ndc.y), view)
    } else {
      return undefined
    }

    const info: Three.PointerInfo = {
      pointerId: pointerInput.pointerId ?? 1,
      pointerType: pointerInput.pointerType ?? "",
      button: pointerInput.button ?? 0,
      buttons: pointerInput.buttons ?? 0,
      shift: pointerInput.shift ?? false,
      ctrl: pointerInput.ctrl ?? false,
      alt: pointerInput.alt ?? false,
      meta: pointerInput.meta ?? false,
      ndc: pointerInput.ndc ?? { x: 0, y: 0 },
      ray: {
        origin: vec3(raycaster.ray.origin),
        direction: vec3(raycaster.ray.direction),
      },
      movementX: pointerInput.movementX ?? 0,
      movementY: pointerInput.movementY ?? 0,
      pointerLocked: pointerInput.pointerLocked ?? false,
    }

    lastInfo = info

    return info
  }

  const updateWorldMatrices = (): void => {
    if (options.flushTransforms !== undefined) {
      options.flushTransforms()
    } else {
      scene.updateMatrixWorld()
    }
  }

  const cast = (pointerInput: PointerInput, targetOnly?: THREE.Object3D): CastResult | undefined => {
    const info = buildRayAndInfo(pointerInput)

    if (info === undefined) {
      return undefined
    }

    updateWorldMatrices()

    const objects = targetOnly !== undefined ? [targetOnly] : events.interactive()

    let hits: ReadonlyArray<THREE.Intersection> =
      objects.length === 0 ? [] : dedupe(raycaster.intersectObjects([...objects]))

    if (skipInvisible && hits.length > 0) {
      hits = hits.filter((item) => isTreeVisible(item.object))
    }

    if (options.filter !== undefined) {
      hits = options.filter(hits)
    }

    let nearest = hits[0]

    // Wall / solid-geometry occlusion: if a non-interactive occluder is strictly closer, block hit.
    if (nearest !== undefined && targetOnly === undefined && options.occluders !== undefined) {
      const occluderObjects = options.occluders()

      if (occluderObjects.length > 0) {
        const occluderHits = raycaster.intersectObjects([...occluderObjects])

        for (const occluderHit of occluderHits) {
          if (skipInvisible && !isTreeVisible(occluderHit.object)) {
            continue
          }

          if (occluderHit.distance < nearest.distance - 1e-4 && !within(occluderHit.object, nearest.object)) {
            nearest = undefined
          }

          break
        }
      }
    }

    return { info, hit: nearest }
  }

  /** The first object with a handler for `type` on the way up from the hit. */
  const targetOf = (hit: THREE.Intersection | undefined, type: Three.PointerEventName): THREE.Object3D | undefined => {
    for (let current: THREE.Object3D | null = hit?.object ?? null; current !== null; current = current.parent) {
      if (events.has(current, type)) {
        return current
      }
    }

    return undefined
  }

  const fire = (
    object: THREE.Object3D,
    type: Three.PointerEventName,
    payload: Three.PointerMovePayload | Three.PointerPayload | Three.WheelPayload,
    pointerInput: PointerInput,
  ): boolean => events.fire(object, type, payload, pointerInput.prevent)

  const emitMissed = (event: MissedEvent, info: Three.PointerInfo): void => {
    for (const entry of Array.from(missedListeners[event])) {
      entry.listener(info)
    }
  }

  const hover = (hit: THREE.Intersection | undefined, info: Three.PointerInfo, pointerInput: PointerInput): void => {
    const next: Array<THREE.Object3D> = []

    for (let current: THREE.Object3D | null = hit?.object ?? null; current !== null; current = current.parent) {
      if (events.has(current, "pointerenter") || events.has(current, "pointerleave")) {
        next.push(current)
      }
    }

    for (const object of hovered) {
      if (!next.includes(object)) {
        fire(object, "pointerleave", { ...info, hit: hit === undefined ? null : hitOf(hit) }, pointerInput)
      }
    }

    if (hit !== undefined) {
      const hitPayload = hitOf(hit)

      for (const object of next) {
        if (!hovered.includes(object)) {
          fire(object, "pointerenter", { ...info, hit: hitPayload }, pointerInput)
        }
      }
    }

    hovered = next
  }

  const move = (pointerInput: PointerInput): boolean => {
    const pointerId = pointerInput.pointerId ?? 1
    const holder = captured.get(pointerId)

    if (holder !== undefined && captureRaycastMode === "ray-only") {
      const info = buildRayAndInfo(pointerInput)

      if (info === undefined) {
        return false
      }

      fire(holder, "pointermove", { ...info, hit: null }, pointerInput)

      return true
    }

    const result = cast(pointerInput, holder !== undefined && captureRaycastMode === "target" ? holder : undefined)

    if (result === undefined) {
      return false
    }

    const { hit, info } = result

    if (holder === undefined || captureRaycastMode === "all") {
      hover(hit, info, pointerInput)
    }

    if (holder !== undefined) {
      fire(
        holder,
        "pointermove",
        {
          ...info,
          hit: hit !== undefined && within(hit.object, holder) ? hitOf(hit) : null,
        },
        pointerInput,
      )

      return true
    }

    if (hit === undefined) {
      return false
    }

    const target = targetOf(hit, "pointermove")

    if (target === undefined) {
      return false
    }

    return fire(target, "pointermove", { ...info, hit: hitOf(hit) }, pointerInput)
  }

  const flush = (): void => {
    movedThisFrame = false

    if (pendingMoves.size === 0) {
      return
    }

    const batch = Array.from(pendingMoves.values())
    pendingMoves.clear()

    for (const pending of batch) {
      move(pending)
    }
  }

  /** Multi-touch safe press lookup: deletes only the matching pointer's press. */
  const takePress = (pointerId: number): Press | undefined => {
    const exact = presses.get(pointerId)

    if (exact !== undefined) {
      presses.delete(pointerId)

      return exact
    }

    if (presses.size === 1) {
      const firstEntry = presses.entries().next().value

      if (firstEntry !== undefined) {
        presses.delete(firstEntry[0])

        return firstEntry[1]
      }
    }

    return undefined
  }

  const pixelsBetween = (first: Three.Vec2 | undefined, second: Three.Vec2 | undefined): number => {
    if (first === undefined || second === undefined) {
      return 0
    }

    const { height, width } = viewport.size()

    return Math.hypot(((first.x - second.x) * width) / 2, ((first.y - second.y) * height) / 2)
  }

  const discrete = (pointerInput: PointerInput, type: "dblclick" | "contextmenu" | "wheel"): boolean => {
    const result = cast(pointerInput)

    if (result === undefined) {
      return false
    }

    const target = targetOf(result.hit, type)

    if (target === undefined || result.hit === undefined) {
      if (type === "wheel") {
        emitMissed("wheel", result.info)
      }

      return false
    }

    const payload: Three.PointerPayload = { ...result.info, hit: hitOf(result.hit) }

    if (type === "wheel") {
      return fire(
        target,
        type,
        {
          ...payload,
          deltaX: pointerInput.deltaX ?? 0,
          deltaY: pointerInput.deltaY ?? 0,
          deltaZ: pointerInput.deltaZ ?? 0,
        },
        pointerInput,
      )
    }

    return fire(target, type, payload, pointerInput)
  }

  const releaseCapture = (pointerId: number, releaseOptions?: { readonly cancel?: boolean | undefined }): void => {
    const holder = captured.get(pointerId)

    if (holder === undefined) {
      return
    }

    captured.delete(pointerId)
    presses.delete(pointerId)
    pendingMoves.delete(pointerId)

    if (releaseOptions?.cancel === true && lastInfo !== undefined) {
      const synthetic: PointerInput = { type: "pointercancel", pointerId }
      const info: Three.PointerInfo = { ...lastInfo, pointerId }

      if (events.has(holder, "pointercancel")) {
        fire(holder, "pointercancel", { ...info, hit: null }, synthetic)
      }
    }
  }

  const releaseAllCaptures = (releaseOptions?: { readonly cancel?: boolean | undefined }): void => {
    for (const pointerId of Array.from(captured.keys())) {
      releaseCapture(pointerId, releaseOptions)
    }

    presses.clear()
    pendingMoves.clear()
  }

  const onNodeDetached = (node: THREE.Object3D): void => {
    for (const [pointerId, holder] of Array.from(captured.entries())) {
      if (within(holder, node)) {
        releaseCapture(pointerId, { cancel: true })
      }
    }

    if (hovered.some((item) => within(item, node))) {
      hovered = hovered.filter((item) => !within(item, node))
    }

    for (const [pointerId, press] of Array.from(presses.entries())) {
      if (press.target !== undefined && within(press.target, node)) {
        presses.delete(pointerId)
      }
    }
  }

  const handleInput = (pointerInput: PointerInput): boolean => {
    switch (pointerInput.type) {
      case "pointermove": {
        lastMove = pointerInput

        if (!moveWanted()) {
          return false
        }

        const pointerId = pointerInput.pointerId ?? 1

        if (captured.has(pointerId) || !movedThisFrame) {
          movedThisFrame = true
          loop.request()

          return move(pointerInput)
        }

        pendingMoves.set(pointerId, pointerInput)
        loop.request()

        return false
      }

      case "pointerdown": {
        flush()
        const result = cast(pointerInput)

        if (result === undefined) {
          return false
        }

        const { hit, info } = result
        presses.set(info.pointerId, {
          ndc: pointerInput.ndc,
          target: targetOf(hit, "click"),
        })
        const target = targetOf(hit, "pointerdown")

        if (target === undefined || hit === undefined) {
          emitMissed("pointerdown", info)

          return false
        }

        captured.set(info.pointerId, target)

        return fire(target, "pointerdown", { ...info, hit: hitOf(hit) }, pointerInput)
      }

      case "pointerup":
      case "pointercancel": {
        flush()
        const pointerId = pointerInput.pointerId ?? 1
        const holder = captured.get(pointerId)
        captured.delete(pointerId)
        const isCancel = pointerInput.type === "pointercancel"

        if (isCancel) {
          presses.delete(pointerId)
        }

        const result = cast(pointerInput)

        if (result === undefined) {
          return holder !== undefined
        }

        const { hit, info } = result

        if (holder !== undefined) {
          const eventName: "pointerup" | "pointercancel" =
            isCancel && events.has(holder, "pointercancel") ? "pointercancel" : "pointerup"

          fire(
            holder,
            eventName,
            {
              ...info,
              hit: hit !== undefined && within(hit.object, holder) ? hitOf(hit) : null,
            },
            pointerInput,
          )

          return true
        }

        if (isCancel || hit === undefined) {
          return false
        }

        const target = targetOf(hit, "pointerup")

        if (target === undefined) {
          return false
        }

        return fire(target, "pointerup", { ...info, hit: hitOf(hit) }, pointerInput)
      }

      case "click": {
        const press = takePress(pointerInput.pointerId ?? 1)
        const result = cast(pointerInput)

        if (result === undefined) {
          return false
        }

        const { hit, info } = result
        const target = targetOf(hit, "click")

        if (press !== undefined) {
          if (press.target !== target) {
            return false
          }

          if (pixelsBetween(press.ndc, pointerInput.ndc) > clickDistance) {
            return false
          }
        }

        if (target === undefined || hit === undefined) {
          emitMissed("click", info)

          return false
        }

        return fire(target, "click", { ...info, hit: hitOf(hit) }, pointerInput)
      }

      case "dblclick":
      case "contextmenu":
      case "wheel":
        return discrete(pointerInput, pointerInput.type)
      case "pointerleave": {
        pendingMoves.clear()
        lastMove = undefined

        if (hovered.length > 0 && lastInfo !== undefined) {
          hover(undefined, lastInfo, pointerInput)
        }

        return false
      }

      default:
        return false
    }
  }

  // Coalesced moves, and hover kept true while things move under the pointer.
  const removeStep = loop.add(
    () => {
      if (pendingMoves.size > 0) {
        flush()
      } else {
        movedThisFrame = false

        if (lastMove !== undefined && hoverWanted()) {
          const result = cast(lastMove)

          if (result !== undefined) {
            hover(result.hit, result.info, lastMove)
          }
        }
      }
    },
    { stage: FrameLoop.Input, invalidate: "never" },
  )

  return {
    input: handleInput,
    flush,
    pick(at) {
      const result = cast(at)

      if (result?.hit === undefined) {
        return undefined
      }

      return { object: result.hit.object, intersection: result.hit }
    },
    onMissed(listener, missedOptions) {
      const bucket = missedListeners[missedOptions?.event ?? "click"]
      const entry = { listener }
      bucket.add(entry)

      return () => {
        bucket.delete(entry)
      }
    },
    releaseCapture,
    releaseAllCaptures,
    onNodeDetached,
    close: removeStep,
  }
}
