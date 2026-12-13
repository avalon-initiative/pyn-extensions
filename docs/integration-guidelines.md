# Integration guidelines

## Talking to pyn

- Use the pyn CLI's machine-readable output (`--json`) or `pyn agent`, never internal files under `.pyn/local_only/`.
- The server decides a path's mode and who holds a lock. Read-only files in the workspace are a convenience; an extension never
  treats its own state as the guarantee and always shows what the server reports.
- Credentials stay where the CLI keeps them. An extension never stores tokens itself.
- Validate CLI output against the schemas in `shared/schemas/` in tests.

## Behaviour

- Show lock state on exclusive files wherever the editor lists files: free, held by you, held by someone else (with who and since when).
- Before editing an exclusive file the user does not hold, offer to take the lock; never silently edit it.
- Report errors from pyn in the editor's own notification style, with the CLI's message and a way to retry.
- Keep the editor responsive: run pyn commands off the main thread and cache status between refreshes.
- Follow the editor's accessibility conventions (keyboard access, readable contrast, no information by colour alone).

The detailed behaviour every extension shares is in the [behaviour specification](../shared/specifications/behaviour.md).
