import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Function from "effect/Function"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"

import * as NodeServices from "@effect/platform-node/NodeServices"
import { assert, layer } from "@effect/vitest"

// Reference code. Add a folder here only when another runner owns its tests, such as Playwright.
const NOT_VITEST = /^(?:repos|tools)\//u
const TEST_FILE = /\.(?:test|spec|integration|e2e)\.[cm]?[jt]sx?$/u
const PINNED = /^(?:catalog:\w+|workspace:\S+|\d+\.\d+\.\d+(?:[-+][\w.-]+)?)$/u

const Dependencies = Schema.Record(Schema.String, Schema.String).pipe(Schema.optionalKey)

const decodeManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      dependencies: Dependencies,
      devDependencies: Dependencies,
      optionalDependencies: Dependencies,
    }),
  ),
)

const decodeCollected = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ file: Schema.String }))),
)

/** Lists tracked files and new files that git does not ignore, relative to the root. */
const listFiles = Effect.fn("workspace.listFiles")(function* (pattern: RegExp) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  const files = yield* spawner.lines(
    ChildProcess.make("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--deduplicate"], {
      forceKillAfter: "1 second",
    }),
  )

  return Array.filter(files, (file) => pattern.test(file) && !NOT_VITEST.test(file))
})

layer(NodeServices.layer)("workspace", (it) => {
  it.effect("collects every test file in a Vitest project", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const onDisk = yield* listFiles(TEST_FILE).pipe(Effect.flatMap(Effect.filter(fs.exists, { concurrency: 8 })))

      const collected = yield* spawner
        .string(
          ChildProcess.make("node", ["node_modules/vitest/vitest.mjs", "list", "--filesOnly", "--json"], {
            forceKillAfter: "1 second",
          }),
        )
        .pipe(Effect.flatMap(decodeCollected))

      const missed = Array.filter(onDisk, (path) => !Array.some(collected, ({ file }) => file.endsWith(`/${path}`)))

      assert.include(onDisk, "test/workspace.test.ts")
      assert.deepStrictEqual(
        missed,
        [],
        `No project in vitest.config.ts includes these, so they never run: ${missed.join(", ")}`,
      )
    }),
  )

  it.effect("pins every dependency", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const paths = yield* listFiles(/(?:^|\/)package\.json$/u)

      const manifests = yield* Effect.forEach(
        paths,
        (path) =>
          fs.readFileString(path).pipe(
            Effect.flatMap(decodeManifest),
            Effect.map((manifest) => ({ manifest, path })),
          ),
        { concurrency: 8 },
      )

      const workspaceNames = Function.pipe(
        manifests,
        Array.map(({ manifest }) => manifest.name),
        (names) => new Set(names),
      )

      const loose = Array.flatMap(manifests, ({ manifest, path }) =>
        Function.pipe(
          { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies },
          Record.toEntries,
          Array.filter(([name, version]) => !workspaceNames.has(name) && !PINNED.test(version)),
          Array.map(([name, version]) => `${path}: ${name}@${version}`),
        ),
      )

      assert.include(paths, "package.json")
      assert.deepStrictEqual(loose, [], `Move these to a named catalog, or write them exactly: ${loose.join(", ")}`)
    }),
  )
})
