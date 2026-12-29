/**
 * The three.js host for `effect/ui`.
 *
 * - `makeHost`: the `Renderer.Host` over a scene (Effect v4.2.2 compliant; `createContainer` removed).
 * - `layer`: the runtime around a scene without a renderer or the DOM.
 * - `layerFromRenderer`: `layer` drawing with a renderer (supports `autoRender: false` & `shadowMode: "on-demand"`).
 * - `layerFromCanvas`: `layerFromRenderer` on a `<canvas>` with `maxDpr` capping, zero-size guard,
 *   pointer-lock reticle/delta forwarding, single `AbortController` DOM listeners, and `window.blur` cleanup.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import type * as Scope from "effect/Scope"
import type * as AsyncResult from "effect/reactivity/AsyncResult"
import type * as Component from "effect/ui/Component"
import * as Renderer from "effect/ui/Renderer"
import type * as View from "effect/ui/View"
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription"
import * as THREE from "three"

import * as FrameLoop from "./FrameLoop.ts"
import * as Interaction from "./Interaction.ts"
import * as Three from "./Three.ts"
import * as ThreeRenderer from "./ThreeRenderer.ts"
import * as Viewport from "./Viewport.ts"

/** The node `createText` returns. The vocabulary allows no text, so it never shows. */
export class TextNode {
  readonly isTextNode = true
  text: string
  constructor(text: string) {
    this.text = text
  }
}

export type HostNode =
  | THREE.Object3D
  | THREE.Material
  | THREE.BufferGeometry
  | THREE.Texture
  | THREE.Fog
  | THREE.FogExp2
  | THREE.Plane
  | THREE.Skeleton
  | THREE.Color
  | TextNode

type Ctor = new (...args: ReadonlyArray<any>) => HostNode

export interface Stats {
  /** Objects constructed by `createElement`. */
  readonly created: number
  /** `setProp` calls received. */
  readonly setProp: number
  /** `setProp` calls that changed something, after skipping identical values. */
  readonly applied: number
  /** Owned objects disposed. */
  readonly disposed: number
  /** `invalidate` calls, at most one per flush. */
  readonly invalidated: number
}

export interface MakeOptions {
  readonly scene: THREE.Scene
  /** The camera used until an element calls `makeDefault`. */
  readonly camera?: THREE.Camera | undefined
  /** Called once at the end of a flush that changed the scene. */
  readonly invalidate?: (() => void) | undefined
  /** Called when a shadow-affecting prop or subtree changed. */
  readonly invalidateShadows?: (() => void) | undefined
  /** Called when the camera `camera()` returns changes, through `makeDefault`. */
  readonly onCameraChange?: ((camera: THREE.Camera | undefined) => void) | undefined
  /** Called when an Object3D is detached/disposed (wired to `Interaction.onNodeDetached`). */
  readonly onNodeDetached?: ((node: THREE.Object3D) => void) | undefined
  /**
   * The classes the host constructs, by tag: the catalogue of the vocabulary
   * the tree renders with, such as `Three.core`.
   */
  readonly catalogue: Three.Catalogue
}

/**
 * The pointer handlers elements declared, for whatever hit-tests the scene.
 * The host only keeps them; `Interaction` raycasts and decides who gets what.
 */
export interface EventRegistry {
  /** The objects with a pointer handler, to raycast against. */
  readonly interactive: () => ReadonlyArray<THREE.Object3D>
  /** Whether any object has a handler for `type`. */
  readonly any: (type: Three.PointerEventName) => boolean
  /** Whether `object` has a handler for `type`. */
  readonly has: (object: THREE.Object3D, type: Three.PointerEventName) => boolean
  /**
   * Gives `payload` to `object`'s handler for `type`, honouring its
   * `preventDefault` option through `prevent`. Returns whether it had one.
   */
  readonly fire: (
    object: THREE.Object3D,
    type: Three.PointerEventName,
    payload: unknown,
    prevent?: () => void,
  ) => boolean
}

export interface ThreeHost {
  readonly host: Renderer.Host<HostNode>
  readonly service: Three.ThreeApi
  readonly events: EventRegistry
  readonly stats: () => Stats
  /** Registers an additional `onNodeDetached` observer (used by `layer` to link `Interaction`). */
  readonly setDetachedObserver: (observer: ((node: THREE.Object3D) => void) | undefined) => void
  /** Disposes every owned object still alive. The Layer calls it when it closes. */
  readonly disposeAll: () => void
}

interface Attached {
  readonly parent: HostNode
  readonly path: string
  readonly target: Record<string, unknown>
  readonly key: string
  readonly isArray: boolean
  /** What the path held before this node, restored when it leaves. */
  previous: unknown
}

interface NodeState {
  readonly owned: boolean
  parent: HostNode | undefined
  readonly kids: Array<HostNode>
  /** The path given with the `attach` prop. */
  attach: string | undefined
  /** The path given with the `attachArray` prop. */
  attachArray: string | undefined
  /** Whether transform matrices are frozen (`static: true`). */
  isStatic: boolean
  /** Where this node is assigned on its parent, if it is. */
  attached: Attached | undefined
  /** On a parent: the child holding each path. */
  readonly holders: Map<string, HostNode>
  /** The last value applied per prop. */
  readonly last: Map<string, unknown>
  /** The value each prop's target had before the prop was first set. */
  readonly initial: Map<string, unknown>
}

const isTextNode = (node: HostNode): node is TextNode => "isTextNode" in node && node.isTextNode

const isObject3D = (node: HostNode): node is THREE.Object3D => "isObject3D" in node && node.isObject3D

const isMaterial = (node: HostNode): node is THREE.Material => "isMaterial" in node && node.isMaterial

const isGeometry = (node: HostNode): node is THREE.BufferGeometry => "isBufferGeometry" in node && node.isBufferGeometry

const isCamera = (node: HostNode): node is THREE.Camera =>
  Predicate.isObject(node) && Predicate.hasProperty(node, "isCamera") && node.isCamera === true

const isPerspectiveCamera = (node: THREE.Camera | undefined): node is THREE.PerspectiveCamera =>
  node !== undefined && Predicate.hasProperty(node, "isPerspectiveCamera") && node.isPerspectiveCamera === true

const isProjectionCamera = (node: object): node is THREE.PerspectiveCamera | THREE.OrthographicCamera =>
  Predicate.hasProperty(node, "isCamera") &&
  node.isCamera === true &&
  ((Predicate.hasProperty(node, "isPerspectiveCamera") && node.isPerspectiveCamera === true) ||
    (Predicate.hasProperty(node, "isOrthographicCamera") && node.isOrthographicCamera === true))

const isTargetLight = (node: HostNode): node is THREE.DirectionalLight | THREE.SpotLight =>
  isObject3D(node) &&
  ((Predicate.hasProperty(node, "isDirectionalLight") && node.isDirectionalLight === true) ||
    (Predicate.hasProperty(node, "isSpotLight") && node.isSpotLight === true))

const isSkinnedMesh = (node: HostNode): node is THREE.SkinnedMesh =>
  isObject3D(node) && Predicate.hasProperty(node, "isSkinnedMesh") && node.isSkinnedMesh === true

const isLightWithShadow = (node: HostNode): node is THREE.Light & { readonly shadow: THREE.LightShadow } =>
  isObject3D(node) &&
  Predicate.hasProperty(node, "isLight") &&
  node.isLight === true &&
  Predicate.hasProperty(node, "shadow") &&
  node.shadow !== undefined

const projectionKeys = new Set(["fov", "aspect", "near", "far", "zoom", "left", "right", "top", "bottom"])

const materialTextureSlotKeys = new Set([
  "map",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "displacementMap",
  "emissiveMap",
  "envMap",
  "gradientMap",
  "iridescenceMap",
  "iridescenceThicknessMap",
  "lightMap",
  "matcap",
  "metalnessMap",
  "normalMap",
  "roughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "specularColorMap",
  "specularIntensityMap",
  "thicknessMap",
  "transmissionMap",
  "anisotropyMap",
  "dispersionMap",
])

const transformKeys = new Set(["position", "rotation", "quaternion", "scale", "matrix", "up", "visible"])

const shadowAffectingKeys = new Set([
  "position",
  "rotation",
  "quaternion",
  "scale",
  "visible",
  "castShadow",
  "receiveShadow",
  "intensity",
  "shadow.bias",
  "shadow.normalBias",
  "shadow.radius",
  "shadow.mapSize",
  "shadow.camera.left",
  "shadow.camera.right",
  "shadow.camera.top",
  "shadow.camera.bottom",
  "shadow.camera.near",
  "shadow.camera.far",
])

const resolvePath = (
  root: object,
  path: string,
): { readonly target: Record<string, unknown>; readonly key: string } | undefined => {
  if (path.indexOf(".") === -1) {
    // SAFETY: Three.js scene objects allow dynamic string-keyed property traversal.
    return { target: root as Record<string, unknown>, key: path }
  }

  const parts = path.split(".")
  // SAFETY: Three.js scene objects allow dynamic string-keyed property traversal.
  let target = root as Record<string, unknown>

  for (let idx = 0; idx < parts.length - 1; idx += 1) {
    const segment = parts[idx]

    if (segment === undefined) {
      return undefined
    }

    const next = target[segment]

    if (next === null || typeof next !== "object") {
      return undefined
    }

    // SAFETY: `next` is a non-null object traversed along a dotted prop path.
    target = next as Record<string, unknown>
  }

  const lastKey = parts.at(-1)

  if (lastKey === undefined) {
    return undefined
  }

  return { target, key: lastKey }
}

const isUniformNode = (value: unknown): value is { isUniformNode: true; value: unknown } =>
  Predicate.isObject(value) && Predicate.hasProperty(value, "isUniformNode") && value.isUniformNode === true

/** Threlte's setter with null/undefined safety and TSL `UniformNode.value` support. */
const assign = (target: Record<string, unknown>, key: string, value: unknown): void => {
  // SAFETY: Three.js prop targets may expose dynamic `.set` / `.setScalar` / `.copy` methods.
  const current = target[key] as any

  if (value === null || value === undefined) {
    if (isUniformNode(current)) {
      current.value = value
    } else {
      target[key] = value
    }

    return
  }

  if (current !== null && typeof current === "object") {
    if (isUniformNode(current)) {
      if (current.value !== null && typeof current.value === "object") {
        assign(current, "value", value)
      } else {
        current.value = value
      }

      return
    }

    if (typeof value === "number" && typeof current.setScalar === "function" && current.isColor !== true) {
      current.setScalar(value)

      return
    }

    if (typeof current.set === "function") {
      if (Array.isArray(value)) {
        current.set(...value)
      } else if (
        typeof value === "object" &&
        typeof current.copy === "function" &&
        value.constructor === current.constructor
      ) {
        current.copy(value)
      } else {
        current.set(value)
      }

      return
    }
  }

  target[key] = value
}

const isThreeValueObject = (value: unknown): value is { clone(): unknown; equals?(other: unknown): boolean } => {
  if (!Predicate.isObject(value)) {
    return false
  }

  return (
    (Predicate.hasProperty(value, "isVector2") && value.isVector2 === true) ||
    (Predicate.hasProperty(value, "isVector3") && value.isVector3 === true) ||
    (Predicate.hasProperty(value, "isVector4") && value.isVector4 === true) ||
    (Predicate.hasProperty(value, "isEuler") && value.isEuler === true) ||
    (Predicate.hasProperty(value, "isQuaternion") && value.isQuaternion === true) ||
    (Predicate.hasProperty(value, "isColor") && value.isColor === true) ||
    (Predicate.hasProperty(value, "isMatrix3") && value.isMatrix3 === true) ||
    (Predicate.hasProperty(value, "isMatrix4") && value.isMatrix4 === true)
  )
}

/** Clones only small math value objects (never geometries/materials/textures, preventing GPU leaks!). */
const snapshot = (value: unknown): unknown => (isThreeValueObject(value) ? value.clone() : value)

/** Guards against Effect v4 `Equal.equals` deep-walking arbitrary Three.js scene/GPU objects. */
const sameValue = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true
  }

  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false
    }

    for (let idx = 0; idx < left.length; idx += 1) {
      if (left[idx] !== right[idx]) {
        return false
      }
    }

    return true
  }

  if (
    isThreeValueObject(left) &&
    isThreeValueObject(right) &&
    left.constructor === right.constructor &&
    typeof left.equals === "function"
  ) {
    return left.equals(right)
  }

  if (Equal.isEqual(left) && Equal.isEqual(right)) {
    return Equal.equals(left, right)
  }

  return false
}

const disposable = (node: HostNode): node is HostNode & { dispose(): void } =>
  Predicate.hasProperty(node, "dispose") && Predicate.isFunction(node.dispose)

interface EventEntry {
  readonly handlers: Readonly<Record<string, View.Handler<unknown, any>>>
  readonly options: Readonly<Record<string, View.EventOptions>>
  readonly dispatch: Renderer.Dispatch
}

export const makeHost = (options: MakeOptions): ThreeHost => {
  // SAFETY: `options.catalogue` maps tag names to Three.js class constructors.
  const catalogue = options.catalogue as Readonly<Record<string, Ctor>>
  const scene = options.scene
  const invalidate = options.invalidate ?? (() => {})
  const invalidateShadows = options.invalidateShadows ?? (() => {})
  let detachedObserver = options.onNodeDetached

  const states = new WeakMap<HostNode, NodeState>()

  const newState = (owned: boolean): NodeState => ({
    owned,
    parent: undefined,
    kids: [],
    attach: undefined,
    attachArray: undefined,
    isStatic: false,
    attached: undefined,
    holders: new Map(),
    last: new Map(),
    initial: new Map(),
  })

  /** Nodes the host didn't construct, such as the scene, get a state when first seen. */
  const stateOf = (node: HostNode): NodeState => {
    let state = states.get(node)

    if (state === undefined) {
      state = newState(false)
      states.set(node, state)
    }

    return state
  }

  /** Owned objects not yet disposed. */
  const live = new Set<HostNode>()
  const detached = new Set<HostNode>()
  const dirtyTransforms = new Set<THREE.Object3D>()
  let dirty = false
  let shadowDirty = false

  const events = new WeakMap<HostNode, EventEntry>()
  const interactive = new Set<THREE.Object3D>()
  let interactiveList: ReadonlyArray<THREE.Object3D> | undefined
  /** How many objects have a handler, per event. */
  const counts = new Map<string, number>()

  let defaultCamera: THREE.Camera | undefined

  let created = 0
  let setProps = 0
  let applied = 0
  let disposed = 0
  let invalidated = 0

  const updateFrozenObject = (object: THREE.Object3D): void => {
    const prevAuto = object.matrixAutoUpdate
    const prevWorldAuto = object.matrixWorldAutoUpdate
    object.matrixAutoUpdate = true
    object.matrixWorldAutoUpdate = true
    object.updateMatrix()
    object.updateMatrixWorld(true)
    object.matrixAutoUpdate = prevAuto
    object.matrixWorldAutoUpdate = prevWorldAuto
  }

  const flushTransforms = (): void => {
    if (dirtyTransforms.size > 0) {
      for (const object of dirtyTransforms) {
        updateFrozenObject(object)
      }

      dirtyTransforms.clear()
    }

    scene.updateMatrixWorld()
  }

  // -------------------------------------------------------------------------
  // attach
  // -------------------------------------------------------------------------

  const attachPathOf = (node: HostNode, state: NodeState): string | undefined => {
    if (state.attach !== undefined) {
      return state.attach
    }

    if (isMaterial(node)) {
      return "material"
    }

    return isGeometry(node) ? "geometry" : undefined
  }

  const attachThree = (parent: HostNode, node: HostNode): void => {
    if (isTextNode(node)) {
      return
    }

    const state = stateOf(node)

    if (state.attachArray !== undefined) {
      const resolved = resolvePath(parent, state.attachArray)

      if (resolved === undefined) {
        return
      }

      const existing = resolved.target[resolved.key]
      const list = Array.isArray(existing) ? existing : []

      if (!Array.isArray(existing)) {
        resolved.target[resolved.key] = list
      }

      list.push(node)
      state.attached = {
        parent,
        path: state.attachArray,
        target: resolved.target,
        key: resolved.key,
        isArray: true,
        previous: undefined,
      }

      return
    }

    const path = attachPathOf(node, state)

    if (path !== undefined) {
      const resolved = resolvePath(parent, path)

      if (resolved === undefined) {
        return
      }

      const parentState = stateOf(parent)

      if (!parentState.initial.has(path)) {
        parentState.initial.set(path, snapshot(resolved.target[resolved.key]))
      }

      const previous = resolved.target[resolved.key]
      state.attached = {
        parent,
        path,
        target: resolved.target,
        key: resolved.key,
        isArray: false,
        previous,
      }
      parentState.holders.set(path, node)
      resolved.target[resolved.key] = node

      if (isMaterial(parent) && materialTextureSlotKeys.has(resolved.key) && Boolean(previous) !== Boolean(node)) {
        parent.needsUpdate = true
      }

      return
    }

    if (!isObject3D(node) || !isObject3D(parent)) {
      return
    }

    if (node.parent !== null) {
      node.parent.remove(node)
    }

    const siblings = stateOf(parent).kids
    let index = parent.children.length

    for (let idx = siblings.indexOf(node) + 1; idx < siblings.length; idx += 1) {
      const sibling = siblings[idx]

      if (sibling !== undefined && isObject3D(sibling) && sibling.parent === parent) {
        index = parent.children.indexOf(sibling)
        break
      }
    }

    parent.children.splice(index, 0, node)
    node.parent = parent
    node.dispatchEvent({ type: "added" })
    parent.dispatchEvent({ type: "childadded", child: node })

    if (isTargetLight(node) && node.target.parent === null) {
      parent.add(node.target)
    }

    if (state.isStatic) {
      dirtyTransforms.add(node)
    }

    shadowDirty = true
  }

  const detachThree = (node: HostNode): void => {
    const state = states.get(node)
    const attached = state?.attached

    if (state !== undefined && attached !== undefined) {
      const { isArray, key, parent, path, previous, target } = attached

      if (isArray) {
        const list = target[key]

        if (Array.isArray(list)) {
          const idx = list.indexOf(node)

          if (idx !== -1) {
            list.splice(idx, 1)
          }
        }

        state.attached = undefined

        return
      }

      if (target[key] === node) {
        target[key] = previous

        if (isMaterial(parent) && materialTextureSlotKeys.has(key) && Boolean(previous) !== Boolean(node)) {
          parent.needsUpdate = true
        }
      } else {
        const holder = stateOf(parent).holders.get(path)
        const holding = holder === undefined ? undefined : states.get(holder)?.attached

        if (holding !== undefined && holding.previous === node) {
          holding.previous = previous
        }
      }

      const parentState = stateOf(parent)

      if (parentState.holders.get(path) === node) {
        parentState.holders.delete(path)
      }

      state.attached = undefined

      return
    }

    if (isObject3D(node)) {
      if (isTargetLight(node) && node.target.parent === node.parent && node.parent !== null) {
        node.parent.remove(node.target)
      }

      if (node.parent !== null) {
        node.parent.remove(node)
      }

      dirtyTransforms.delete(node)
      shadowDirty = true
    }
  }

  // -------------------------------------------------------------------------
  // disposal
  // -------------------------------------------------------------------------

  const disposeShadowMap = (light: THREE.Light & { readonly shadow: THREE.LightShadow }): void => {
    if (light.shadow.map !== null) {
      light.shadow.map.dispose()
      light.shadow.map = null
    }

    if (light.shadow.mapPass !== null) {
      light.shadow.mapPass.dispose()
      light.shadow.mapPass = null
    }
  }

  const forget = (node: HostNode): void => {
    if (isObject3D(node)) {
      if (defaultCamera === node) {
        setDefaultCamera(undefined)
      }

      setHandlers(node, undefined)
      detachedObserver?.(node)
    }
  }

  const disposeOne = (node: HostNode): void => {
    if (!live.delete(node)) {
      return
    }

    if (node !== scene) {
      if (isSkinnedMesh(node) && node.skeleton !== undefined) {
        node.skeleton.dispose()
      }

      if (isLightWithShadow(node)) {
        disposeShadowMap(node)
      }

      if (disposable(node)) {
        node.dispose()
        disposed += 1
      }
    }
  }

  const disposeTree = (node: HostNode): void => {
    for (const child of states.get(node)?.kids ?? []) {
      disposeTree(child)
    }

    forget(node)
    disposeOne(node)
  }

  const disposeAll = (): void => {
    for (const node of Array.from(live)) {
      detachThree(node)
      forget(node)
      disposeOne(node)
    }

    detached.clear()
    dirtyTransforms.clear()
  }

  // -------------------------------------------------------------------------
  // props
  // -------------------------------------------------------------------------

  const camera = (): THREE.Camera | undefined => defaultCamera ?? options.camera

  const setDefaultCamera = (next: THREE.Camera | undefined): void => {
    if (defaultCamera === next) {
      return
    }

    defaultCamera = next
    dirty = true
    options.onCameraChange?.(camera())
  }

  const setProp = (node: HostNode, propName: string, value: unknown): void => {
    setProps += 1

    if (isTextNode(node)) {
      return
    }

    const state = stateOf(node)

    if (state.last.has(propName) && sameValue(state.last.get(propName), value)) {
      return
    }

    state.last.set(propName, value)
    applied += 1
    dirty = true

    if (propName === "args") {
      // SAFETY: `args` prop is always the constructor argument tuple from `Element.args(...)`.
      const args = (value ?? []) as ReadonlyArray<unknown>

      if (isGeometry(node)) {
        // SAFETY: `node` is a `THREE.BufferGeometry` whose constructor accepts its `args` tuple.
        const fresh = new (node.constructor as Ctor)(...args) as THREE.BufferGeometry
        // Dispose old GPU VBOs before copying new geometry attributes.
        node.dispose()
        node.copy(fresh)

        if (Predicate.hasProperty(fresh, "parameters")) {
          Object.assign(node, { parameters: fresh.parameters })
        }

        fresh.dispose()
      }

      return
    }

    if (propName === "attach") {
      state.attach = Predicate.isString(value) ? value : undefined

      if (state.parent !== undefined) {
        detachThree(node)
        attachThree(state.parent, node)
      }

      return
    }

    if (propName === "attachArray") {
      state.attachArray = Predicate.isString(value) ? value : undefined

      if (state.parent !== undefined) {
        detachThree(node)
        attachThree(state.parent, node)
      }

      return
    }

    if (propName === "static") {
      const freeze = value === true
      state.isStatic = freeze

      if (isObject3D(node)) {
        node.matrixAutoUpdate = !freeze
        node.matrixWorldAutoUpdate = !freeze

        if (freeze) {
          dirtyTransforms.add(node)
        }
      }

      return
    }

    if (propName === "makeDefault") {
      if (isCamera(node)) {
        if (value === true) {
          setDefaultCamera(node)
        } else if (defaultCamera === node) {
          setDefaultCamera(undefined)
        }
      }

      return
    }

    const holder = state.holders.get(propName)

    if (holder !== undefined) {
      const attached = states.get(holder)?.attached

      if (attached !== undefined) {
        attached.previous = value === undefined ? snapshot(state.initial.get(propName)) : value
      }

      return
    }

    const resolved = resolvePath(node, propName)

    if (resolved === undefined) {
      return
    }

    const prevValue = resolved.target[resolved.key]

    if (!state.initial.has(propName)) {
      state.initial.set(propName, snapshot(prevValue))
    }

    const nextValue = value === undefined ? snapshot(state.initial.get(propName)) : value
    assign(resolved.target, resolved.key, nextValue)

    if (
      isObject3D(node) &&
      state.isStatic &&
      (transformKeys.has(propName) ||
        propName.startsWith("position.") ||
        propName.startsWith("rotation.") ||
        propName.startsWith("scale."))
    ) {
      dirtyTransforms.add(node)
    }

    if (shadowAffectingKeys.has(propName)) {
      shadowDirty = true
    }

    if (
      isLightWithShadow(node) &&
      (propName === "shadow.mapSize" || (propName === "castShadow" && nextValue === false))
    ) {
      disposeShadowMap(node)
    }

    if (isMaterial(node)) {
      if (
        typeof nextValue === "boolean" ||
        (materialTextureSlotKeys.has(resolved.key) && Boolean(prevValue) !== Boolean(nextValue)) ||
        (resolved.key === "alphaTest" && Number(prevValue) > 0 !== Number(nextValue) > 0)
      ) {
        node.needsUpdate = true
      }
    }

    if (isProjectionCamera(resolved.target) && projectionKeys.has(resolved.key)) {
      resolved.target.updateProjectionMatrix()
    }
  }

  // -------------------------------------------------------------------------
  // events
  // -------------------------------------------------------------------------

  const count = (handlers: Readonly<Record<string, unknown>> | undefined, delta: number): void => {
    if (handlers === undefined) {
      return
    }

    for (const eventName of Three.pointerEvents) {
      if (eventName in handlers) {
        counts.set(eventName, (counts.get(eventName) ?? 0) + delta)
      }
    }
  }

  const setHandlers = (node: THREE.Object3D, entry: EventEntry | undefined): void => {
    count(events.get(node)?.handlers, -1)
    count(entry?.handlers, 1)
    const interacts = entry !== undefined && Three.pointerEvents.some((eventName) => eventName in entry.handlers)

    if (entry === undefined) {
      events.delete(node)
    } else {
      events.set(node, entry)
    }

    if (interacts !== interactive.has(node)) {
      if (interacts) {
        interactive.add(node)
      } else {
        interactive.delete(node)
      }

      interactiveList = undefined
    }
  }

  const registry: EventRegistry = {
    interactive: () => {
      if (interactiveList === undefined) {
        interactiveList = [...interactive]
      }

      return interactiveList
    },
    any: (type) => (counts.get(type) ?? 0) > 0,
    has: (object, type) => events.get(object)?.handlers[type] !== undefined,
    fire(object, type, payload, prevent) {
      const entry = events.get(object)
      const handler = entry?.handlers[type]

      if (entry === undefined || handler === undefined) {
        return false
      }

      const option = entry.options[type]?.preventDefault

      if (option === "always") {
        prevent?.()
      }

      entry.dispatch(type, handler, payload, option === true ? prevent : undefined)

      return true
    },
  }

  const service: Three.ThreeApi = {
    scene,
    camera,
    invalidate,
    invalidateShadows,
    flushTransforms,
  }

  // -------------------------------------------------------------------------
  // host (Effect v4.2.2 Renderer.Host contract — no createContainer)
  // -------------------------------------------------------------------------

  const host: Renderer.Host<HostNode> = {
    createElement(tag: string, props?: Readonly<Record<string, unknown>>) {
      const CtorFn = catalogue[tag]

      if (CtorFn === undefined) {
        throw new Error(`three host: no class for <${tag}>`)
      }

      // SAFETY: `props["args"]` is the constructor argument tuple passed by `Element.args(...)`.
      const args = props?.["args"] as ReadonlyArray<unknown> | undefined
      const node = args === undefined ? new CtorFn() : new CtorFn(...args)
      const state = newState(true)
      // Seed `args` (even `undefined`) so initial commit doesn't needlessly reconstruct.
      state.last.set("args", args)
      states.set(node, state)
      live.add(node)
      created += 1

      return node
    },
    createText: (text) => new TextNode(text),
    setText(node, text) {
      if (isTextNode(node)) {
        node.text = text
      }
    },
    setAttr() {},
    setProp,
    insertBefore(parent, node, ref) {
      const state = stateOf(node)

      if (state.parent !== undefined) {
        const prevKids = stateOf(state.parent).kids
        const prevIdx = prevKids.indexOf(node)

        if (prevIdx !== -1) {
          prevKids.splice(prevIdx, 1)
        }

        detachThree(node)
      }

      const kids = stateOf(parent).kids
      const index = ref === undefined ? -1 : kids.indexOf(ref)

      if (index < 0) {
        kids.push(node)
      } else {
        kids.splice(index, 0, node)
      }

      state.parent = parent
      detached.delete(node)
      attachThree(parent, node)
      dirty = true
    },
    remove(node) {
      const state = stateOf(node)

      if (state.parent !== undefined) {
        const kids = stateOf(state.parent).kids
        const idx = kids.indexOf(node)

        if (idx !== -1) {
          kids.splice(idx, 1)
        }

        state.parent = undefined
      }

      detachThree(node)
      detached.add(node)
      dirty = true
    },
    parentOf: (node) => states.get(node)?.parent,
    nextOf(node) {
      const parent = states.get(node)?.parent

      if (parent === undefined) {
        return undefined
      }

      const kids = stateOf(parent).kids
      const idx = kids.indexOf(node)

      return idx === -1 ? undefined : kids[idx + 1]
    },
    setEvents(node, handlers, dispatch, eventOptions) {
      if (!isObject3D(node)) {
        return
      }

      setHandlers(node, { handlers, options: eventOptions, dispatch })
    },
    elements: [Three.name],
    controlled: new Set(),
    runsMounts: true,
    commit() {
      for (const node of detached) {
        if (states.get(node)?.parent === undefined) {
          disposeTree(node)
        }
      }

      detached.clear()

      if (dirtyTransforms.size > 0) {
        for (const object of dirtyTransforms) {
          updateFrozenObject(object)
        }

        dirtyTransforms.clear()
      }

      if (shadowDirty) {
        shadowDirty = false
        invalidateShadows()
      }

      if (dirty) {
        dirty = false
        invalidated += 1
        invalidate()
      }
    },
  }

  return {
    host,
    service,
    events: registry,
    stats: () => ({
      created,
      setProp: setProps,
      applied,
      disposed,
      invalidated,
    }),
    setDetachedObserver: (observer) => {
      detachedObserver = observer
    },
    disposeAll,
  }
}

// ---------------------------------------------------------------------------
// the runtime
// ---------------------------------------------------------------------------

export interface LayerOptions {
  /** The catalogue of the vocabulary the scene is written in. */
  readonly catalogue: Three.Catalogue
  readonly scene?: THREE.Scene | undefined
  /** The camera used until an element calls `makeDefault`. */
  readonly camera?: THREE.Camera | undefined
  readonly mode?: FrameLoop.RenderMode | undefined
  readonly maxDelta?: number | undefined
  /** The viewport to follow. A fresh one at zero size by default. */
  readonly viewport?: Viewport.ViewportApi | undefined
  /** Options for pointer input, such as the click distance, occluders, or a hit filter. */
  readonly interaction?: Interaction.Options | undefined
}

export interface RuntimeApi {
  readonly scene: THREE.Scene
  readonly threeHost: ThreeHost
  readonly loop: FrameLoop.FrameLoopApi
  readonly viewport: Viewport.ViewportApi
  readonly interaction: Interaction.InteractionApi
}

/** The parts of a running scene, for whatever drives it: a canvas, a test. */
export class Runtime extends Context.Service<Runtime, RuntimeApi>()("effect-ui-three/ThreeHost/Runtime") {}

/** A camera looking at the origin from 8 units away. */
export const defaultCamera = (): THREE.Camera => {
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.set(0, 0, 8)
  camera.lookAt(0, 0, 0)

  return camera
}

/** Fits a perspective camera's aspect to `size`. Other cameras are left as they are. */
export const fitCamera = (camera: THREE.Camera | undefined, size: Viewport.Size): void => {
  if (isPerspectiveCamera(camera) && size.width > 0 && size.height > 0) {
    camera.aspect = size.width / size.height
    camera.updateProjectionMatrix()
  }
}

/** What `layer` provides. */
export type Services =
  | Renderer.Renderer
  | Three.Host
  | FrameLoop.FrameLoop
  | Viewport.Viewport
  | Interaction.Interaction
  | Runtime

export const layer = (options: LayerOptions): Layer.Layer<Services> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const frames = yield* HtmlSubscription.AnimationFrames

      const loop = yield* Effect.acquireRelease(
        Effect.sync(() => FrameLoop.make({ mode: options.mode, maxDelta: options.maxDelta, frames })),
        (activeLoop) => Effect.sync(activeLoop.close),
      )

      const viewport = options.viewport ?? Viewport.make()
      const scene = options.scene ?? new THREE.Scene()

      const fit = (nextCamera: THREE.Camera | undefined): void => {
        fitCamera(nextCamera, viewport.size())
        loop.invalidate()
      }

      const threeHost = makeHost({
        scene,
        catalogue: options.catalogue,
        camera: options.camera ?? defaultCamera(),
        invalidate: loop.invalidate,
        invalidateShadows: loop.invalidateShadows,
        onCameraChange: fit,
      })

      fit(threeHost.service.camera())
      yield* Effect.acquireRelease(
        Effect.sync(() => viewport.listen(() => fit(threeHost.service.camera()))),
        (unlisten) => Effect.sync(unlisten),
      )
      yield* Effect.addFinalizer(() => Effect.sync(threeHost.disposeAll))

      const interaction = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Interaction.make({
            ...options.interaction,
            scene,
            camera: threeHost.service.camera,
            events: threeHost.events,
            loop,
            viewport,
            flushTransforms: threeHost.service.flushTransforms,
          }),
        ),
        (activeInteraction) => Effect.sync(activeInteraction.close),
      )

      threeHost.setDetachedObserver(interaction.onNodeDetached)

      return Context.make(Renderer.Renderer, { host: threeHost.host }).pipe(
        Context.add(Three.Host, threeHost.service),
        Context.add(FrameLoop.FrameLoop, loop),
        Context.add(Viewport.Viewport, viewport),
        Context.add(Interaction.Interaction, interaction),
        Context.add(Runtime, { scene, threeHost, loop, viewport, interaction }),
      )
    }),
  )

export interface RendererLayerOptions extends LayerOptions {
  /** Caps DPR passed to `renderer.setPixelRatio`. Defaults to `2`. */
  readonly maxDpr?: number | undefined
  /** Set `false` when a custom post-processing `RenderPipeline` owns `FrameLoop.Render`. Defaults to `true`. */
  readonly autoRender?: boolean | undefined
}

export const layerFromRenderer = (
  rendering: ThreeRenderer.ThreeRendererApi,
  options: RendererLayerOptions,
): Layer.Layer<Services | ThreeRenderer.ThreeRenderer> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const context = yield* Layer.build(layer(options))
      const { loop, scene, threeHost, viewport } = Context.get(context, Runtime)
      const { renderer } = rendering
      const maxDpr = options.maxDpr ?? 2

      const resize = (size: Viewport.Size, dpr: number): void => {
        renderer.setPixelRatio(Math.min(Math.max(1, dpr), maxDpr))

        if (size.width > 0 && size.height > 0) {
          renderer.setSize(size.width, size.height, false)
        }
      }

      resize(viewport.size(), viewport.dpr())
      yield* Effect.acquireRelease(
        Effect.sync(() => viewport.listen(resize)),
        (unlisten) => Effect.sync(unlisten),
      )

      if (options.autoRender !== false) {
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            loop.add(
              () => {
                const activeCamera = threeHost.service.camera()

                if (activeCamera === undefined) {
                  return
                }

                if (
                  renderer.shadowMap.enabled &&
                  renderer.shadowMap.autoUpdate === false &&
                  loop.consumeShadowsDirty()
                ) {
                  renderer.shadowMap.needsUpdate = true
                }

                renderer.render(scene, activeCamera)
              },
              { stage: FrameLoop.Render, invalidate: "never" },
            ),
          ),
          (remove) => Effect.sync(remove),
        )
      }

      return Context.add(context, ThreeRenderer.ThreeRenderer, rendering)
    }),
  )

// ---------------------------------------------------------------------------
// a canvas
// ---------------------------------------------------------------------------

const inputTypes: ReadonlyArray<Interaction.InputType> = [
  "pointerdown",
  "pointerup",
  "pointercancel",
  "pointermove",
  "pointerleave",
  "click",
  "dblclick",
  "contextmenu",
  "wheel",
]

const pointerTypeOf = (type: string): Three.PointerType =>
  type === "mouse" || type === "touch" || type === "pen" ? type : ""

const inputOf = (
  type: Interaction.InputType,
  event: MouseEvent,
  size: Viewport.Size,
  canvas: HTMLCanvasElement,
): Interaction.PointerInput => {
  // SAFETY: `PointerEvent` and `WheelEvent` extend `MouseEvent`; absent fields default cleanly.
  const pointer = event as Partial<PointerEvent>
  // SAFETY: `WheelEvent` extends `MouseEvent`; absent delta fields remain `undefined`.
  const wheel = event as Partial<WheelEvent>
  const pointerLocked = canvas.ownerDocument?.pointerLockElement === canvas
  const width = size.width > 0 ? size.width : canvas.getBoundingClientRect().width
  const height = size.height > 0 ? size.height : canvas.getBoundingClientRect().height

  let ndc: Three.Vec2 = { x: 0, y: 0 }

  if (!pointerLocked && width > 0 && height > 0) {
    ndc = {
      x: (event.offsetX / width) * 2 - 1,
      y: -(event.offsetY / height) * 2 + 1,
    }
  }

  return {
    type,
    ndc,
    pointerId: pointer.pointerId ?? 1,
    pointerType: pointerTypeOf(pointer.pointerType ?? "mouse"),
    button: event.button,
    buttons: event.buttons,
    shift: event.shiftKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    meta: event.metaKey,
    deltaX: wheel.deltaX,
    deltaY: wheel.deltaY,
    deltaZ: wheel.deltaZ,
    movementX: event.movementX ?? 0,
    movementY: event.movementY ?? 0,
    pointerLocked,
    prevent: () => event.preventDefault(),
  }
}

const framesOf = (canvas: HTMLCanvasElement): HtmlSubscription.AnimationFrames => {
  const view = canvas.ownerDocument.defaultView

  return {
    now: () => view?.performance.now() ?? 0,
    listen: (listener) => {
      if (view === null || typeof view.requestAnimationFrame !== "function") {
        return () => {}
      }

      const frame = (time: number): void => {
        id = view.requestAnimationFrame(frame)
        listener(time)
      }

      let id = view.requestAnimationFrame(frame)

      return () => view.cancelAnimationFrame(id)
    },
  }
}

interface CanvasMetrics {
  readonly size: Viewport.Size
  readonly dpr: number
}

const measureCanvas = (canvas: HTMLCanvasElement): CanvasMetrics => ({
  size: { width: canvas.clientWidth, height: canvas.clientHeight },
  dpr: globalThis.devicePixelRatio ?? 1,
})

export interface CanvasOptions {
  readonly vocabulary?: Three.Vocabulary<any> | undefined
  readonly renderer?: ThreeRenderer.RendererKind | undefined
  readonly rendererOptions?: ThreeRenderer.CreationOptions | undefined
  readonly settings?: ThreeRenderer.Settings | undefined
  readonly camera?: THREE.Camera | undefined
  readonly mode?: FrameLoop.RenderMode | undefined
  readonly maxDelta?: number | undefined
  readonly maxDpr?: number | undefined
  readonly autoRender?: boolean | undefined
  readonly interaction?: Interaction.Options | undefined
}

export const layerFromCanvas = (
  canvas: HTMLCanvasElement,
  options?: CanvasOptions,
): Layer.Layer<Services | ThreeRenderer.ThreeRenderer, ThreeRenderer.RendererUnavailable> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const kind = options?.renderer ?? "webgl"
      const factory = yield* ThreeRenderer.RendererFactory

      const rendering = yield* factory
        .acquire(kind, canvas, options?.rendererOptions)
        .pipe(Effect.mapError((reason) => ThreeRenderer.RendererUnavailable.make({ renderer: kind, reason })))

      ThreeRenderer.applySettings(rendering.renderer, options?.settings ?? {})
      const first = measureCanvas(canvas)
      const viewport = Viewport.make(first.size, first.dpr)
      const provided = yield* HtmlSubscription.AnimationFrames
      const frames = provided === HtmlSubscription.AnimationFrames.defaultValue() ? framesOf(canvas) : provided

      const context = yield* Layer.build(
        layerFromRenderer(rendering, {
          catalogue: (options?.vocabulary ?? Three.Core).catalogue,
          camera: options?.camera,
          mode: options?.mode,
          maxDelta: options?.maxDelta,
          maxDpr: options?.maxDpr,
          autoRender: options?.autoRender,
          interaction: options?.interaction,
          viewport,
        }),
      ).pipe(Effect.provideService(HtmlSubscription.AnimationFrames, frames))

      const runtime = Context.get(context, Runtime)

      if (typeof ResizeObserver === "function") {
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver(() => {
              const next = measureCanvas(canvas)
              viewport.set(next.size, next.dpr)
            })

            observer.observe(canvas)

            return observer
          }),
          (observer) => Effect.sync(() => observer.disconnect()),
        )
      }

      // Single AbortController consolidates all canvas & window listeners cleanly.
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController()
          const signal = controller.signal

          for (const type of inputTypes) {
            const listener = (event: Event): void => {
              // SAFETY: every event type in `inputTypes` dispatches a `MouseEvent` (or subclass).
              const handled = runtime.interaction.input(inputOf(type, event as MouseEvent, viewport.size(), canvas))

              if (type === "pointerdown" && handled) {
                // SAFETY: `pointerdown` events are `PointerEvent` instances carrying `pointerId`.
                canvas.setPointerCapture?.((event as PointerEvent).pointerId)
              }
            }

            canvas.addEventListener(type, listener, { passive: false, signal })
          }

          const view = canvas.ownerDocument.defaultView

          if (view !== null) {
            view.addEventListener(
              "blur",
              () => {
                runtime.interaction.releaseAllCaptures({ cancel: true })
              },
              { signal },
            )
          }

          canvas.addEventListener(
            "webglcontextlost",
            (event) => {
              event.preventDefault()
              runtime.loop.setMode("manual")
            },
            { signal },
          )
          canvas.addEventListener(
            "webglcontextrestored",
            () => {
              runtime.loop.setMode(options?.mode ?? "on-demand")
              runtime.loop.invalidateShadows()
              runtime.loop.invalidate()
            },
            { signal },
          )

          return controller
        }),
        (controller) => Effect.sync(() => controller.abort()),
      )
      factory.onStart?.(runtime)

      return context
    }),
  )

// ---------------------------------------------------------------------------
// mounting
// ---------------------------------------------------------------------------

export interface MountOptions<V extends View.Elements, RF = never, Events = unknown> extends CanvasOptions {
  readonly key?: string | undefined
  readonly onEmit?: ((event: Events) => void) | undefined
  readonly fallback?:
    | ((
        failure: AsyncResult.Failure<never, unknown>,
        h: View.WithTags<never, Record<string, never>, V>,
      ) => View.Content<never, RF>)
    | undefined
  readonly query?: Renderer.QueryOptions | undefined
}

export const mountEffect = <Name extends string, Props, Model, Msg, Events, R, V extends View.Elements, RF = never>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, V, any>,
  props: Props,
  canvas: HTMLCanvasElement,
  options?: MountOptions<V, RF, Events>,
): Effect.Effect<
  Renderer.Root<Model, Msg, Props>,
  ThreeRenderer.RendererUnavailable,
  Exclude<R | RF, Services | ThreeRenderer.ThreeRenderer | Renderer.HostOf<V>> | Scope.Scope
> =>
  Effect.gen(function* () {
    const context = yield* Layer.build(layerFromCanvas(canvas, options))
    const runtime = Context.get(context, Runtime)

    // SAFETY: `layerFromCanvas` provides `Services | ThreeRenderer`, which satisfies `Renderer.HostOf<V>`.
    const hostLayer = Layer.succeedContext(
      context as Context.Context<Services | ThreeRenderer.ThreeRenderer | Renderer.HostOf<V>>,
    )

    // SAFETY: `props` matches `component`'s `Props` schema.
    return yield* Renderer.mount(component, props as Component.PropsInput<Props>, runtime.scene, {
      key: options?.key,
      onEmit: options?.onEmit,
      fallback: options?.fallback,
      query: options?.query,
      head: false,
    }).pipe(Effect.provide(hostLayer))
  })

export const mount = <Name extends string, Props, Model, Msg, Events, R, V extends View.Elements, RF = never>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, V, any>,
  props: Props,
  canvas: HTMLCanvasElement,
  options?: MountOptions<V, RF, Events>,
): Layer.Layer<
  never,
  ThreeRenderer.RendererUnavailable,
  Exclude<R | RF, Services | ThreeRenderer.ThreeRenderer | Renderer.HostOf<V>>
> => Layer.effectDiscard(mountEffect(component, props, canvas, options))
