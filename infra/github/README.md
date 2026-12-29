# `infra/github`

Out-of-band Alchemy v2 stack that bootstraps repository CI infrastructure:

- Provisions a public Cloudflare R2 bucket (`Demos`) with 30-day `pr-*` object expiry.
- Syncs `CLOUDFLARE_ACCOUNT_ID`, `DEMO_BUCKET`, and `DEMO_BASE_URL` to GitHub Actions (all protected with `RemovalPolicy.retain()`).

It creates no Cloudflare token for CI. Reason: no workflow uses one yet, and an account token in GitHub reaches every site in that account. See [When CI must upload](#when-ci-must-upload).

## First-Time Setup

1. Edit `src/config.ts` with your GitHub `owner`, `repository`, `stackName`, and optional `bucketJurisdiction` (for example `"eu"`).
2. Configure Alchemy credentials locally (uses `gh auth token` or a stored PAT for GitHub, and a Cloudflare API token with `Workers R2 Storage: Edit` and `Account Settings: Read`). Step 3 also needs `Workers Scripts: Edit` and `Secrets Store: Edit`:

   ```sh
   pnpm --dir infra/github exec alchemy profile edit --add Cloudflare --add GitHub
   ```

3. Bootstrap the Cloudflare remote state store once per Cloudflare account (auto-creates the Alchemy state Worker, SQLite Durable Object, and Secrets Store — no manual bucket needed):

   ```sh
   pnpm infra:state:bootstrap
   ```

4. Preview and apply the stack (passing `CLOUDFLARE_ACCOUNT_ID` prevents deploying against the wrong Cloudflare account):

   ```sh
   CLOUDFLARE_ACCOUNT_ID=<your-account-id> pnpm infra:github:plan
   CLOUDFLARE_ACCOUNT_ID=<your-account-id> pnpm infra:github:deploy
   ```

## Layout & Scaling

This directory follows the one-package-per-stack layout (`infra/*` in `pnpm-workspace.yaml`):

- `alchemy.run.ts` — thin composition root (default entrypoint; no `--config` flag required).
- `src/config.ts` — repository constants.
- `src/state.ts` — state store layer (`Alchemy.localState()` in dev, `Cloudflare.state()` otherwise; hook for `AWS.stateEncryption` later).
- `src/account.ts` — refuses to deploy to another Cloudflare account.
- `src/main-lock.ts` — the lock on the default branch, off until you turn it on.
- `src/bucket.ts` — R2 demos/artifacts bucket and lifecycle rules.
- `src/secrets.ts` — GitHub Actions secrets and variables.

Add additional isolated stacks beside this one under `infra/<stack>/` (for example `infra/state-key/` for AWS KMS state encryption or `infra/app/` for runtime services).

## Lock `main`

`pnpm run merge` is a rule that an agent can break. This is a lock that it cannot, once all four parts are in place:

1. A public repository, or GitHub Pro. GitHub offers no rulesets on a private repository without it.
2. A second GitHub account for agents, with write access and no admin rights. Reason: an admin can edit the lock, so an agent that uses your login can too.
3. A `.github/CODEOWNERS` file, so that a change to a gate needs your review:

   ```text
   /.github/ @<you>
   /tools/ @<you>
   /infra/github/ @<you>
   /package.json @<you>
   /tsconfig.json @<you>
   /oxlint.config.ts @<you>
   /oxlint-suppressions.json @<you>
   ```

4. `LOCK_MAIN = true` and every required job in `REQUIRED_CHECKS`, both in `src/config.ts`. Then deploy this stack.

Before step 4, remove `paths` and `paths-ignore` from the workflows of the required jobs. GitHub waits forever for a required job that a filter skipped.

Two pull requests that pass on their own can still break `main` together. To refuse that, add `strictRequiredStatusChecksPolicy: true` in `src/main-lock.ts`. GitHub then wants every branch up to date with `main`, so each merge in a stack makes the next one run its checks again.

Nobody can approve their own pull request. With the lock on, open yours from the agent account, or keep your own changes out of the files in `CODEOWNERS`. Turning `LOCK_MAIN` off again leaves the ruleset in GitHub. Delete it there.

## When CI must upload

Add a token in the change that adds the workflow step that uses it. Let it write objects in one bucket and do nothing else:

```ts
Cloudflare.ApiToken.AccountApiToken("UploadToken", {
  accountId,
  policies: demoBucket.bucketName.pipe(
    Output.map((name) => [
      {
        effect: "allow" as const,
        permissionGroups: ["Workers R2 Storage Bucket Item Write" as const],
        resources: {
          [`com.cloudflare.edge.r2.bucket.${accountId}_${GITHUB_CONFIG.bucketJurisdiction}_${name}`]: "*",
        },
      },
    ]),
  ),
})
```

This permission works only through R2's S3 API, not with `wrangler`. The access key ID is the token's `tokenId`, and the secret access key is the SHA-256 hash of its `value`. Your own Cloudflare token then also needs `Account API Tokens: Write`.

## Remove the old CI token

Earlier versions of this stack created a token that could write Workers, secrets and every R2 bucket in the account. If you deployed one:

1. Run `CLOUDFLARE_ACCOUNT_ID=<your-account-id> pnpm infra:github:plan`. It must show that `CiToken` is deleted, and nothing you did not expect.
2. Run `CLOUDFLARE_ACCOUNT_ID=<your-account-id> pnpm infra:github:deploy`. This revokes the token at Cloudflare, so your own token also needs `Account API Tokens: Edit`.
3. Run `gh secret delete CLOUDFLARE_API_TOKEN --repo <owner>/<repository>`, with the values from `src/config.ts`. The deploy leaves the secret in GitHub, because of `RemovalPolicy.retain()`.

## Rules for `infra/`

- Pin `alchemy`, `@alchemy.run/*` and `@cloudflare/workers-types` in `infra/*/package.json` through `catalog:development`, never in the root `package.json`. Reason: their types would reach application code.
- Never commit `.alchemy/`. It holds local state, and the reference config already ignores it.
- `Cloudflare.state()` is one store for the whole Cloudflare account. An Alchemy upgrade here can change the store that your other repositories use. Before you upgrade, check which repositories share it.
- This bucket is public. Do not put user data or private builds in it.
