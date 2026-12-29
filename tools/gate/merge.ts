#!/usr/bin/env node
/**
 * Merges a pull request into the default branch, only when every check on its newest commit passed. Runs on Node and `gh` alone.
 *
 *   pnpm run merge 12        Checks only.
 *   pnpm run merge 12 now    Checks, then merges with a merge commit.
 *
 * `now` is a word and not a flag, because npm keeps a flag for itself unless `--` comes first.
 *
 * What it refuses:
 *   1. A draft, a conflict or a pull request that GitHub has not tested for one, or a base that is not the default branch. In a stack, merge the one below first.
 *   2. A check run that is still going, or whose latest run did not succeed. A skipped or neutral run did not succeed.
 *   3. A required check that never ran. `.github/required-checks.json` lists them as `"<workflow>/<job>"`. Without that
 *      file, one job named `gate` is required, in any workflow.
 *   4. A commit pushed after the checks were read. GitHub compares the commit and refuses the merge.
 *
 * GitHub refuses the same things with a ruleset, but not on a private repository without a paid plan. This is a tripwire
 * for that case, not a lock: `gh pr merge` and the website still work.
 */

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "../..")
const REQUIRED = ".github/required-checks.json"
const FIELDS = "baseRefName,headRefOid,isDraft,mergeable,state,statusCheckRollup,url"

/** One entry of `statusCheckRollup`. A commit status from an outside service has `context` and `state` instead. */
interface Check {
  readonly completedAt?: string
  readonly conclusion?: string
  readonly context?: string
  readonly name?: string
  readonly startedAt?: string
  readonly state?: string
  readonly status?: string
  readonly workflowName?: string
}

interface PullRequest {
  readonly baseRefName: string
  readonly headRefOid: string
  readonly isDraft: boolean
  readonly mergeable: string
  readonly state: string
  readonly statusCheckRollup: ReadonlyArray<Check> | null
  readonly url: string
}

const run = (command: "gh" | "git", ...args: ReadonlyArray<string>): string => {
  const { error, status, stderr, stdout } = spawnSync(command, args, { cwd: ROOT, encoding: "utf8" })

  if (error !== undefined || status !== 0) {
    process.stderr.write(`merge: ${command} ${args.slice(0, 3).join(" ")} failed. ${error?.message ?? stderr.trim()}\n`)
    process.exit(1)
  }

  return stdout.trim()
}

/** Workflow and job together, because two workflows can have a job with the same name. */
const nameOf = (check: Check): string => check.context ?? `${check.workflowName ?? ""}/${check.name ?? ""}`

const passed = (check: Check): boolean =>
  check.context === undefined
    ? check.status === "COMPLETED" && check.conclusion === "SUCCESS"
    : check.state === "SUCCESS"

const isRunning = (check: Check): boolean =>
  check.context === undefined ? check.status !== "COMPLETED" : check.state === "PENDING" || check.state === "EXPECTED"

/** GitHub gives a run that was cancelled before it started a start in year 1. */
const timeOf = ({ completedAt = "", startedAt = "" }: Check): string =>
  startedAt === "" || startedAt.startsWith("0001-") ? completedAt : startedAt

const problemsIn = (checks: ReadonlyArray<Check>): ReadonlyArray<string> =>
  Object.entries(Object.groupBy(checks, nameOf)).flatMap(([name, runs = []]) => {
    if (runs.some(isRunning)) {
      return [`${name} is still running.`]
    }

    const latest = runs.map(timeOf).reduce((last, time) => (time > last ? time : last), "")

    // Runs that started in the same second have no order, so all of them must pass.
    return runs.filter((check) => timeOf(check) === latest).every(passed) ? [] : [`${name} did not pass.`]
  })

const missingFrom = (checks: ReadonlyArray<Check>): ReadonlyArray<string> => {
  const path = join(ROOT, REQUIRED)

  if (!existsSync(path)) return checks.some(({ name }) => name === "gate") ? [] : ["No check named gate ran."]

  const names = new Set(checks.map(nameOf))
  const required: ReadonlyArray<string> = JSON.parse(readFileSync(path, "utf8"))

  return required.filter((name) => !names.has(name)).map((name) => `${name} is required and never ran.`)
}

const [number = "", ...rest] = process.argv.slice(2)
const mergeNow = rest[0] === "now"

if (!/^\d+$/.test(number) || rest.length > (mergeNow ? 1 : 0)) {
  process.stderr.write("merge: usage: merge <pull request number> [now]\n")
  process.exit(1)
}

/**
 * The remote that holds this checkout. Without it, `GH_REPO` or a default set in `gh` could name another repository. A
 * login in the address is cut off, because an error prints the address.
 */
const repository = run("git", "remote", "get-url", "origin").replace(/\/\/[^/]*@/, "//")
const pull: PullRequest = JSON.parse(run("gh", "pr", "view", number, "--repo", repository, "--json", FIELDS))
const { defaultBranchRef } = JSON.parse(run("gh", "repo", "view", repository, "--json", "defaultBranchRef"))
const target: string = defaultBranchRef.name
const checks = pull.statusCheckRollup ?? []

const problems = [
  ...(pull.state === "OPEN" ? [] : [`It is ${pull.state.toLowerCase()}.`]),
  ...(pull.isDraft ? ["It is a draft."] : []),
  ...(pull.mergeable === "CONFLICTING" ? ["It has merge conflicts."] : []),
  ...(pull.mergeable === "UNKNOWN" ? ["GitHub is still looking for merge conflicts. Try again in a moment."] : []),
  ...(pull.baseRefName === target ? [] : [`Its base is ${pull.baseRefName}, not ${target}. Merge that one first.`]),
  ...problemsIn(checks),
  ...missingFrom(checks),
]

if (problems.length > 0) {
  process.stderr.write(`merge: ${pull.url} was not merged.\n${problems.map((problem) => `  - ${problem}\n`).join("")}`)
  process.exit(1)
}

process.stdout.write(`merge: ${pull.url} passed ${checks.length} check runs at ${pull.headRefOid}.\n`)

if (mergeNow) {
  run("gh", "pr", "merge", number, "--repo", repository, "--merge", "--match-head-commit", pull.headRefOid)

  // With a merge queue, `gh` succeeds before the merge happens.
  const { state } = JSON.parse(run("gh", "pr", "view", number, "--repo", repository, "--json", "state"))

  process.stdout.write(`merge: ${state === "MERGED" ? "merged." : "GitHub accepted it, but has not merged it yet."}\n`)
}
