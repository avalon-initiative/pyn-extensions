# pyn for <name>

<One sentence: what someone can do with it inside the editor.>

**Status: not started.** Tracked in #<issue>.

## Where to start

1. Set up the local test server: [CONTRIBUTING](../CONTRIBUTING.md).
2. Read the [behaviour specification](../shared/specifications/behaviour.md). It says what every extension does.
3. <Where the manifest and the code go, and how to load the extension in the editor while developing.>

A good first pull request is small: find the CLI, run the startup checks and list the current locks. The
[Godot add-on](../godot/) does exactly that and can be read as an example.

## Releases

- Version and changelog: this directory only (`CHANGELOG.md` once the first release is cut).
- Release tag: `<directory>-v<version>`.
- Published to: <store or registry> (first publish is a separate go).
- Supported pyn versions: see [compatibility](../docs/compatibility.md).
