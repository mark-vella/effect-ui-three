/**
 * The renderer that draws a scene: the `ThreeRenderer` service, where
 * renderers come from, and the settings of one that may change while it runs.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as THREE from "three"

import type * as ThreeHost from "./ThreeHost.ts"

/** Which renderer draws. `"webgpu"` falls back to WebGL 2 without WebGPU. */
export const RendererKind = Schema.Literals(["webgl", "webgpu"])

export type RendererKind = typeof RendererKind.Type

/** The backend that actually draws. */
export type Backend = "WebGL" | "WebGPU" | "WebGL 2 (WebGPU fallback)"

/** Shadow map filtering algorithms supported in Three.js r187+ (`PCFSoftShadowMap` was removed in r186). */
export const ShadowMapType = Schema.Literals(["basic", "pcf", "vsm"])

export type ShadowMapType = typeof ShadowMapType.Type

/** Shadow-map refresh cadence. `"on-demand"` avoids re-rendering shadows on camera-only frames. */
export const ShadowMode = Schema.Literals(["off", "auto", "on-demand"])

export type ShadowMode = typeof ShadowMode.Type

/** Optional accounting info exposed by WebGLRenderer, WebGPURenderer, and TestThreeRenderer. */
export interface RendererInfo {
  readonly memory: {
    readonly geometries: number
    readonly textures: number
  }
  readonly render: {
    readonly calls: number
    readonly triangles: number
    readonly frame?: number | undefined
  }
  autoReset?: boolean | undefined
  reset?: (() => void) | undefined
}

/** What both three.js renderers offer that the runtime uses. */
export interface AnyRenderer {
  setPixelRatio(value: number): void
  setSize(width: number, height: number, updateStyle?: boolean): void
  render(scene: THREE.Object3D, camera: THREE.Camera): void
  dispose(): void
  toneMapping: THREE.ToneMapping
  toneMappingExposure: number
  shadowMap: {
    enabled: boolean
    type?: THREE.ShadowMapType | undefined
    autoUpdate?: boolean | undefined
    needsUpdate?: boolean | undefined
  }
  localClippingEnabled?: boolean | undefined
  outputColorSpace?: string | undefined
  readonly domElement?: HTMLCanvasElement | undefined
  readonly info?: RendererInfo | undefined
  compileAsync?:
    | ((scene: THREE.Object3D, camera: THREE.Camera, targetScene?: THREE.Scene) => Promise<THREE.Object3D>)
    | undefined
  initTexture?: ((texture: THREE.Texture) => void) | undefined
}

export interface CreationOptions {
  readonly antialias?: boolean | undefined
  readonly powerPreference?: "default" | "high-performance" | "low-power" | undefined
  readonly alpha?: boolean | undefined
  readonly preserveDrawingBuffer?: boolean | undefined
  readonly stencil?: boolean | undefined
  /** Force WebGPURenderer onto its WebGL 2 fallback backend for parity testing. */
  readonly forceWebGL?: boolean | undefined
}

export interface ThreeRendererApi {
  readonly renderer: AnyRenderer
  readonly backend: Backend
}

export class ThreeRenderer extends Context.Service<ThreeRenderer, ThreeRendererApi>()(
  "effect-ui-three/ThreeRenderer",
) {}

// ---------------------------------------------------------------------------
// where renderers come from
// ---------------------------------------------------------------------------

/** A renderer of `renderer`'s kind couldn't start, for `reason`. */
export class RendererUnavailable extends Schema.TaggedError<RendererUnavailable, { readonly brand: unique symbol }>()(
  "RendererUnavailable",
  {
    renderer: RendererKind,
    reason: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export interface RendererFactoryApi {
  /** Starts a renderer of `kind` on `canvas`, or fails with why it can't. */
  readonly acquire: (
    kind: RendererKind,
    canvas: HTMLCanvasElement,
    options?: CreationOptions,
  ) => Effect.Effect<ThreeRendererApi, string, Scope.Scope>
  /** Called with the runtime once a canvas runs, for tests and tools. */
  readonly onStart?: ((runtime: ThreeHost.RuntimeApi) => void) | undefined
}

const reasonOf = (cause: unknown): string => (Predicate.isError(cause) ? cause.message : String(cause))

const adaptWebGLRenderer = (renderer: THREE.WebGLRenderer): AnyRenderer => ({
  setPixelRatio: (value) => renderer.setPixelRatio(value),
  setSize: (width, height, updateStyle) => renderer.setSize(width, height, updateStyle),
  render: (scene, camera) => renderer.render(scene, camera),
  dispose: () => renderer.dispose(),
  get toneMapping() {
    return renderer.toneMapping
  },
  set toneMapping(value) {
    renderer.toneMapping = value
  },
  get toneMappingExposure() {
    return renderer.toneMappingExposure
  },
  set toneMappingExposure(value) {
    renderer.toneMappingExposure = value
  },
  get shadowMap() {
    return renderer.shadowMap
  },
  get localClippingEnabled() {
    return renderer.localClippingEnabled
  },
  set localClippingEnabled(value) {
    renderer.localClippingEnabled = value ?? false
  },
  get outputColorSpace() {
    return renderer.outputColorSpace
  },
  set outputColorSpace(value) {
    if (value !== undefined) {
      renderer.outputColorSpace = value
    }
  },
  domElement: renderer.domElement,
  info: renderer.info,
  compileAsync: (scene, camera, targetScene) => renderer.compileAsync(scene, camera, targetScene),
  initTexture: (texture) => renderer.initTexture(texture),
})

interface WebGpuLikeRenderer {
  setPixelRatio(value: number): void
  setSize(width: number, height: number, updateStyle?: boolean): void
  render(scene: THREE.Object3D, camera: THREE.Camera): void
  dispose(): void
  init(): Promise<object>
  toneMapping: THREE.ToneMapping
  toneMappingExposure: number
  shadowMap: {
    enabled: boolean
    type: THREE.ShadowMapType
    autoUpdate?: boolean
    needsUpdate?: boolean
  }
  outputColorSpace: string
  readonly domElement: HTMLCanvasElement
  readonly backend: object
  readonly info?: RendererInfo
  compileAsync?: (scene: THREE.Object3D, camera: THREE.Camera, targetScene?: THREE.Scene) => Promise<void>
}

const adaptWebGpuRenderer = (renderer: WebGpuLikeRenderer): AnyRenderer => {
  const compileAsyncFn = renderer.compileAsync

  return {
    setPixelRatio: (value) => renderer.setPixelRatio(value),
    setSize: (width, height, updateStyle) => renderer.setSize(width, height, updateStyle),
    render: (scene, camera) => renderer.render(scene, camera),
    dispose: () => renderer.dispose(),
    get toneMapping() {
      return renderer.toneMapping
    },
    set toneMapping(value) {
      renderer.toneMapping = value
    },
    get toneMappingExposure() {
      return renderer.toneMappingExposure
    },
    set toneMappingExposure(value) {
      renderer.toneMappingExposure = value
    },
    get shadowMap() {
      return renderer.shadowMap
    },
    get outputColorSpace() {
      return renderer.outputColorSpace
    },
    set outputColorSpace(value) {
      if (value !== undefined) {
        renderer.outputColorSpace = value
      }
    },
    domElement: renderer.domElement,
    info: renderer.info,
    compileAsync:
      compileAsyncFn === undefined
        ? undefined
        : (scene, camera, targetScene) => compileAsyncFn.call(renderer, scene, camera, targetScene).then(() => scene),
  }
}

/** three.js's WebGL and WebGPU renderers, with interruption-safe WebGPU init cleanup. */
export const browserRenderers: RendererFactoryApi = {
  acquire: (kind, canvas, options) => {
    if (kind === "webgl") {
      return Effect.acquireRelease(
        Effect.try({
          try: (): ThreeRendererApi => ({
            renderer: adaptWebGLRenderer(
              new THREE.WebGLRenderer({
                canvas,
                antialias: options?.antialias ?? true,
                powerPreference: options?.powerPreference ?? "default",
                alpha: options?.alpha ?? false,
                preserveDrawingBuffer: options?.preserveDrawingBuffer ?? false,
                stencil: options?.stencil ?? false,
              }),
            ),
            backend: "WebGL",
          }),
          catch: reasonOf,
        }),
        ({ renderer }) => Effect.sync(() => renderer.dispose()),
      )
    }

    return Effect.acquireRelease(
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const webgpu = yield* restore(
            Effect.tryPromise({
              try: () => import("three/webgpu"),
              catch: reasonOf,
            }),
          )

          const raw = yield* Effect.try({
            try: () => {
              const created: WebGpuLikeRenderer = new webgpu.WebGPURenderer({
                canvas,
                antialias: options?.antialias ?? true,
                alpha: options?.alpha ?? false,
                forceWebGL: options?.forceWebGL ?? false,
              })

              return created
            },
            catch: reasonOf,
          })

          yield* restore(
            Effect.tryPromise({
              try: () => raw.init(),
              catch: reasonOf,
            }),
          ).pipe(
            Effect.onInterrupt(() => Effect.sync(() => raw.dispose())),
            Effect.onError(() => Effect.sync(() => raw.dispose())),
          )

          const backend: Backend =
            Predicate.hasProperty(raw.backend, "isWebGPUBackend") && raw.backend.isWebGPUBackend === true
              ? "WebGPU"
              : "WebGL 2 (WebGPU fallback)"

          return {
            renderer: adaptWebGpuRenderer(raw),
            backend,
          }
        }),
      ),
      ({ renderer }) => Effect.sync(() => renderer.dispose()),
    )
  },
}

/** Where canvases get their renderers: three.js's by default, a stub in tests. */
export const RendererFactory = Context.Reference<RendererFactoryApi>("effect-ui-three/ThreeRenderer/RendererFactory", {
  defaultValue: () => browserRenderers,
})

export const ToneMapping = Schema.Literals(["none", "linear", "reinhard", "cineon", "aces", "agx", "neutral"])

export type ToneMapping = typeof ToneMapping.Type

/** Renderer settings that may change while it runs. Absent ones keep the default. */
export const Settings = Schema.Struct({
  shadows: Schema.optional(Schema.Boolean),
  shadowMode: Schema.optional(ShadowMode),
  shadowMapType: Schema.optional(ShadowMapType),
  toneMapping: Schema.optional(ToneMapping),
  exposure: Schema.optional(Schema.Finite),
  localClippingEnabled: Schema.optional(Schema.Boolean),
})

export type Settings = typeof Settings.Type

const toneMappings: Record<ToneMapping, THREE.ToneMapping> = {
  none: THREE.NoToneMapping,
  linear: THREE.LinearToneMapping,
  reinhard: THREE.ReinhardToneMapping,
  cineon: THREE.CineonToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
}

const shadowMapTypes: Record<ShadowMapType, THREE.ShadowMapType> = {
  basic: THREE.BasicShadowMap,
  pcf: THREE.PCFShadowMap,
  vsm: THREE.VSMShadowMap,
}

/** True when two Settings objects represent identical renderer settings. */
export const settingsEqual = (left: Settings, right: Settings): boolean =>
  left.shadows === right.shadows &&
  left.shadowMode === right.shadowMode &&
  left.shadowMapType === right.shadowMapType &&
  left.toneMapping === right.toneMapping &&
  left.exposure === right.exposure &&
  left.localClippingEnabled === right.localClippingEnabled

/** Applies `settings` to `renderer`, resetting absent ones to defaults. Returns whether anything changed. */
export const applySettings = (renderer: AnyRenderer, settings: Settings): boolean => {
  const shadowMode: ShadowMode = settings.shadowMode ?? (settings.shadows === true ? "auto" : "off")
  const shadowsEnabled = shadowMode !== "off"
  const shadowAutoUpdate = shadowMode === "auto"
  const nextShadowType = shadowMapTypes[settings.shadowMapType ?? "pcf"]
  const nextToneMapping = toneMappings[settings.toneMapping ?? "none"]
  const nextExposure = settings.exposure ?? 1
  const nextClipping = settings.localClippingEnabled ?? false

  let changed = false

  if (renderer.shadowMap.enabled !== shadowsEnabled) {
    renderer.shadowMap.enabled = shadowsEnabled
    changed = true
  }

  if (renderer.shadowMap.type !== nextShadowType) {
    renderer.shadowMap.type = nextShadowType
    changed = true
  }

  if (renderer.shadowMap.autoUpdate !== shadowAutoUpdate) {
    renderer.shadowMap.autoUpdate = shadowAutoUpdate

    if (shadowsEnabled && !shadowAutoUpdate) {
      renderer.shadowMap.needsUpdate = true
    }

    changed = true
  }

  if (renderer.toneMapping !== nextToneMapping) {
    renderer.toneMapping = nextToneMapping
    changed = true
  }

  if (renderer.toneMappingExposure !== nextExposure) {
    renderer.toneMappingExposure = nextExposure
    changed = true
  }

  if (renderer.localClippingEnabled !== undefined && renderer.localClippingEnabled !== nextClipping) {
    renderer.localClippingEnabled = nextClipping
    changed = true
  }

  return changed
}
