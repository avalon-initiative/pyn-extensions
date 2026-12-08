# pyn for Unity

Lock state on assets, and lock and unlock, inside the Unity editor.

**Status: not started.** Open to contributors: see [#5](https://github.com/avalon-initiative/pyn-extensions/issues/5).

## Where to start

1. Set up the local test server: [CONTRIBUTING](../CONTRIBUTING.md).
2. Read the [behaviour specification](../shared/specifications/behaviour.md). It says what every extension does.
3. `package.json` is the package manifest. Editor code goes in `Editor/` with its own assembly definition; `Runtime/` stays
   empty unless a runtime piece is ever needed. Add the package to a project with Package Manager, Add package from disk.

A good first pull request is small: find the CLI, run the startup checks and list the current locks. The
[Godot add-on](../godot/) does exactly that and can be read as an example.

## Releases

- Version and changelog: this directory only (`CHANGELOG.md` once the first release is cut).
- Release tag: `unity-v<version>`.
- Published to: a Unity package registry (first publish is a separate go).
- Supported pyn versions: see [compatibility](../docs/compatibility.md).
