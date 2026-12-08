# pyn for Unreal Engine

Lock state in the Content Browser, and check out and submit, inside the Unreal editor.

**Status: not started.** Open to contributors: see [#6](https://github.com/avalon-initiative/pyn-extensions/issues/6).

## Where to start

1. Set up the local test server: [CONTRIBUTING](../CONTRIBUTING.md).
2. Read the [behaviour specification](../shared/specifications/behaviour.md). It says what every extension does.
3. `Pyn.uplugin` is the plugin manifest and lists no modules yet. Code goes in `Source/`, as an editor module that
   implements Unreal's source control provider interface (`ISourceControlProvider`).

A good first pull request is small: find the CLI, run the startup checks and list the current locks. The
[Godot add-on](../godot/) does exactly that and can be read as an example.

## Releases

- Version and changelog: this directory only (`CHANGELOG.md` once the first release is cut).
- Release tag: `unreal-v<version>`.
- Published to: Fab (first publish is a separate go).
- Supported pyn versions: see [compatibility](../docs/compatibility.md).
