# Extension behaviour

What every pyn extension does, so people get the same thing in every editor. "Must" is required for a first release;
"should" can follow. The CLI contract itself is pyn's [CLI JSON output](https://docs.pynlab.cloud) page; where the two
disagree, that page is right.

## Starting up

1. Find the CLI: the extension's own setting, then `pyn` on the `PATH`.
2. Check the version (`pyn --version` prints `pyn X.Y.Z`) against the extension's minimum in
   [compatibility](../../docs/compatibility.md).
3. Check that this is a pyn workspace: run `pyn status --json` from the project folder.
4. If any step fails, say what is wrong and how to fix it, and do nothing else.

Step 3 is a safety check. In a git repository the CLI works on git, so `pyn lock` would take a Git LFS lock on the git
remote. There `status --json` exits `129` with no JSON. An extension must not run `lock` or `unlock` before this check passes.

Sign-in, server and repository come from the user's own `pyn login` and workspace. An extension never asks for or stores a
password or token, and offers no way around a failed sign-in other than telling the user to run `pyn login`.

## Paths

- Paths **given to** the CLI are relative to the folder it runs in.
- Paths **in its JSON** are relative to the repository root.

The two differ when the project is a folder inside the repository. Find the workspace root (the nearest parent holding
`.pyn/`), remember the project's path below it, and use that prefix to translate. Files outside the project appear only in a
list of locks, with their repository path.

## Reading state

| Need | Command |
| --- | --- |
| Every file's mode and lock | `pyn files --json` |
| Live locks only | `pyn locks --json` |
| Local changes, and files that need a lock before push | `pyn status --json` |
| Lock changes as they happen | `pyn locks --watch --json` |

`files` lists what the server has. A new file that is not pushed yet appears only in `status`.

## Showing lock state

Wherever the editor lists files, an exclusive file shows one of:

| State | When | Show |
| --- | --- | --- |
| Free | `mode` is `exclusive`, no lock | available to lock |
| Yours | you hold the lock | when it expires |
| Taken | someone else holds it | who, and since when |
| Needs resolve | `status` lists `needs_resolve` | that a side must be chosen |

Shared files need no marker. Each state differs by shape or text, never by colour alone. To tell your lock from another's,
compare `owner` with the `user` from `pyn whoami --json`.

In a public repository, someone without a role gets locks with only a `path`: show "locked by someone".

## Locking and unlocking

- Offer **Lock** and **Unlock** where the user picks files. Run one path per call, since `--json` takes one.
- Before the user edits an exclusive file that is free, offer to lock it. Never lock without being asked.
- A file someone else holds: say who holds it and until when, before the user spends work on it. Never offer to force an unlock.
- Saving an exclusive file the user does not hold: warn. The server refuses the push, so the work cannot be published
  until they hold the lock.
- A `lock` answer with `needs_resolve` means the local copy is older than the server's. Offer `lock --keep-mine`,
  `lock --take-theirs` (the local copy is saved as `<file>.mine`) or later. Never choose for the user.
- An editor that keeps an open file in memory, and would later save an old version over a new one, must not lock a file the
  server has a newer version of. Read `files --json` (its `revision`) and then `status --json` for the file; if it is `behind`,
  say so and name the commands (`pyn update`, `pyn lock --keep-mine`, `pyn lock --take-theirs`). Otherwise run
  `lock --base <revision>`: the server refuses it with `stale_base` when somebody has pushed since, and it never changes the file.
- Exclusive files are read-only on disk until locked. If the editor caches that, reload after lock and unlock.
- An editor that replaces read-only files when it saves (a write to a temporary file, then a rename) ignores the read-only
  bit, so it does not show that an exclusive file is not yours. Such an editor must warn by itself, at the first edit and at
  the save, and never hold or redirect the save.

## Revision numbers

A shared file has no revision number: `revision` is null (treat 0 the same). That says nothing about whether the file is
new or exists. `files` lists what the server has, `states` and `staged` say what changed, and a shared file's version is
named by its commit (`log --json`, `get --commit`) or told apart by `content` in `files`.

## Errors

A failure is a document `{"version": 1, "error": {"code", "message", ...}}` and a non-zero exit. Branch on `code`, show
`message`, and keep a way to retry. Never branch on the text of `message`.

| `code` | Meaning |
| --- | --- |
| `lock_held` | someone else holds it; `error.lock` says who and until when |
| `not_lock_holder` | unlocking a lock that is not yours |
| `stale_base` | with `lock --base`: the server has another revision |
| `not_exclusive` | the path is shared and needs no lock |
| `forbidden`, `not_repo_member` | no permission in this repository |
| `error` | did not come from the server: unreachable, or no workspace |

A usage error (exit `129`) prints text, not JSON: treat it as a CLI that is too old or a folder that is not a pyn workspace.

## Staying responsive

- Never run the CLI on the thread that draws the editor.
- Cache the last answer and refresh on focus, after your own actions and from `locks --watch` (or a timer).
- Run one command of a kind at a time, and stop watch processes when the extension unloads.

## Versions of the documents

Every document has `"version": 1`. Ignore fields you do not know. A higher `version` means the extension is too old: say so.
The [schemas](../schemas/) describe the documents an extension needs first and are checked against a real server in CI.
