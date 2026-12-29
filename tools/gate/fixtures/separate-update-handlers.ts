// at: ./bad.test.ts
// expect: effectrc/separate-update-handlers x1
import { Definition } from "./definition.ts"

export const update = Definition.update({
  ClickedSave: ($) => $.model,
  ClickedClear: ($) => $.model,
})

// at: ./good.test.ts
// accept: effectrc/separate-update-handlers
import { Definition, table } from "./definition.ts"

export const update = Definition.update({
  ClickedSave: ($) => $.model,

  ClickedClear: ($) => $.model,
})

export const saved = table.update({
  where: 1,
  data: () => 2,
})
