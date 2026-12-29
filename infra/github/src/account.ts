import * as Config from "effect/Config"
import * as Effect from "effect/Effect"

import * as Cloudflare from "@alchemy.run/cloudflare"

/** Id of the Cloudflare account the stack deploys to. Fails when the active profile points at a different account. */
export const cloudflareAccountId = Effect.gen(function* () {
  const { accountId } = yield* yield* Cloudflare.CloudflareEnvironment

  yield* Config.Literal(accountId, "CLOUDFLARE_ACCOUNT_ID")

  return accountId
})
