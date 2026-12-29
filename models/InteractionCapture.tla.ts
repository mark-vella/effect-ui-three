/**
 * Formal TLA-ts model of `Interaction` multi-pointer capture, unmount detachment
 * cleanup (`onNodeDetached`), and `window.blur` cancellation invariants.
 */

type PointerId = "p1" | "p2"

type NodeId = "a" | "b"

type NodeLife = "mounted" | "detached"

type CaptureTarget = "none" | NodeId

let nodeA: NodeLife = "mounted"
let nodeB: NodeLife = "mounted"
let capture1: CaptureTarget = "none"
let capture2: CaptureTarget = "none"
let press1: CaptureTarget = "none"
let press2: CaptureTarget = "none"
let ghostDeliveries = 0

const isMounted = (node: NodeId): boolean => (node === "a" ? nodeA === "mounted" : nodeB === "mounted")

export function pointerDown(pointer: PointerId, node: NodeId): void {
  if (!isMounted(node)) {
    return
  }

  if (pointer === "p1") {
    capture1 = node
    press1 = node
  } else {
    capture2 = node
    press2 = node
  }
}

export function pointerMove(pointer: PointerId): void {
  const holder = pointer === "p1" ? capture1 : capture2

  if (holder !== "none" && !isMounted(holder)) {
    ghostDeliveries = ghostDeliveries + 1
  }
}

export function pointerUp(pointer: PointerId): void {
  if (pointer === "p1") {
    capture1 = "none"
    press1 = "none"
  } else {
    capture2 = "none"
    press2 = "none"
  }
}

export function pointerCancel(pointer: PointerId): void {
  if (pointer === "p1") {
    capture1 = "none"
    press1 = "none"
  } else {
    capture2 = "none"
    press2 = "none"
  }
}

export function detachNode(node: NodeId): void {
  if (node === "a") {
    nodeA = "detached"
  } else {
    nodeB = "detached"
  }

  if (capture1 === node) {
    capture1 = "none"
  }

  if (capture2 === node) {
    capture2 = "none"
  }

  if (press1 === node) {
    press1 = "none"
  }

  if (press2 === node) {
    press2 = "none"
  }
}

export function remountNode(node: NodeId): void {
  if (node === "a") {
    nodeA = "mounted"
  } else {
    nodeB = "mounted"
  }
}

export function windowBlur(): void {
  capture1 = "none"
  capture2 = "none"
  press1 = "none"
  press2 = "none"
}

/** Safety: no pointer capture ever points at a detached node. */
export function noStuckCaptureOnDetachedNode(): boolean {
  const ok1 = capture1 === "none" || isMounted(capture1)
  const ok2 = capture2 === "none" || isMounted(capture2)

  return ok1 && ok2
}

/** Safety: no pending click press ever points at a detached node. */
export function noDanglingPressOnDetachedNode(): boolean {
  const ok1 = press1 === "none" || isMounted(press1)
  const ok2 = press2 === "none" || isMounted(press2)

  return ok1 && ok2
}

/** Safety: zero ghost pointer moves are ever delivered to a detached node. */
export function noGhostDelivery(): boolean {
  return ghostDeliveries === 0
}
