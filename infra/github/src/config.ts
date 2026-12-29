import type * as Cloudflare from "@alchemy.run/cloudflare"

export const GITHUB_CONFIG = {
  owner: "mark-vella",
  repository: "effect-ui-three",
  stackName: "EffectUiThreeGitHub",
  demoRetentionSeconds: 60 * 60 * 24 * 30,
  bucketJurisdiction: "default" satisfies Cloudflare.R2.Bucket.Jurisdiction,
} as const

/** Turns on the lock in `main-lock.ts`. A private repository needs GitHub Pro first, or the deploy fails with HTTP 403. */
export const LOCK_MAIN: boolean = false

/** Job names, as a pull request shows them, that must pass before a merge when `LOCK_MAIN` is on. */
export const REQUIRED_CHECKS: ReadonlyArray<string> = ["gate"]
