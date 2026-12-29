---
name: resource-aware-bulk-concurrency
subject: Concurrency choices for bulk operations.
requirement: Bound concurrency with an explicit numeric limit for any
  runtime-sized collection (`effectrc/no-unbounded-concurrency` restricts
  `"unbounded"` to fixed inline array or object literals). Account for existing
  resource limits before adding another limiter. Choose numeric limits using
  representative measurements and preserve ordering and consistency
  requirements.
purpose: Exploit useful parallelism without unnecessary throttling or
  uncontrolled resource consumption.
---
