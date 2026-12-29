#!/usr/bin/env node
/**
 * Runs every gate, reports all of them, and fails when one failed.
 *
 *   node tools/gate/run.ts check   typecheck, lint, format. Seconds.
 *   node tools/gate/run.ts gate    check, tests, models, the project's own `gate:*` scripts, then the fence.
 *
 * Every step is a `package.json` script. A step runs when it applies:
 *   test      when the script exists.
 *   verify    when the project has a `*.tla.ts` model. `tla` exits 1 without one.
 *   gate:*    every script with that prefix. A project adds a gate this way, and edits no reference script.
 *
 * In GitHub Actions a failed step also becomes an annotation that holds the end of its output. `gh run view <id>` then
 * prints the cause, and nobody has to search the log.
 */

import { spawn } from "node:child_process"
import { once } from "node:events"
import { globSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { setTimeout } from "node:timers/promises"
import { stripVTControlCharacters } from "node:util"

const ROOT = resolve(import.meta.dirname, "../..")
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"))
const scripts: ReadonlyArray<string> = Object.keys(manifest.scripts ?? {})
const manager = String(manifest.packageManager ?? "pnpm").replace(/@.*$/, "")
const inActions = process.env["GITHUB_ACTIONS"] === "true"
/** Characters of output in an annotation, counted from the end, where a tool says what failed. */
const TAIL = 4000
/** Milliseconds to wait for the last output once a step has ended. */
const DRAIN = 1000

const hasModel = (): boolean =>
  globSync("**/*.tla.ts", {
    cwd: ROOT,
    exclude: (entry) => /(?:^|[\\/])(?:node_modules|repos|tools|\.git)$/.test(typeof entry === "string" ? entry : entry.name),
  }).length > 0

const check = ["typecheck", "lint", "fmt:check"]

const steps = {
  check,
  gate: [
    ...check,
    ...(scripts.includes("test") ? ["test"] : []),
    ...(hasModel() ? ["verify"] : []),
    ...scripts.filter((name) => name.startsWith("gate:")),
    // Last, because it plants files that the other steps would read.
    "fence",
  ],
}

const mode = process.argv[2] === "check" ? "check" : "gate"

interface Result {
  readonly passed: boolean
  readonly seconds: string
  readonly step: string
}

/** Escapes text for a workflow command, which ends at the first line break. */
const escapeCommand = (text: string): string =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")

/** Escapes a value in the first part of a workflow command, where `:` and `,` have a meaning. */
const escapeProperty = (text: string): string => escapeCommand(text).replaceAll(":", "%3A").replaceAll(",", "%2C")

const runStep = async (step: string): Promise<Result> => {
  const started = Date.now()
  const child = spawn(manager, ["run", step], {
    cwd: ROOT,
    shell: process.platform === "win32",
    stdio: ["inherit", inActions ? "pipe" : "inherit", inActions ? "pipe" : "inherit"],
  })
  const closed = once(child, "close")
  let tail = ""

  // Copied while the step runs, so a job that times out still shows how far it got.
  for (const [from, to] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ] as const) {
    from?.setEncoding("utf8").on("data", (text: string) => {
      to.write(text)
      tail = `${tail}${text}`.slice(-TAIL * 4)
    })
  }

  const [status] = await once(child, "exit")

  // A process that the step left behind keeps the pipes open. Read what is left, but do not wait for that process.
  await Promise.race([closed, setTimeout(DRAIN, undefined, { ref: false })])
  child.stdout?.destroy()
  child.stderr?.destroy()

  const passed = status === 0

  if (!passed && inActions) {
    const output = stripVTControlCharacters(tail).trim().slice(-TAIL)

    const title = escapeProperty(`${step} failed`)
    const message = escapeCommand(`${output}\nrerun: ${manager} run ${step}`)

    process.stdout.write(`\n::error title=${title}::${message}\n`)
  }

  return { passed, seconds: ((Date.now() - started) / 1000).toFixed(1), step }
}

const results: Array<Result> = []

// One at a time: they share the CPU, and the fence plants files that the others would read.
for (const step of steps[mode]) results.push(await runStep(step))

const failed = results.filter(({ passed }) => !passed)

const lines = results.map(({ passed, seconds, step }) => `  ${passed ? "pass" : "FAIL"}  ${step} (${seconds} s)`)

process.stdout.write(`\n${mode}\n${lines.join("\n")}\n`)

if (failed.length > 0) {
  const reruns = failed.map(({ step }) => `  rerun: ${manager} run ${step}`)

  process.stdout.write(`${failed.length} of ${results.length} failed\n${reruns.join("\n")}\n`)
  process.exitCode = 1
}
