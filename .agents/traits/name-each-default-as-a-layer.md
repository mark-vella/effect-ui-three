---
name: name-each-default-as-a-layer
subject: The service implementations a host or entry chooses for an Effect
  application, such as which mail sender or which store.
requirement: >-
  Make each choice of service implementation a named layer the entry merges,
  including the choice to have none (`noMailLayer`). Do not hide a default
  implementation behind an optional constructor option, and do not turn a
  service off by leaving its provider out.
applicability: >-
  Settings are not covered; their defaults belong in the configuration schema.
  An option that belongs to one call stays an argument. A "none" layer must do
  nothing: it must not accept work and report a failure.
purpose: >-
  Reading the entry shows everything the host chose, a forgotten provider is a
  compile error naming the service, and swapping an implementation is
  replacing one named layer.
---
```diff
- export const makeServerLayer = (options?: { readonly mail?: MailSender }) => …
- // entry: makeServerLayer()         mail is off because nothing was passed
+ export const localLayer = Layer.mergeAll(commonLayer, noMailLayer, localMediaLayer)
+ // entry: leaving noMailLayer out fails to compile, naming MailSender
```
