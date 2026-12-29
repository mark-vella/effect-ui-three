import type * as Output from "alchemy/Output"
import * as RemovalPolicy from "alchemy/RemovalPolicy"
import * as Effect from "effect/Effect"
import * as Redacted from "effect/Redacted"

import * as GitHub from "@alchemy.run/github"

import { GITHUB_CONFIG } from "./config.ts"

export interface SyncGitHubConfigParams {
  readonly accountId: string
  readonly demoBaseUrl: Output.Output<string>
  readonly demoBucketName: Output.Output<string>
}

export const syncGitHubConfig = Effect.fn("infra.github.syncGitHubConfig")(function* (params: SyncGitHubConfigParams) {
  const target = {
    owner: GITHUB_CONFIG.owner,
    repository: GITHUB_CONFIG.repository,
  }

  yield* GitHub.Secret("CloudflareAccountId", {
    ...target,
    name: "CLOUDFLARE_ACCOUNT_ID",
    value: Redacted.make(params.accountId),
  }).pipe(RemovalPolicy.retain())

  yield* GitHub.Variable("DemoBucket", {
    ...target,
    name: "DEMO_BUCKET",
    value: params.demoBucketName,
  }).pipe(RemovalPolicy.retain())

  yield* GitHub.Variable("DemoBaseUrl", {
    ...target,
    name: "DEMO_BASE_URL",
    value: params.demoBaseUrl,
  }).pipe(RemovalPolicy.retain())
})
