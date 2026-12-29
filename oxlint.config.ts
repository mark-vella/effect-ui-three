import { defineConfig } from "oxlint"

import { withReference } from "./tools/oxlint/config.ts"

/**
 * The project's own lint entries. The reference rules are in `tools/oxlint/config.ts`, which an update replaces.
 * Every rule named here needs a fixture in `tools/fence/`, or `pnpm fence` fails.
 */
export default defineConfig(
  withReference({
    ignorePatterns: [],
    overrides: [
      {
        // Scans every exported Three.js constructor from `* as THREE` via prototype inheritance.
        files: ["src/All.ts"],
        rules: {
          "effectrc/no-instanceof": "off",
          "effectrc/no-runtime-typeof": "off",
          "typescript/no-explicit-any": "off",
        },
      },
      {
        // `shapeGeometry` is the exact Three.js class tag name (`Uncapitalize<"ShapeGeometry">`).
        files: ["src/Packs.ts"],
        rules: {
          "effectrc/no-shape-in-symbol-names": "off",
        },
      },
      {
        // Public `Three.H<Msg>` shorthand alias and `effect/ui` `Component.Define` / Three.js constructor-setter bridge.
        files: ["src/Three.ts"],
        rules: {
          "effectrc/no-unknown-returns": "off",
          "effectrc/no-unsafe-dictionary-type": "off",
          "id-length": "off",
          "typescript/no-explicit-any": "off",
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-assignment": "off",
        },
      },
      {
        // Bridges `effect/ui`'s `Component.Members<..., any>` and `Mount.Factory` variance across nested `<canvas>` roots.
        files: ["src/ThreeCanvas.ts"],
        rules: {
          "typescript/no-explicit-any": "off",
        },
      },
      {
        // Erases the concrete `Object3D` subclass in `Command.Factory` definitions while keeping public wrappers generic.
        files: ["src/ThreeCommand.ts"],
        rules: {
          "typescript/no-explicit-any": "off",
        },
      },
      {
        // Dynamic Three.js scene-graph reflection (`resolvePath`, `.set`/`.setScalar`/`.copy` assignment, `Renderer.Host`).
        files: ["src/ThreeHost.ts"],
        rules: {
          "effectrc/no-object-parameters": "off",
          "effectrc/no-runtime-typeof": "off",
          "effectrc/no-unknown-parameters": "off",
          "effectrc/no-unknown-returns": "off",
          "effectrc/no-unsafe-dictionary-type": "off",
          "typescript/no-explicit-any": "off",
          "typescript/no-unsafe-assignment": "off",
          "typescript/no-unsafe-call": "off",
          "typescript/no-unsafe-member-access": "off",
        },
      },
      {
        // Headless test harness bridging `effect/ui`'s `Component.Members<..., any>` and `Three.Vocabulary<any>`.
        files: ["src/testing/ThreeTest.ts"],
        rules: {
          "typescript/no-explicit-any": "off",
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-assignment": "off",
        },
      },
      {
        // TSTyche `expect(h.text).type.toBeCallableWith(...)` inspects method types without invoking them.
        files: ["typetest/Three.tst.ts"],
        rules: {
          "typescript/unbound-method": "off",
        },
      },
    ],
  }),
)
