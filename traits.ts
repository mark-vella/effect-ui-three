import * as Array from "effect/Array"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import * as AiError from "effect/ai/AiError"
import * as DecisionModel from "effect/ai/DecisionModel"
import * as LanguageModel from "effect/ai/LanguageModel"
import type { TraitsConfig } from "traits"

import { OpenRouterClient, OpenRouterDecisionModel, OpenRouterLanguageModel } from "@effect/ai-openrouter"

const layerClient = OpenRouterClient.layerConfig({
  apiKey: Config.Redacted("OPENROUTER_API_KEY"),
})

// Disable shared capacity on BYOK keys in OpenRouter. Provider pinning alone cannot select a credential.
const pinned = (provider: string) => ({ zdr: true, only: [provider], allow_fallbacks: false })

const decision = (model: string, provider: ReturnType<typeof pinned>) =>
  OpenRouterDecisionModel.make({ model, config: { provider } })

const language = (model: string, provider: NonNullable<(typeof OpenRouterLanguageModel.Config.Service)["provider"]>) =>
  OpenRouterLanguageModel.make({
    model,
    config: {
      provider: { ...provider, zdr: true, require_parameters: true },
      reasoning: { effort: "low" },
      strictJsonSchema: true,
    },
  })

// A missing endpoint (404) can mean that no provider meets the ZDR policy for this model.
const canFallback = (error: AiError.AiError) => {
  const { reason } = error

  return (
    error.isRetryable ||
    Predicate.isTagged(reason, "QuotaExhaustedError") ||
    Predicate.isTagged(reason, "InvalidResponseError") ||
    (Predicate.isTagged(reason, "InvalidRequestError") && reason.http?.response?.status === 404) ||
    (Predicate.isTagged(reason, "UnknownError") && reason.http?.response?.status === 402)
  )
}

const ranked = <Model, A, E, R>(
  models: Array.NonEmptyReadonlyArray<Model>,
  run: (model: Model) => Effect.Effect<A, E, R>,
) => {
  const [first, ...rest] = models

  return Array.reduce(rest, run(first), (attempt, next) =>
    Effect.catchIf(
      attempt,
      (error) => AiError.isAiError(error) && canFallback(error),
      () => run(next),
    ),
  )
}

const decisions = Effect.gen(function* () {
  const models = yield* Effect.all(
    [
      decision("google/gemini-decision-2", pinned("google-ai-studio")),
      decision("google/gemini-decision-1", pinned("google-ai-studio")),
      decision("perplexity/pplx-decider-v1.3:free", pinned("perplexity")),
      decision("perplexity/pplx-decider-flash-v1.3:free", pinned("perplexity")),
      decision("liquid/d1.3", pinned("liquid")),
    ],
    { concurrency: 1 },
  )

  return DecisionModel.DecisionModel.of({
    ...models[0],
    decide: Effect.fn("Traits.decide")((definition, options) =>
      ranked(models, (model) => model.decide(definition, options)),
    ),
    decideSettled: Effect.fn("Traits.decideSettled")((definition, options) =>
      ranked(models, (model) => model.decideSettled(definition, options)),
    ),
  })
})

const languageModels = Effect.gen(function* () {
  const models = yield* Effect.all(
    [
      language("anthropic/claude-sonnet-5.6", pinned("anthropic")),
      language("z-ai/glm-5.3:free", pinned("decart/fp4")),
      // OpenRouter expects USD per million tokens here, unlike the per-token prices in its catalog.
      // This route is not pinned, so it must exclude Cloudflare: a BYOK key there bills the account that owns it.
      language("deepseek/deepseek-v4.1-flash-1214", {
        sort: "price",
        max_price: { prompt: "0.02", completion: "0.10" },
        ignore: ["cloudflare"],
      }),
    ],
    { concurrency: 1 },
  )

  return LanguageModel.LanguageModel.of({
    ...models[0],
    generateObject: Effect.fn("Traits.generateObject")((options) =>
      ranked(models, (model) => model.generateObject(options)),
    ),
  })
})

const layerDecisionModel = Layer.effect(DecisionModel.DecisionModel, decisions).pipe(Layer.provide(layerClient))
const layerLanguageModel = Layer.effect(LanguageModel.LanguageModel, languageModels).pipe(Layer.provide(layerClient))

export default {
  excludes: ["tools/**", "repos/**", "pnpm-lock.yaml"],
  layerDecisionModel,
  layerLanguageModel,
} satisfies TraitsConfig
