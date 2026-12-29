---
name: test-each-behaviour-at-its-cheapest-depth
subject: The depth a test of application behaviour runs at (a pure function, a
  Story, a Scene, a Command against its service, a Play, a host with a real
  store, a browser).
requirement: >-
  Test a behaviour once, at the first depth in this list that can show it.
  (1) Pure function test: logic that needs no component.
  (2) Story: what a message does to the Model, which Commands it issues and
  with which arguments, which events it emits, and which Subscriptions are
  active.
  (3) Scene: what a person sees or does in one component's own view, such as
  text, roles and accessible names, a disabled or missing control, a click, key
  or submit reaching its handler, or how the view reacts to an event a child
  emits.
  (4) Command test: the Command's body run against its service, for what it
  sends and how it turns a failure into a message.
  (5) Play: only when the behaviour needs a real part that a Story or Scene
  replaces by hand, namely a child's own view or `update`, a Command's body
  reached from the UI, a Subscription on the clock, a query, the Router, a
  provided Layer, or a remount or interruption.
  (6) Host with a real store: transactions, locks, SQL, migrations, or a second
  process.
  (7) Browser: focus, a caret, a download, a service worker.
  Write one Play for each boundary a feature really crosses, not one for each
  case; cover the cases in a Story or Scene. Before adding a test, name a
  change to the code that would make it fail while the closest cheaper test
  still passed; if there is none, add the assertion to the cheaper test
  instead. Assert exact wording, bytes or counts only where the words, the
  stored format or the number of effects is the decision.
applicability: >-
  This decides where a new test goes. It does not ask for existing tests to be
  deleted. `faithful-verification` still decides what may stand in for a real
  dependency, and storage and wiring behaviour still goes through the public
  interface. A long sequence that exposed a real race or ordering fault stays
  as it is, named for the fault. A generated or property test that explores
  orders nobody wrote down is not a repeat of the directed tests beside it.
purpose: >-
  Every test can catch a mistake nothing cheaper catches, so a failure says
  where the fault is and the suite's time is not spent on the same proof at
  several depths.
---
| Question the test answers | Depth | File |
| --- | --- | --- |
| Does `ClickedSave` issue `SaveNote` with the edited note? | Story | `NoteEditor.story.test.ts` |
| Does a failed save clear the previous error in the Model? | Story | `NoteEditor.story.test.ts` |
| Does the Save button read "Saving…" while the save runs? | Scene | `NoteEditor.scene.test.ts` |
| Does Ctrl+S save, and does a failure show in the alert? | Scene | `NoteEditor.scene.test.ts` |
| Does `SaveNote` write the note and report a typed failure? | Command test | `SaveNote.test.ts` |
| Does an edit autosave after two seconds through the real `SaveNote`? | Play | `NoteEditor.play.test.ts` |
| Does the page show the notice when the real editor child saves? | Play | `NotePage.play.test.ts` |

A Story has no view, and a Scene has no `send` and shows no Model. Both leave Commands pending until the test resolves them, so neither proves that a Command's body works. A Play runs the Commands, Subscriptions and children for real.

```diff
  // NoteEditor.play.test.ts
- it.effect("shows why a save failed", …)          // one component, no real part needed: a Scene
- it.effect("clears the error on retry", …)        // only the Model changes: a Story
+ it.effect("autosaves an edit after two seconds", …)   // the clock, the Subscription and the real SaveNote
```
