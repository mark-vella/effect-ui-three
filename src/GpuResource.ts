/**
 * Scoped GPU resource disposal utilities for Three.js WebGL and WebGPU objects.
 *
 * Exhaustively disposes all 26 PBR/Physical material texture slots, closes
 * underlying `ImageBitmap` handles, zeroes detached `HTMLCanvasElement` backing
 * stores, and cleans up `Skeleton`, `Light.shadow.map`, and `AnimationMixer` caches.
 */
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import type * as Scope from "effect/Scope"
import type * as THREE from "three"

/** All known Three.js material texture slots across Standard, Physical, Phong, and Matcap materials. */
export const MATERIAL_TEXTURE_SLOTS: ReadonlyArray<string> = [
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
]

interface CloseableBitmap {
  readonly close: () => void
}

const isCloseableBitmap = (value: unknown): value is CloseableBitmap =>
  Predicate.isObject(value) && Predicate.hasProperty(value, "close") && Predicate.isFunction(value.close)

const isDetachedCanvas = (value: unknown): value is HTMLCanvasElement =>
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, "tagName") &&
  value.tagName === "CANVAS" &&
  Predicate.hasProperty(value, "isConnected") &&
  value.isConnected === false

/** Disposes a texture and releases its underlying `ImageBitmap` or detached canvas backing store. */
export const disposeTexture = (texture: THREE.Texture): void => {
  const image: unknown = texture.image
  texture.dispose()

  if (isCloseableBitmap(image)) {
    image.close()
  } else if (isDetachedCanvas(image)) {
    image.width = 0
    image.height = 0
  }
}

interface DisposableResource {
  readonly dispose: () => void
}

const isDisposable = (value: unknown): value is DisposableResource =>
  Predicate.isObject(value) && Predicate.hasProperty(value, "dispose") && Predicate.isFunction(value.dispose)

const isTextureLike = (value: unknown): value is THREE.Texture =>
  Predicate.isObject(value) && Predicate.hasProperty(value, "isTexture") && value.isTexture === true

const isMaterialLike = (value: unknown): value is THREE.Material =>
  isDisposable(value) && Predicate.hasProperty(value, "isMaterial") && value.isMaterial === true

/** Disposes a material and optionally every texture referenced by its slots and shader uniforms. */
export const disposeMaterial = (
  material: THREE.Material,
  options?: { readonly disposeTextures?: boolean | undefined },
): void => {
  if (options?.disposeTextures !== false) {
    const visited = new Set<THREE.Texture>()

    for (const slot of MATERIAL_TEXTURE_SLOTS) {
      if (Predicate.hasProperty(material, slot)) {
        const candidate = material[slot]

        if (isTextureLike(candidate) && !visited.has(candidate)) {
          visited.add(candidate)
          disposeTexture(candidate)
        }
      }
    }

    if (Predicate.hasProperty(material, "uniforms") && Predicate.isObject(material.uniforms)) {
      for (const uniform of Object.values(material.uniforms)) {
        if (Predicate.isObject(uniform) && Predicate.hasProperty(uniform, "value")) {
          const val = uniform.value

          if (isTextureLike(val) && !visited.has(val)) {
            visited.add(val)
            disposeTexture(val)
          }
        }
      }
    }
  }

  material.dispose()
}

/** Disposes geometries, materials, textures, skeletons, and light shadow maps in an Object3D subtree. */
export const disposeObjectTree = (
  root: THREE.Object3D,
  options?: { readonly disposeTextures?: boolean | undefined },
): void => {
  const geometries = new Set<DisposableResource>()
  const materials = new Set<THREE.Material>()

  root.traverse((object) => {
    if (Predicate.hasProperty(object, "geometry") && isDisposable(object.geometry)) {
      geometries.add(object.geometry)
    }

    if (Predicate.hasProperty(object, "material") && object.material !== undefined) {
      if (Array.isArray(object.material)) {
        for (const item of object.material) {
          if (isMaterialLike(item)) {
            materials.add(item)
          }
        }
      } else if (isMaterialLike(object.material)) {
        materials.add(object.material)
      }
    }

    if (Predicate.hasProperty(object, "skeleton") && isDisposable(object.skeleton)) {
      object.skeleton.dispose()
    }

    if (Predicate.hasProperty(object, "shadow") && Predicate.isObject(object.shadow)) {
      // SAFETY: Three.js `Light.shadow` holds optional `map` and `mapPass` render targets.
      const shadow = object.shadow as {
        map?: { dispose(): void } | null
        mapPass?: { dispose(): void } | null
      }

      shadow.map?.dispose()
      shadow.map = null
      shadow.mapPass?.dispose()
      shadow.mapPass = null
    }
  })

  for (const geometry of geometries) {
    geometry.dispose()
  }

  for (const material of materials) {
    disposeMaterial(material, options)
  }
}

/** Acquires any disposable GPU resource tied to the current `Scope`. */
export const manage = <A extends { dispose(): void }, E = never, R = never>(
  acquire: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | Scope.Scope> =>
  Effect.acquireRelease(acquire, (resource) => Effect.sync(() => resource.dispose()))

/** Acquires a texture with full `ImageBitmap`/canvas disposal on `Scope` close. */
export const acquireTexture = <A extends THREE.Texture, E = never, R = never>(
  acquire: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | Scope.Scope> =>
  Effect.acquireRelease(acquire, (texture) => Effect.sync(() => disposeTexture(texture)))

/** Acquires a `WebGLRenderTarget` (or compatible render target) tied to `Scope`. */
export const acquireRenderTarget = <A extends { dispose(): void }, E = never, R = never>(
  acquire: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | Scope.Scope> => manage(acquire)

/** Acquires a Three.js `AnimationMixer` and uncaches its root on `Scope` close. */
export const acquireAnimationMixer = (
  root: THREE.Object3D,
  makeMixer: (target: THREE.Object3D) => THREE.AnimationMixer,
): Effect.Effect<THREE.AnimationMixer, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => makeMixer(root)),
    (mixer) =>
      Effect.sync(() => {
        mixer.stopAllAction()
        mixer.uncacheRoot(root)
      }),
  )
