# Shared

Material every extension uses. Nothing here is released on its own.

- `specifications/`: behaviour every extension follows (lock state display, prompts before editing an exclusive file, error handling).
- `schemas/`: JSON schemas for the CLI's `--json` output and the `pyn agent` protocol, copied from the pyn release they match, used in tests.
- `documentation/`: shared user-facing text and images for the per-extension READMEs and store listings.

The contracts themselves are owned by [pyn](https://github.com/avalon-initiative/pyn); a change is requested there first.
