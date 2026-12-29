import * as Array from "effect/Array"

import * as GitHub from "@alchemy.run/github"

import { GITHUB_CONFIG, REQUIRED_CHECKS } from "./config.ts"

/** App id of GitHub Actions. Without it, any app that can write a check could report a required one as passed. */
const GITHUB_ACTIONS = 15_368

/**
 * Ruleset that accepts a change to the default branch only through a pull request whose required checks passed, and
 * asks the code owner to approve a change to a file they own. Nobody can bypass it, but an admin can edit it.
 */
export const lockMain = GitHub.Ruleset("MainLock", {
  owner: GITHUB_CONFIG.owner,
  repository: GITHUB_CONFIG.repository,
  name: "main",
  conditions: { include: ["~DEFAULT_BRANCH"] },
  deletion: true,
  nonFastForward: true,
  pullRequest: { requireCodeOwnerReview: true, dismissStaleReviewsOnPush: true },
  requiredStatusChecks: {
    checks: Array.map(REQUIRED_CHECKS, (context) => ({ context, integrationId: GITHUB_ACTIONS })),
  },
})
