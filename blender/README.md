# pyn for Blender

Lock state of the open `.blend` file and its linked libraries, and lock and unlock, inside Blender.

**Status: not started.** Open to contributors: see [#7](https://github.com/avalon-initiative/pyn-extensions/issues/7).

## Where to start

1. Set up the local test server: [CONTRIBUTING](../CONTRIBUTING.md).
2. Read the [behaviour specification](../shared/specifications/behaviour.md). It says what every extension does.
3. `pyn/blender_manifest.toml` is the extension manifest (Blender 4.2 and later). The add-on starts with
   `pyn/__init__.py` defining `register()` and `unregister()`; tests go in `tests/`.

A good first pull request is small: find the CLI, run the startup checks and list the current locks. The
[Godot add-on](../godot/) does exactly that and can be read as an example.

## Releases

- Version and changelog: this directory only (`CHANGELOG.md` once the first release is cut).
- Release tag: `blender-v<version>`.
- Published to: the Blender Extensions platform (first publish is a separate go).
- Supported pyn versions: see [compatibility](../docs/compatibility.md).
