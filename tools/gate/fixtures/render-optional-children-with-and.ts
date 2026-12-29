// at: ./bad.test.ts
// expect: effectrc/render-optional-children-with-and x2
import { h, saving } from "./view.ts"

export const status = h.main(saving ? h.p("Saving") : null)

export const label = h.el("p").children(saving ? "Saving" : undefined)

// at: ./good.test.ts
// accept: effectrc/render-optional-children-with-and
import { h, saving } from "./view.ts"

export const status = h.main(saving && h.p("Saving"))

export const label = h.el("p").attr("hidden", saving ? "true" : undefined)
