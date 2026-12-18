# Developing the VS Code extension

Needs Node.js 22 or later.

```bash
cd vscode
npm ci
npm test          # compile and run the unit tests (node:test)
npm run watch     # rebuild the development bundle on change (reload the development host with Ctrl+R)
npm run package   # build the .vsix (pyn-<version>.vsix)
```

## Tests in a real VS Code

`make check-vscode-live` (from the repository root, after `make dev`) downloads VS Code into `vscode/.vscode-test/` (cached by
version, with its own user-data and extensions folders; your installed `code` is never touched), loads the bundled extension
and runs the flows in `vscode/host/suite/` against the dev server: activation and groups, every contributed command, lock,
unlock and the refusal on a file bob holds, stage, commit, push, incoming changes, undo and amend, publishing a new branch,
Sync, Pull, a conflict resolved in the editor and a refused push. Each run clones fresh workspaces for alice and bob. Modal dialogs are stubbed on `vscode.window`; assertions read
the repository's groups and the CLI, not mocks.

```bash
make dev
make check-vscode-live VSCODE_VERSION=1.90.0 XVFB="xvfb-run -a"   # the oldest supported VS Code; stable is the default
make dev-down
```

A repository with no server needs pyn 0.4.8 or later: with an older CLI that suite is skipped with a message, and
`PYN_SERVERLESS_BIN=path/to/pyn` runs it with a newer CLI than the dev server's. Without `XVFB` a window opens on the desktop.

Open the `vscode/` folder in VS Code and press F5 (Run pyn extension). It builds a development bundle in `.dev/` whose
manifest enables the proposed `codiconDecoration` API, and starts the Extension Development Host with
`--enable-proposed-api=avalon-initiative.pyn`. Development builds add an `icons` explorer badge style (and default to it): a
green merge icon on shared files, a yellow person on exclusive files nobody holds, a blue key on files you hold and a red lock
on files someone else holds. The published package uses stable APIs only, so it has the `letters` style.

Version, changelog and release tag (`vscode-v<version>`) are this directory's own; supported pyn versions are in
[compatibility](https://github.com/avalon-initiative/pyn-extensions/blob/main/docs/compatibility.md).
