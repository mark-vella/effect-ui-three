import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as BrowserHost from "effect/ui/html/BrowserHost"

import { App } from "./App.ts"

const root = document.getElementById("root")

if (root !== null) {
  const Main = BrowserHost.mount(App, {}, root)
  Layer.launch(Main).pipe(Effect.runFork)
}
