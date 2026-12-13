# Developing the VS Code extension

Needs Node.js 22 or later.

```bash
cd vscode
npm ci
npm test          # compile and run the unit tests (node:test)
npm run watch     # rebuild the development bundle on change (reload the development host with Ctrl+R)
npm run package   # build the .vsix (pyn-<version>.vsix)
```

Open the `vscode/` folder in VS Code and press F5 (Run pyn extension). It builds a development bundle in `.dev/` whose
manifest enables the proposed `codiconDecoration` API, and starts the Extension Development Host with
`--enable-proposed-api=avalon-initiative.pyn`. Development builds add an `icons` explorer badge style (and default to it): a
green merge icon on shared files, a yellow person on exclusive files nobody holds, a blue key on files you hold and a red lock
on files someone else holds. The published package uses stable APIs only, so it has the `letters` style.

Version, changelog and release tag (`vscode-v<version>`) are this directory's own; supported pyn versions are in
[compatibility](https://github.com/avalon-initiative/pyn-extensions/blob/main/docs/compatibility.md).
