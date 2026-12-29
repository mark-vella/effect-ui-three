/**
 * Formal TLA-ts model of `FrameLoop`'s on-demand invalidation, settling step
 * (`continueNextFrame`), and idle quiescence protocol.
 */

type Mode = "on-demand" | "always" | "manual"

let mode: Mode = "on-demand"
let invalidated = true
let continueNextFrame = false
let requested = false
let autoSteps: 0 | 1 | 2 = 0
let listening = true
let drawnFrames: 0 | 1 | 2 | 3 = 0

const needsFrames = (): boolean =>
  mode !== "manual" && (mode === "always" || invalidated || continueNextFrame || requested || autoSteps > 0)

const syncWake = (): void => {
  if (mode === "manual") {
    listening = false
  } else if (needsFrames()) {
    listening = true
  }
}

export function setMode(next: Mode): void {
  mode = next
  syncWake()
}

export function invalidate(): void {
  invalidated = true
  syncWake()
}

export function request(): void {
  requested = true
  syncWake()
}

export function addAutoStep(): void {
  if (autoSteps === 0) {
    autoSteps = 1
  } else if (autoSteps === 1) {
    autoSteps = 2
  }

  syncWake()
}

export function removeAutoStep(): void {
  if (autoSteps === 2) {
    autoSteps = 1
  } else if (autoSteps === 1) {
    autoSteps = 0
  }
}

/**
 * Advances one frame driven by AnimationFrames. `settlingStepActive` models an
 * `invalidate: "never"` spring/lerp step calling `frame.invalidate()` while moving.
 *
 * @fair
 */
export function animationFrameTick(settlingStepActive: boolean): void {
  if (!listening) {
    return
  }

  requested = false
  continueNextFrame = false

  if (settlingStepActive) {
    invalidated = true
    continueNextFrame = true
  }

  const draw = mode === "always" || mode === "manual" || invalidated || autoSteps > 0
  invalidated = false

  if (draw) {
    if (drawnFrames === 0) {
      drawnFrames = 1
    } else if (drawnFrames === 1) {
      drawnFrames = 2
    } else if (drawnFrames === 2) {
      drawnFrames = 3
    }
  }

  if (!needsFrames()) {
    listening = false
  }
}

/** Safety: manual mode never keeps an AnimationFrames listener active. */
export function manualModeNeverListens(): boolean {
  return mode !== "manual" || !listening
}

/** Safety: any pending invalidation or active auto-step in on-demand mode keeps rAF awake. */
export function onDemandDirtyAlwaysWakesLoop(): boolean {
  return mode !== "on-demand" || !(invalidated || continueNextFrame || autoSteps > 0) || listening
}

/** Safety: always mode always stays listening. */
export function alwaysModeAlwaysListens(): boolean {
  return mode !== "always" || listening
}
