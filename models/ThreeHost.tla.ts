/**
 * Formal TLA-ts model of `ThreeHost` flush-deferred disposal, same-flush move
 * survival, and scope-close `disposeAll` safety (`noDoubleDispose`, `noUseAfterDispose`).
 */

type NodeId = "n1" | "n2"

type Life = "unborn" | "alive" | "disposed"

let life1: Life = "unborn"
let life2: Life = "unborn"
let inScene1 = false
let inScene2 = false
let detached1 = false
let detached2 = false
let disposeCount1: 0 | 1 | 2 = 0
let disposeCount2: 0 | 1 | 2 = 0

export function createAndMount(node: NodeId): void {
  if (node === "n1" && life1 === "unborn") {
    life1 = "alive"
    inScene1 = true
    detached1 = false
  } else if (node === "n2" && life2 === "unborn") {
    life2 = "alive"
    inScene2 = true
    detached2 = false
  }
}

export function removeNode(node: NodeId): void {
  if (node === "n1" && life1 === "alive" && inScene1) {
    inScene1 = false
    detached1 = true
  } else if (node === "n2" && life2 === "alive" && inScene2) {
    inScene2 = false
    detached2 = true
  }
}

/** Models same-flush `insertBefore` reparenting: cancels pending disposal! */
export function reinsertBeforeCommit(node: NodeId): void {
  if (node === "n1" && life1 === "alive" && detached1) {
    inScene1 = true
    detached1 = false
  } else if (node === "n2" && life2 === "alive" && detached2) {
    inScene2 = true
    detached2 = false
  }
}

export function commitFlush(): void {
  if (detached1) {
    if (life1 === "alive" && !inScene1) {
      life1 = "disposed"
      disposeCount1 = disposeCount1 === 0 ? 1 : 2
    }

    detached1 = false
  }

  if (detached2) {
    if (life2 === "alive" && !inScene2) {
      life2 = "disposed"
      disposeCount2 = disposeCount2 === 0 ? 1 : 2
    }

    detached2 = false
  }
}

export function disposeAll(): void {
  if (life1 === "alive") {
    inScene1 = false
    life1 = "disposed"
    disposeCount1 = disposeCount1 === 0 ? 1 : 2
  }

  if (life2 === "alive") {
    inScene2 = false
    life2 = "disposed"
    disposeCount2 = disposeCount2 === 0 ? 1 : 2
  }

  detached1 = false
  detached2 = false
}

/** Safety: no owned object is ever disposed more than once. */
export function noDoubleDispose(): boolean {
  return disposeCount1 <= 1 && disposeCount2 <= 1
}

/** Safety: every node attached to the Three.js scene is alive (never use-after-dispose). */
export function sceneNodesAlwaysAlive(): boolean {
  return (!inScene1 || life1 === "alive") && (!inScene2 || life2 === "alive")
}

/** Safety: no node is simultaneously in the scene and marked detached. */
export function notBothInSceneAndDetached(): boolean {
  return !(inScene1 && detached1) && !(inScene2 && detached2)
}
