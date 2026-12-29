/**
 * Every class `three` exports that can be a tag: subclasses of `Object3D`,
 * `Material`, `BufferGeometry`, `Texture`, `Plane`, `Skeleton`, `Color`, and the fogs.
 *
 * **This imports all of three.js.** For production apps, prefer `Three.Core`
 * composed via `Three.extend` / `Three.merge` with tree-shakeable packs.
 */
import * as THREE from "three"

import * as Three from "./Three.ts"

type Exports = typeof THREE

type Base =
  | THREE.Object3D
  | THREE.Material
  | THREE.BufferGeometry
  | THREE.Texture
  | THREE.Fog
  | THREE.FogExp2
  | THREE.Plane
  | THREE.Skeleton
  | THREE.Color

/** The tags of every class `three` exports that can be one. */
export type Catalogue = {
  readonly [
    K in keyof Exports as Exports[K] extends new (...args: ReadonlyArray<any>) => Base
      ? Uncapitalize<K & string>
      : never
  ]: Exports[K]
}

const bases: ReadonlyArray<Three.Ctor> = [
  THREE.Object3D,
  THREE.Material,
  THREE.BufferGeometry,
  THREE.Texture,
  THREE.Fog,
  THREE.FogExp2,
  THREE.Plane,
  THREE.Skeleton,
  THREE.Color,
]

const qualifies = (value: unknown): value is Three.Ctor =>
  typeof value === "function" && bases.some((base) => value === base || value.prototype instanceof base)

const buildCatalogue = (): Catalogue => {
  const entries: Array<readonly [string, Three.Ctor]> = []

  for (const [exportName, value] of Object.entries(THREE)) {
    if (!qualifies(value) || exportName.length === 0) {
      continue
    }

    const first = exportName.slice(0, 1).toLowerCase()
    entries.push([first + exportName.slice(1), value])
  }

  // SAFETY: every entry passed `qualifies` and maps `Uncapitalize<K>` to `Exports[K]`.
  return Object.fromEntries(entries) as Catalogue
}

export const catalogue: Catalogue = buildCatalogue()

/** The vocabulary of every class `three` exports that can be a tag. */
export const All: Three.Vocabulary<Catalogue> = Three.make(catalogue)
