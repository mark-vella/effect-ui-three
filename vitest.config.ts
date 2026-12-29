import { configDefaults, defineConfig } from "vitest/config"

const workspace = "test/workspace.test.ts"
const integration = "**/*.integration.test.{ts,tsx}"

// repos/effect alone holds over 1,000 test files.
const exclude = [...configDefaults.exclude, "**/.alchemy/**", "**/dist/**", "repos/**", "tools/**"]

/** Configuration for Vitest across the workspace. Projects split tests by what they touch, not by package. */
export default defineConfig({
  test: {
    projects: [
      // Its own project, so an edit to the globs below cannot stop it from running.
      { test: { name: "workspace", include: [workspace] } },
      {
        test: {
          name: "unit",
          include: ["**/*.test.{ts,tsx}"],
          exclude: [...exclude, integration, workspace],
          setupFiles: ["./vitest.setup.ts"],
          sequence: { concurrent: true },
        },
      },
      { test: { name: "integration", include: [integration], exclude } },
    ],
  },
})
