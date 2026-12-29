// at: ./bad.test.ts
// expect: effectrc/name-test-harnesses-by-kind x2
import { Story } from "effect/ui/testing"

import { NoteEditor } from "./NoteEditor.ts"

export const steps = function* () {
  const first = yield* Story.make(NoteEditor, {})
  const second = Story.start(NoteEditor, {})

  return [first, second]
}

// at: ./good.test.ts
// accept: effectrc/name-test-harnesses-by-kind
import { Story } from "effect/ui/testing"

import { NoteEditor } from "./NoteEditor.ts"

export const steps = function* () {
  const story = yield* Story.make(NoteEditor, {})
  const guestStory = Story.start(NoteEditor, {})

  return [story, guestStory]
}
