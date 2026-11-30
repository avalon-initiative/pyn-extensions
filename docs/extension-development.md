# Extension development

## Layout

Each top-level directory is one extension with its own toolchain: `vscode/` (TypeScript, npm), `godot/` (GDScript, add-on in
`addons/pyn/`), `unreal/` (C++ plugin), `unity/` (C# package), `blender/` (Python extension). Nothing is shared at build time
except what sits in `shared/`.

## Versions and releases

- Every extension keeps its own semantic version in its own manifest (`package.json`, `plugin.cfg`, `Pyn.uplugin`,
  `blender_manifest.toml`) and its own `CHANGELOG.md`.
- A release is a tag `<extension>-v<version>` on `main`, for example `godot-v0.1.0`. The tag must match the manifest version.
- Each extension has a publish workflow that runs only for its own tag prefix, and a CI workflow that runs only when its
  directory or `shared/` changes. A change to one extension never triggers another's checks or release.
- Releasing one extension never requires releasing another, and extensions never need matching versions with each other.
- The first publish of each extension to its store is a separate go; later releases follow the normal release flow.

## Issues and pull requests

Extension issues live in this repository. A need for a new CLI flag, `--json` field, `pyn agent` message or server route is a
contract change in [pyn](https://github.com/avalon-initiative/pyn): open it there and wait for it, never work around it here.

Pull request titles follow the organization format: `[#<issue>] - <short description>`.

## Moving an extension out

If an extension ever needs a repository of its own, it moves with its history, tag prefix and package names unchanged.
