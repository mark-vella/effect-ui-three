/**
 * Accounting test renderer that draws nothing while tracking live Three.js
 * geometries, textures, draw calls, triangles, shadow updates, and `compileAsync`
 * invocations for deterministic Vitest leak and performance-budget assertions.
 */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as THREE from "three"

import type * as ThreeHost from "../ThreeHost.ts"
import * as ThreeRenderer from "../ThreeRenderer.ts"

export interface RendererStateSnapshot {
  readonly draws: number
  readonly shadowUpdates: number
  readonly compileAsyncCalls: number
  readonly toneMapping: THREE.ToneMapping
  readonly toneMappingExposure: number
  readonly shadowsEnabled: boolean
  readonly shadowAutoUpdate: boolean | undefined
  readonly shadowType: THREE.ShadowMapType | undefined
  readonly memory: {
    readonly geometries: number
    readonly textures: number
  }
  readonly render: {
    readonly calls: number
    readonly triangles: number
  }
}

export interface TestThreeRenderer {
  /** The factory to provide as `ThreeRenderer.RendererFactory`. */
  readonly factory: ThreeRenderer.RendererFactoryApi
  /** How many frames were drawn. */
  readonly draws: () => number
  /** Current renderer settings, memory, and render stats snapshot. */
  readonly state: () => RendererStateSnapshot
  /** The runtime of the last canvas that started. */
  readonly runtime: () => ThreeHost.RuntimeApi
  /** Direct access to the underlying `AnyRenderer`. */
  readonly renderer: ThreeRenderer.AnyRenderer
}

export const make = (options?: {
  readonly backend?: ThreeRenderer.Backend | undefined
  /** Fail every renderer with this reason, as a browser without WebGL would. */
  readonly unavailable?: string | undefined
}): TestThreeRenderer => {
  let draws = 0
  let shadowUpdates = 0
  let compileAsyncCalls = 0
  let started: ThreeHost.RuntimeApi | undefined

  const trackedGeometries = new Set<THREE.BufferGeometry>()
  const trackedTextures = new Set<THREE.Texture>()
  let lastCalls = 0
  let lastTriangles = 0

  const trackGeometry = (geometry: THREE.BufferGeometry): void => {
    if (trackedGeometries.has(geometry)) {
      return
    }

    trackedGeometries.add(geometry)
    geometry.addEventListener("dispose", () => {
      trackedGeometries.delete(geometry)
    })
  }

  const trackTexture = (texture: THREE.Texture): void => {
    if (trackedTextures.has(texture)) {
      return
    }

    trackedTextures.add(texture)
    texture.addEventListener("dispose", () => {
      trackedTextures.delete(texture)
    })
  }

  const inspectScene = (scene: THREE.Object3D): void => {
    let calls = 0
    let triangles = 0
    scene.traverse((object) => {
      if (!object.visible) {
        return
      }

      // SAFETY: Three.js Mesh/InstancedMesh expose optional geometry, material, and instance count.
      const mesh = object as {
        readonly isMesh?: boolean
        readonly geometry?: THREE.BufferGeometry
        readonly material?: THREE.Material | Array<THREE.Material>
        readonly count?: number
      }

      if (mesh.isMesh !== true || mesh.geometry === undefined) {
        return
      }

      calls += 1
      trackGeometry(mesh.geometry)
      const index = mesh.geometry.getIndex()
      const position = mesh.geometry.getAttribute("position")

      let baseTris = 0

      if (index !== null) {
        baseTris = Math.floor(index.count / 3)
      } else if (position !== undefined) {
        baseTris = Math.floor(position.count / 3)
      }

      triangles += baseTris * (mesh.count ?? 1)
      let mats: ReadonlyArray<THREE.Material> = []

      if (Array.isArray(mesh.material)) {
        mats = mesh.material
      } else if (mesh.material !== undefined) {
        mats = [mesh.material]
      }

      for (const mat of mats) {
        // SAFETY: Standard/Basic/Physical Three.js materials expose an optional `map` texture slot.
        const map = (mat as { readonly map?: THREE.Texture | null }).map

        if (map !== null && map !== undefined) {
          trackTexture(map)
        }
      }
    })
    lastCalls = calls
    lastTriangles = triangles
  }

  const shadowMap: ThreeRenderer.AnyRenderer["shadowMap"] = {
    enabled: false,
    type: THREE.PCFShadowMap,
    autoUpdate: true,
    needsUpdate: false,
  }

  const renderer: ThreeRenderer.AnyRenderer = {
    setPixelRatio: () => {},
    setSize: () => {},
    render: (scene) => {
      draws += 1

      if (shadowMap.enabled && (shadowMap.autoUpdate !== false || shadowMap.needsUpdate === true)) {
        shadowUpdates += 1
        shadowMap.needsUpdate = false
      }

      inspectScene(scene)
    },
    dispose: () => {},
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    shadowMap,
    localClippingEnabled: false,
    info: {
      memory: {
        get geometries() {
          return trackedGeometries.size
        },
        get textures() {
          return trackedTextures.size
        },
      },
      render: {
        get calls() {
          return lastCalls
        },
        get triangles() {
          return lastTriangles
        },
      },
    },
    compileAsync: (scene) => {
      compileAsyncCalls += 1
      inspectScene(scene)

      return Promise.resolve(scene)
    },
    initTexture: (texture) => {
      trackTexture(texture)
    },
  }

  return {
    factory: {
      acquire: () =>
        options?.unavailable === undefined
          ? Effect.succeed({ renderer, backend: options?.backend ?? "WebGL" })
          : Effect.fail(options.unavailable),
      onStart: (runtime) => {
        started = runtime
      },
    },
    draws: () => draws,
    state: () => ({
      draws,
      shadowUpdates,
      compileAsyncCalls,
      toneMapping: renderer.toneMapping,
      toneMappingExposure: renderer.toneMappingExposure,
      shadowsEnabled: shadowMap.enabled,
      shadowAutoUpdate: shadowMap.autoUpdate,
      shadowType: shadowMap.type,
      memory: {
        geometries: trackedGeometries.size,
        textures: trackedTextures.size,
      },
      render: {
        calls: lastCalls,
        triangles: lastTriangles,
      },
    }),
    runtime: () => {
      if (started === undefined) {
        throw new Error("TestThreeRenderer: no canvas has started")
      }

      return started
    },
    renderer,
  }
}

/** Provides `test`'s factory as `ThreeRenderer.RendererFactory`. */
export const layer = (test: TestThreeRenderer): Layer.Layer<never> =>
  Layer.succeed(ThreeRenderer.RendererFactory, test.factory)
