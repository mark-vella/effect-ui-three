/**
 * Reference-counted GPU asset pool backed by Effect v4 `RcMap`.
 *
 * Shared textures, geometries, materials, and GLTF templates stay resident
 * across seasonal branch swaps while referenced (`refCount > 0`), and
 * deterministically run their scoped `.dispose()` finalizers once all owners
 * release and `idleTimeToLive` elapses.
 *
 * NOTE: Intentionally omits `RcMap` `capacity` because Effect's `RcMap` rejects
 * new keys with `ExceededCapacityError` rather than evicting idle entries.
 */
import * as Context from "effect/Context"
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as RcMap from "effect/RcMap"
import type * as Scope from "effect/Scope"

export interface AssetPoolStats {
  readonly activeKeys: ReadonlyArray<string>
  readonly hits: number
  readonly loads: number
  readonly disposals: number
}

export interface AssetPoolApi<A, E = never> {
  readonly acquire: (key: string) => Effect.Effect<A, E, Scope.Scope>
  readonly invalidate: (key: string) => Effect.Effect<void>
  readonly stats: () => AssetPoolStats
}

export class AssetPool extends Context.Service<AssetPool, AssetPoolApi<unknown, unknown>>()(
  "effect-ui-three/AssetPool",
) {}

export interface MakeAssetPoolOptions<A, E, R> {
  readonly lookup: (key: string) => Effect.Effect<A, E, R | Scope.Scope>
  readonly idleTimeToLive?: Duration.Input | undefined
  readonly onDispose?: ((key: string, asset: A) => void) | undefined
}

/** Creates a typed reference-counted `AssetPoolApi` tied to the caller's `Scope`. */
export const make = <A, E = never, R = never>(
  options: MakeAssetPoolOptions<A, E, R>,
): Effect.Effect<AssetPoolApi<A, E>, never, R | Scope.Scope> =>
  Effect.gen(function* () {
    const active = new Set<string>()
    let hits = 0
    let loads = 0
    let disposals = 0

    const map = yield* RcMap.make({
      idleTimeToLive: options.idleTimeToLive,
      lookup: Effect.fnUntraced(function* (key: string) {
        loads += 1
        const asset = yield* options.lookup(key)
        active.add(key)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            active.delete(key)
            disposals += 1
            options.onDispose?.(key, asset)
          }),
        )

        return asset
      }),
    })

    return {
      acquire: (key) =>
        Effect.suspend(() => {
          if (active.has(key)) {
            hits += 1
          }

          return RcMap.get(map, key)
        }),
      invalidate: (key) => RcMap.invalidate(map, key),
      stats: () => ({
        activeKeys: Array.from(active),
        hits,
        loads,
        disposals,
      }),
    }
  })

/** Provides an `AssetPool` service as a scoped `Layer`. */
export const layer = <A, E, R>(options: MakeAssetPoolOptions<A, E, R>): Layer.Layer<AssetPool, never, R> =>
  Layer.effect(
    AssetPool,
    // SAFETY: erases concrete `<A, E>` to the generic `AssetPool` service tag.
    make(options) as Effect.Effect<AssetPoolApi<unknown, unknown>, never, R | Scope.Scope>,
  )
