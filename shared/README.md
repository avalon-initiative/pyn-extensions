# Shared

Material every extension uses. Nothing here is released on its own.

- [`specifications/behaviour.md`](specifications/behaviour.md): what every extension does (startup checks, paths, lock states, errors).
- `schemas/`: JSON schemas for the `--json` documents extensions read, written against pyn 0.4.3, with real example documents in
  `schemas/examples/` to use as test data. `make check-schemas` checks both the examples and a running dev server.
- `documentation/`: shared user-facing text and images for the per-extension READMEs and store listings.

The contracts themselves are owned by [pyn](https://github.com/avalon-initiative/pyn); a change is requested there first.
