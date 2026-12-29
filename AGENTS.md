# Tooling rules

Run `pnpm gate` before you finish a change. It runs typecheck, lint, the format check, tests, models and any `gate:*` script, then the fence, which plants bad code and fails if a tool accepts it. `pnpm check` is the quick part without tests. Commands below use pnpm. With another package manager, use the same script names. `pnpm exec node` is the pinned Node; a bare `node` may be older. npm needs `--` before an extra flag, as in `npm run lint -- --fix`. Use only the manager that `package.json#packageManager` names.

When CI fails, run `gh run view <run id>` first. It prints the end of each failed step's output and the command that repeats it, so you do not need the whole log.

When a check fails, fix the code. Do not weaken a compiler flag, a rule or a severity, and do not add an `oxlint-disable` comment or run `oxlint --suppress-all`.

The root config files, `tools/oxlint/`, `tools/gate/` and the bundled files in `.agents/` came from a reference setup. `oxlint.config.ts` holds only this project's entries. In the other root files, add local entries after the reference entries. Do not change a reference entry. Reason: an update applies the reference diff file by file, and an edited line turns that into a hand merge.

Merge only when the owner asks, and only with `pnpm run merge <number> now`. Without `now` it only checks. It refuses a pull request whose checks failed, are missing or still run, and one that is stacked on another. Merge a stack from the bottom.

## Read before you start

| When you are about to…                                                            | Read                               |
| --------------------------------------------------------------------------------- | ---------------------------------- |
| write the first service, port or adapter, or handle an error from another package | `.agents/guides/settle-errors.md`  |
| build something with phases, or code that reads state, waits, then writes         | `.agents/guides/state-machines.md` |
| add a package or an app, or import one package from another                       | `.agents/guides/packages.md`       |
| test a rule that says always or never, write a fake with state, or fix a bug      | `.agents/guides/tests.md`          |
| write or change a `*.tla.ts` model                                                | `.agents/guides/tla.md`            |
| need a real-world Effect v4 reference codebase when in doubt                      | `.agents/effect-references.md`     |
| touch `infra/` or run an `infra:*` script                                         | `infra/github/README.md`           |

## Tests

`pnpm test:affected` while you edit. `*.test.ts` stays in one process. `*.integration.test.ts` may touch a disk, a socket or a vendor, and runs with `pnpm test:integration`. In a test, provide services with `layer(...)` from `@effect/vitest` or `Effect.provideService`; typecheck rejects `Effect.provide(layer)`.

## Effect

Read `node_modules/effect/AGENTS.md` before you write Effect code. It ships with the installed version. Its examples are in `node_modules/effect/ai-docs/`, and the full source with docs is in `node_modules/effect/src/`. Prefer a pattern from there over memory: Effect 4 differs from what you know. `repos/effect/` is the whole Effect repository at the same version. Go there for its tests, which show real use, for packages this project has not installed, and for the v3 migration notes. Search tools skip it, so name the path: `rg <term> repos/effect/packages`. It is read-only. Never import from it. When still in doubt about real-world Effect v4 architecture or patterns beyond `repos/effect/`, check the curated repositories in `.agents/effect-references.md`.

Our gates are stricter than those examples. Write these forms:

- `import * as Effect from "effect/Effect"`, not `import { Effect } from "effect"`.
- `Schema.TaggedError<NotFound, { readonly brand: unique symbol }>()(...)`. `Schema.Class` takes the same brand.
- `NotFound.make({ ... })`, not `new NotFound({ ... })`.
- `Effect.logError("failed", cause)` or `Effect.annotateLogs({ ... })`, with no values inside the message.

## Exceptions

An exception is a new entry in `overrides`, scoped to the files that need it: in `oxlint.config.ts` with a one-line reason and a fixture in `tools/fence/`, or at the end of the Effect plugin block in `tsconfig.json`. The fence fails when a lint entry has no fixture. Know these traps:

- In `tsconfig.json` a glob needs a file part. `**/test/**` matches nothing and gives no warning. Write `**/test/**/*.ts`, then plant an error to see it work.
- A later entry replaces an earlier entry's options for the same rule. It does not merge them. Repeat what you still need.
- A type assertion needs a `// SAFETY:` comment on the line above. `as unknown as T` is refused even with one.
- `effectrc/no-manual-tagged-type` also hits wire types you do not own and generic `_tag` constraints. Those files get an override.
- Some messages point to the wrong fix. With `effect/Array` in scope, write `Array.sort(items, order)`, because the curried form trips `unicorn/no-array-sort`. With `effect/String` in scope, write `globalThis.String.raw`.

Order for a clean run: `pnpm lint --fix`, `pnpm fmt`, `pnpm lint`.

## Dependencies

Versions are exact and live in a named catalog: `runtime` for what the shipped program imports, `development` for the rest. Always name the catalog, because a bare `pnpm add` writes to a third one:

```sh
pnpm add <name> --save-catalog-name=runtime
pnpm add -D <name> --save-catalog-name=development
```

bun: `bun add <name> --catalog=runtime`. yarn: `yarn add -E <name>`, then move the version into the catalog. npm has no catalogs: `npm install <name>`.

## Traits

Call `check_traits` with the changed paths before you finish, when the traits MCP server is connected. Omit `traitNames`. A project trait is another file in `.agents/traits/`.
