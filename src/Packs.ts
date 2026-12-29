/**
 * Tree-shakeable domain vocabulary packs for `@effect/ui-three`.
 * Compose with `Three.extend(Three.Core, Packs.architecture)` without pulling all of `three`.
 */
import * as THREE from "three"

export const architecture = {
  extrudeGeometry: THREE.ExtrudeGeometry,
  shapeGeometry: THREE.ShapeGeometry,
  tubeGeometry: THREE.TubeGeometry,
  latheGeometry: THREE.LatheGeometry,
  edgesGeometry: THREE.EdgesGeometry,
  batchedMesh: THREE.BatchedMesh,
  plane: THREE.Plane,
  planeHelper: THREE.PlaneHelper,
  cubeCamera: THREE.CubeCamera,
  lightProbe: THREE.LightProbe,
  color: THREE.Color,
} as const

export const characters = {
  skinnedMesh: THREE.SkinnedMesh,
  bone: THREE.Bone,
  skeleton: THREE.Skeleton,
  skeletonHelper: THREE.SkeletonHelper,
} as const

export const audio = {
  audioListener: THREE.AudioListener,
  audio: THREE.Audio,
  positionalAudio: THREE.PositionalAudio,
} as const

export const textures = {
  texture: THREE.Texture,
  canvasTexture: THREE.CanvasTexture,
  dataTexture: THREE.DataTexture,
  cubeTexture: THREE.CubeTexture,
  videoTexture: THREE.VideoTexture,
} as const
