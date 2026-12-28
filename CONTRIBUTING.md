# Contributing to pyn-extensions

Help with any editor, engine or content tool is welcome. An extension is a thin client: it runs the `pyn` CLI, reads its
JSON and shows the result inside the editor. Locks and permissions are enforced by the server, so you write no rules of
your own. You do not need to know Rust or touch pyn itself.

## Get it running

You need Git, Python 3.12 or later and your editor. Linux needs nothing else; macOS and Windows also need Docker for the
local test server ([why](docs/extension-development.md#a-local-server)).

```bash
git clone https://github.com/avalon-initiative/pyn-extensions
cd pyn-extensions
make dev          # or: python3 scripts/devserver.py up
```

That gives you a pyn server on your own machine and a sample project in `~/.pyn-extensions-dev/workspace`, with one file
locked by a second user, so there is something to see straight away. Then follow the README of the extension you want:
[Godot](godot/README.md), [VS Code](vscode/README.md),
[Unity](unity/README.md), [Unreal](unreal/README.md), [Blender](blender/README.md).

## Read before writing code

1. [Behaviour specification](shared/specifications/behaviour.md): what every extension does, including one safety check
   that is not optional.
2. [Schemas and example documents](shared/schemas/): what the CLI returns.
3. [CLI JSON output](https://docs.pynlab.cloud): the full contract.

Missing a CLI flag or JSON field? Open an issue in [pyn](https://github.com/avalon-initiative/pyn) rather than working
around it.

## Your editor or engine is not listed

Add it: [adding an editor or engine](docs/new-extension.md).

## Take an issue

Pick one labelled [`help wanted`](https://github.com/avalon-initiative/pyn-extensions/labels/help%20wanted) or
[`good first issue`](https://github.com/avalon-initiative/pyn-extensions/labels/good%20first%20issue) and comment `/claim`
on it. Only issues also labelled `status: ready` can be claimed. For anything larger, or an extension that has not been started, open an issue first so the approach can be agreed.

## Open a pull request

- Title: `[#<issue>] - <short description>`, with `Closes #<issue>` in the body.
- Signing your commits is encouraged, not required: it lets people check that a commit really is yours.
- Run `make check` and your extension's tests, and add tests for what you change.
- A `contribution` or `sensitive change` label asks the reviewer to look closer; it blocks nothing.

Branching, review and conduct follow the
[organization's contributing guide](https://github.com/avalon-initiative/.github/blob/main/CONTRIBUTING.md).
Contributions are licensed under [Apache-2.0](LICENSE).
