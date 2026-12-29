/**
 * The frame loop: per-frame work beside the Elm loop, not inside it.
 *
 * A step mutates nodes directly and sends no message, so a spinning mesh
 * costs one function call per frame rather than an `update`, a view and a
 * diff. The Model holds intent, such as a speed or a target; steps apply the
 * motion.
 *
 * **Canonical stage DAG:**
 * `Input -> FixedSim -> Update -> Lighting -> Cull -> BeforeRender -> Render`
 *
 * **Zero-fiber options:**
 * - `FrameLoop.system` registers a Layer-scoped batch SoA step (0 per-entity fibers).
 * - `FrameLoop.stepScoped` registers a per-node step via `Scope.addFinalizer` (0 resident fibers).
 * - `FrameLoop.compose` fuses multiple behaviors on one `Object3D` without wrapper `h.group`s.
 */
import * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import type * as Command from "effect/ui/Command"
import * as Component from "effect/ui/Component"
import * as Mount from "effect/ui/Mount"
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription"

// ---------------------------------------------------------------------------
// models
// ---------------------------------------------------------------------------

/** What a step gets each frame. The loop reuses one object; don't keep it. */
export interface Frame {
  /** Seconds since the last frame, or the stage's fixed step. */
  readonly delta: number
  /** Seconds since the loop started. */
  readonly elapsed: number
  /** Draws this frame AND keeps the loop alive for the next frame while settling. */
  readonly invalidate: () => void
  /** Marks shadow maps dirty for `shadowMode: "on-demand"` renderers. */
  readonly invalidateShadows: () => void
}

export type Step = (frame: Frame) => void

export type RenderMode = "on-demand" | "always" | "manual"

export interface Stage {
  readonly name: string
  readonly before: ReadonlyArray<Stage>
  readonly after: ReadonlyArray<Stage>
  /**
   * Runs the stage's steps for a frame: once, several times with a fixed
   * delta, or not at all. Without it they run once.
   */
  readonly run: ((frame: Frame, runSteps: (delta?: number) => void) => void) | undefined
}

/** Defines a stage. Stages are values, so two libraries' stages never collide. */
export const stage = (
  name: string,
  options?: {
    readonly before?: ReadonlyArray<Stage> | undefined
    readonly after?: ReadonlyArray<Stage> | undefined
    readonly run?: Stage["run"] | undefined
  },
): Stage => ({
  name,
  before: options?.before ?? [],
  after: options?.after ?? [],
  run: options?.run,
})

export interface FixedStage {
  readonly stage: Stage
  readonly alpha: () => number
}

/** Creates a fixed-timestep accumulator stage (e.g. 60 Hz or 120 Hz physics/navigation). */
export const fixedStage = (
  name: string,
  options: {
    readonly hz: number
    readonly maxSubsteps?: number | undefined
    readonly before?: ReadonlyArray<Stage> | undefined
    readonly after?: ReadonlyArray<Stage> | undefined
  },
): FixedStage => {
  const stepSeconds = 1 / options.hz
  const maxSubsteps = options.maxSubsteps ?? 5
  let accumulator = 0
  let currentAlpha = 0

  const created = stage(name, {
    before: options.before,
    after: options.after,
    run: (frame, runSteps) => {
      accumulator += frame.delta
      let substeps = 0

      while (accumulator >= stepSeconds && substeps < maxSubsteps) {
        runSteps(stepSeconds)
        accumulator -= stepSeconds
        substeps += 1
      }

      if (substeps === maxSubsteps && accumulator > stepSeconds) {
        accumulator = 0
      }

      currentAlpha = accumulator / stepSeconds
    },
  })

  return { stage: created, alpha: () => currentAlpha }
}

/** Where steps run by default, before rendering. */
export const Update: Stage = stage("update")

/** Where input is read, before `Update`: coalesced pointer moves & held keys. */
export const Input: Stage = stage("input", { before: [Update] })

/** Fixed-timestep simulation stage between `Input` and `Update`. */
export const FixedSim: Stage = stage("fixed-sim", { after: [Input], before: [Update] })

/** Where dynamic sun/sky/shadow-dirty synchronization runs after `Update`. */
export const Lighting: Stage = stage("lighting", { after: [Update] })

/** Where room/portal occlusion culling runs after `Lighting`. */
export const Cull: Stage = stage("cull", { after: [Lighting] })

/** Where pre-render FBO passes, overlays, and instance flushes run right before `Render`. */
export const BeforeRender: Stage = stage("before-render", { after: [Cull] })

/** Where the canvas draws the scene. It runs only on frames that should draw. */
export const Render: Stage = stage("render", { after: [BeforeRender] })

export interface StepOptions {
  readonly stage?: Stage | undefined
  /** Lower runs first within a stage. */
  readonly order?: number | undefined
  /**
   * `"always"`, the default, draws every frame while the step runs. A step
   * that settles takes `"never"` and calls `frame.invalidate()` while it
   * still moves something.
   */
  readonly invalidate?: "always" | "never" | undefined
  /** Called with what the step threw. The step is removed first. */
  readonly onError?: ((cause: unknown) => void) | undefined
}

export interface Stats {
  readonly frames: number
  readonly drawn: number
  readonly steps: number
  readonly listening: boolean
  readonly shadowInvalidations: number
}

export interface FrameLoopApi {
  readonly mode: () => RenderMode
  readonly setMode: (mode: RenderMode) => void
  /** Adds a step and returns its removal. */
  readonly add: (step: Step, options?: StepOptions) => () => void
  /** Asks for the next frame to be drawn. */
  readonly invalidate: () => void
  /** Marks shadow maps dirty and requests a frame. */
  readonly invalidateShadows: () => void
  /** Consumes the shadow-dirty flag (returns true if shadows should re-render). */
  readonly consumeShadowsDirty: () => boolean
  /**
   * Asks for one more frame without drawing it, so steps run: a coalesced
   * pointer move waiting in `Input`, for one.
   */
  readonly request: () => void
  /**
   * Runs one frame with `delta` in seconds and returns whether it drew. The
   * frame source calls it; tests and manual mode call it directly.
   */
  readonly advance: (delta: number) => boolean
  readonly stats: () => Stats
  /** Stops listening for frames. */
  readonly close: () => void
}

export class FrameLoop extends Context.Service<FrameLoop, FrameLoopApi>()("effect-ui-three/FrameLoop") {}

declare module "effect/ui/Command" {
  interface FrameworkServices {
    readonly ThreeFrameLoop: FrameLoop
  }
}

// ---------------------------------------------------------------------------
// loop
// ---------------------------------------------------------------------------

interface Entry {
  readonly step: Step
  readonly stage: Stage
  readonly order: number
  readonly seq: number
  readonly auto: boolean
  readonly onError: ((cause: unknown) => void) | undefined
  removed: boolean
}

interface StageBucket {
  readonly stage: Stage
  readonly entries: Array<Entry>
  readonly afterRender: boolean
}

/** Orders stages by their constraints, keeping first-seen order otherwise. */
const sortStages = (seeds: Iterable<Stage>): Array<Stage> => {
  const all: Array<Stage> = []
  const seen = new Set<Stage>()

  const visit = (current: Stage): void => {
    if (seen.has(current)) {
      return
    }

    seen.add(current)
    all.push(current)

    for (const other of current.before) {
      visit(other)
    }

    for (const other of current.after) {
      visit(other)
    }
  }

  for (const seed of seeds) {
    visit(seed)
  }

  const edges = new Map<Stage, Set<Stage>>(all.map((current) => [current, new Set<Stage>()]))

  for (const current of all) {
    const outgoing = edges.get(current)

    if (outgoing !== undefined) {
      for (const later of current.before) {
        outgoing.add(later)
      }
    }

    for (const earlier of current.after) {
      const earlierOutgoing = edges.get(earlier)

      if (earlierOutgoing !== undefined) {
        earlierOutgoing.add(current)
      }
    }
  }

  const incoming = new Map<Stage, number>(all.map((current) => [current, 0]))

  for (const targets of edges.values()) {
    for (const target of targets) {
      incoming.set(target, (incoming.get(target) ?? 0) + 1)
    }
  }

  const ready = all.filter((current) => incoming.get(current) === 0)
  const sorted: Array<Stage> = []

  while (ready.length > 0) {
    const current = ready.shift()

    if (current === undefined) {
      break
    }

    sorted.push(current)
    const outgoing = edges.get(current)

    if (outgoing !== undefined) {
      for (const target of outgoing) {
        const nextCount = (incoming.get(target) ?? 0) - 1
        incoming.set(target, nextCount)

        if (nextCount === 0) {
          ready.push(target)
        }
      }
    }
  }

  if (sorted.length !== all.length) {
    throw new Error("frame loop: stage constraints form a cycle")
  }

  return sorted
}

const buildBuckets = (
  ordered: ReadonlyArray<Stage>,
  existing: ReadonlyMap<Stage, Array<Entry>>,
): Array<StageBucket> => {
  let seenRender = false

  return ordered.map((current) => {
    const afterRender = seenRender

    if (current === Render) {
      seenRender = true
    }

    return {
      stage: current,
      entries: existing.get(current) ?? [],
      afterRender,
    }
  })
}

export interface MakeOptions {
  readonly mode?: RenderMode | undefined
  /** Where frames come from. Without one, only `advance` runs frames. */
  readonly frames?: HtmlSubscription.AnimationFrames | undefined
  /** Maximum frame delta in seconds when driven by AnimationFrames (default `0.05`). */
  readonly maxDelta?: number | undefined
  /** Fallback error sink for uncaught step errors without per-step `onError`. */
  readonly onError?: ((cause: unknown) => void) | undefined
}

const defaultReportError: (cause: unknown) => void = () => {}

export const make = (options?: MakeOptions): FrameLoopApi => {
  let mode: RenderMode = options?.mode ?? "on-demand"
  const frames = options?.frames
  const maxDelta = options?.maxDelta ?? 0
  const fallbackOnError = options?.onError ?? defaultReportError

  const initialStages = sortStages([Input, FixedSim, Update, Lighting, Cull, BeforeRender, Render])
  let buckets: Array<StageBucket> = buildBuckets(initialStages, new Map())
  let knownStages = new Set<Stage>(initialStages)
  let pending: Array<Entry> = []
  let removedSome = false
  let active = 0
  let autoCount = 0
  let seq = 0

  let invalidated = true
  let continueNextFrame = false
  let shadowsDirty = true
  let shadowInvalidations = 1
  let requested = false
  let elapsed = 0
  let frameCount = 0
  let drawn = 0
  let inAdvance = false

  const frame = {
    delta: 0,
    elapsed: 0,
    invalidate: () => {
      invalidated = true

      if (inAdvance) {
        continueNextFrame = true
      } else {
        wake()
      }
    },
    invalidateShadows: () => {
      shadowsDirty = true
      shadowInvalidations += 1
      invalidated = true

      if (inAdvance) {
        continueNextFrame = true
      } else {
        wake()
      }
    },
  }

  // frame source ------------------------------------------------------------

  let unlisten: (() => void) | undefined
  let last = 0

  const needsFrames = (): boolean =>
    frames !== undefined &&
    mode !== "manual" &&
    (mode === "always" || invalidated || continueNextFrame || requested || autoCount > 0 || pending.length > 0)

  const stop = (): void => {
    if (unlisten === undefined) {
      return
    }

    const cancel = unlisten
    unlisten = undefined
    cancel()
  }

  const wake = (): void => {
    if (unlisten !== undefined || !needsFrames() || frames === undefined) {
      return
    }

    // Measured from now, so a resumed loop doesn't see the idle time as delta.
    last = frames.now()
    unlisten = frames.listen((time) => {
      const rawDelta = Math.max(0, time - last) / 1000
      const delta = maxDelta > 0 ? Math.min(rawDelta, maxDelta) : rawDelta
      last = time
      advance(delta)

      if (!needsFrames()) {
        stop()
      }
    })
  }

  // registration -------------------------------------------------------------

  const settle = (): void => {
    if (pending.length === 0) {
      return
    }

    let needsResort = false

    for (const entry of pending) {
      if (!knownStages.has(entry.stage)) {
        needsResort = true
        break
      }
    }

    if (needsResort) {
      const existing = new Map<Stage, Array<Entry>>(buckets.map((bucket) => [bucket.stage, bucket.entries]))
      const ordered = sortStages([...buckets.map((bucket) => bucket.stage), ...pending.map((entry) => entry.stage)])
      buckets = buildBuckets(ordered, existing)
      knownStages = new Set(ordered)
    }

    const touched = new Set<StageBucket>()
    const byStage = new Map<Stage, StageBucket>(buckets.map((bucket) => [bucket.stage, bucket]))

    for (const entry of pending) {
      if (entry.removed) {
        continue
      }

      const bucket = byStage.get(entry.stage)

      if (bucket !== undefined) {
        bucket.entries.push(entry)
        touched.add(bucket)
      }
    }

    pending = []

    for (const bucket of touched) {
      bucket.entries.sort((left, right) => left.order - right.order || left.seq - right.seq)
    }
  }

  const compact = (): void => {
    if (!removedSome) {
      return
    }

    removedSome = false

    for (const bucket of buckets) {
      if (bucket.entries.some((entry) => entry.removed)) {
        const kept = bucket.entries.filter((entry) => !entry.removed)
        bucket.entries.length = 0

        for (const item of kept) {
          bucket.entries.push(item)
        }
      }
    }
  }

  const remove = (entry: Entry): void => {
    if (entry.removed) {
      return
    }

    entry.removed = true
    removedSome = true
    active -= 1

    if (entry.auto) {
      autoCount -= 1
    }
  }

  const add: FrameLoopApi["add"] = (stepFn, stepOptions) => {
    const targetStage = stepOptions?.stage ?? Update

    const entry: Entry = {
      step: stepFn,
      stage: targetStage,
      order: stepOptions?.order ?? 0,
      seq: seq++,
      auto: (stepOptions?.invalidate ?? "always") === "always",
      onError: stepOptions?.onError,
      removed: false,
    }

    pending.push(entry)
    active += 1

    if (entry.auto) {
      autoCount += 1
    }

    wake()

    return () => remove(entry)
  }

  // frames -------------------------------------------------------------------

  const runEntries = (entries: ReadonlyArray<Entry>): void => {
    for (const entry of entries) {
      if (entry.removed) {
        continue
      }

      try {
        entry.step(frame)
      } catch (error) {
        remove(entry)
        ;(entry.onError ?? fallbackOnError)(error)
      }
    }
  }

  const advance = (delta: number): boolean => {
    requested = false
    continueNextFrame = false
    inAdvance = true
    let draw = false

    try {
      settle()
      elapsed += delta
      frame.elapsed = elapsed

      for (const bucket of buckets) {
        const current = bucket.stage

        if (current === Render) {
          draw = mode === "always" || mode === "manual" || invalidated || autoCount > 0
          invalidated = false

          if (!draw) {
            continue
          }
        } else if (bucket.afterRender && !draw) {
          continue
        }

        frame.delta = delta

        if (current.run === undefined) {
          runEntries(bucket.entries)
        } else {
          current.run(frame, (fixed) => {
            const previousDelta = frame.delta
            frame.delta = fixed ?? delta
            runEntries(bucket.entries)
            frame.delta = previousDelta
          })
        }
      }

      compact()
      frameCount += 1

      if (draw) {
        drawn += 1
      }
    } finally {
      inAdvance = false
    }

    return draw
  }

  // The first frame draws.
  wake()

  return {
    mode: () => mode,
    setMode(next) {
      mode = next

      if (mode === "manual") {
        stop()
      } else {
        wake()
      }
    },
    add,
    invalidate() {
      invalidated = true
      wake()
    },
    invalidateShadows() {
      shadowsDirty = true
      shadowInvalidations += 1
      invalidated = true
      wake()
    },
    consumeShadowsDirty() {
      const wasDirty = shadowsDirty
      shadowsDirty = false

      return wasDirty
    },
    request() {
      requested = true
      wake()
    },
    advance,
    stats: () => ({
      frames: frameCount,
      drawn,
      steps: active,
      listening: unlisten !== undefined,
      shadowInvalidations,
    }),
    close: stop,
  }
}

/** Provides `loop` as the `FrameLoop` service. */
export const layerFrom = (loop: FrameLoopApi): Layer.Layer<FrameLoop> => Layer.succeed(FrameLoop, loop)

/**
 * A loop fed by `HtmlSubscription.AnimationFrames`, closed with the Layer. It
 * gets no frames where nothing provides the reference.
 */
export const layer = (options?: {
  readonly mode?: RenderMode | undefined
  readonly maxDelta?: number | undefined
}): Layer.Layer<FrameLoop> =>
  Layer.effect(
    FrameLoop,
    Effect.gen(function* () {
      const frames = yield* HtmlSubscription.AnimationFrames

      return yield* Effect.acquireRelease(
        Effect.sync(() => make({ mode: options?.mode, maxDelta: options?.maxDelta, frames })),
        (loop) => Effect.sync(loop.close),
      )
    }),
  )

// ---------------------------------------------------------------------------
// author API
// ---------------------------------------------------------------------------

/**
 * Registers a Layer-scoped batch simulation system on `FrameLoop` with ZERO per-entity fibers.
 */
export const system = <R = never>(
  options: StepOptions,
  makeStep: Effect.Effect<Step, never, R | Scope.Scope>,
): Layer.Layer<never, never, FrameLoop | Exclude<R, Scope.Scope>> =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const loop = yield* FrameLoop
      const stepFn = yield* makeStep
      yield* Effect.acquireRelease(
        Effect.sync(() => loop.add(stepFn, options)),
        (removeStep) => Effect.sync(removeStep),
      )
    }),
  )

/**
 * Defines a zero-resident-fiber mount that registers a step on `FrameLoop`
 * tied to the mount's `Scope` and exits immediately. Read dynamic state via
 * a mounted `AtomRegistry` `Node` or mutable ref.
 */
export const stepScoped = <Node, R = never>(
  name: string,
  options: {
    readonly stage?: Stage | undefined
    readonly order?: number | undefined
    readonly invalidate?: "always" | "never" | undefined
    readonly onError?: ((cause: unknown) => void) | undefined
  },
  setup: (node: Node) => Effect.Effect<Step, never, R | Scope.Scope>,
) =>
  Mount.make(name, { args: {} }, (node: Node) =>
    Effect.gen(function* () {
      const loop = yield* FrameLoop
      const scope = yield* Effect.scope
      const run = yield* setup(node)
      const removeStep = loop.add(run, options)
      yield* Scope.addFinalizer(scope, Effect.sync(removeStep))

      return Component.noop
    }),
  )

/**
 * Composes multiple step setups onto ONE element mount without wrapper `h.group`s.
 */
export const compose = <const In extends Command.ArgsInput, Node, R = never>(
  name: string,
  options: {
    readonly args: In
  },
  setups: ReadonlyArray<{
    readonly stage?: Stage | undefined
    readonly order?: number | undefined
    readonly invalidate?: "always" | "never" | undefined
    readonly setup: (node: Node, args: () => Command.ArgsOf<In>) => Effect.Effect<Step, never, R>
  }>,
) =>
  Mount.make(name, { args: options.args }, (node: Node, initial, changes) =>
    Effect.gen(function* () {
      let current = initial
      const loop = yield* FrameLoop
      const failed = yield* Deferred.make<never>()
      const steps: Array<{ readonly run: Step; readonly options: StepOptions }> = []

      for (const spec of setups) {
        const run = yield* spec.setup(node, () => current)
        steps.push({
          run,
          options: {
            stage: spec.stage,
            order: spec.order,
            invalidate: spec.invalidate,
            onError: (cause) => {
              Deferred.doneUnsafe(failed, Effect.die(cause))
            },
          },
        })
      }

      return yield* Effect.acquireUseRelease(
        Effect.sync(() => steps.map((item) => loop.add(item.run, item.options))),
        () =>
          Effect.raceFirst(
            Stream.runForEach(changes, (next) =>
              Effect.sync(() => {
                current = next
              }),
            ).pipe(Effect.andThen(Effect.never)),
            Deferred.await(failed),
          ),
        (removals) =>
          Effect.sync(() => {
            for (const removeStep of removals) {
              removeStep()
            }
          }),
      )
    }),
  )

/**
 * Defines a mount that runs a step on its node every frame for as long as
 * the element lives.
 *
 * `setup` runs once, as an Effect that may use services, and returns the
 * step. It gets the node and `args()`, which reads the latest args without a
 * re-render. A step that throws is removed and fails the mount, which fails
 * the component that rendered it.
 */
export const step = <const In extends Command.ArgsInput, Node, R = never>(
  name: string,
  options: {
    readonly args: In
    readonly stage?: Stage | undefined
    readonly order?: number | undefined
    readonly invalidate?: "always" | "never" | undefined
  },
  setup: (node: Node, args: () => Command.ArgsOf<In>) => Effect.Effect<Step, never, R>,
) =>
  Mount.make(name, { args: options.args }, (node: Node, initial, changes) =>
    Effect.gen(function* () {
      let current = initial
      const loop = yield* FrameLoop
      const run = yield* setup(node, () => current)
      const failed = yield* Deferred.make<never>()
      const hasArgs = Object.keys(options.args).length > 0

      return yield* Effect.acquireUseRelease(
        Effect.sync(() =>
          loop.add(run, {
            stage: options.stage,
            order: options.order,
            invalidate: options.invalidate,
            onError: (cause) => {
              Deferred.doneUnsafe(failed, Effect.die(cause))
            },
          }),
        ),
        () =>
          hasArgs
            ? Effect.raceFirst(
                Stream.runForEach(changes, (next) =>
                  Effect.sync(() => {
                    current = next
                  }),
                ).pipe(Effect.andThen(Effect.never)),
                Deferred.await(failed),
              )
            : Deferred.await(failed),
        (removeStep) => Effect.sync(removeStep),
      )
    }),
  )
