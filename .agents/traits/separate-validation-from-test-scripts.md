---
name: separate-validation-from-test-scripts
subject: Package scripts for repository validation and test execution.
requirement: Use `check` for the aggregate validation pipeline (typecheck,
  lint, and format checks, plus builds and applicable tests when a project
  includes them in `check`). Keep `test:*` scripts limited to executing the
  named test suite or mode, without implicitly running unrelated validation or
  builds; use colon-qualified suffixes to identify the suite and mode.
purpose: Allow targeted tests to run independently without repeatedly paying
  full validation and build costs.
---
