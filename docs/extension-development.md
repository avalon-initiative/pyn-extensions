# Extension development

## Layout

Each top-level directory is one extension with its own toolchain: `vscode/` (TypeScript, npm), `godot/` (GDScript, add-on in
`addons/pyn/`), `unreal/` (C++ plugin), `unity/` (C# package), `blender/` (Python extension). Nothing is shared at build time
except what sits in `shared/`.

## A local server

```bash
make dev        # server, users alice and bob, and a sample project where bob holds a lock
make dev-down   # stop it and delete everything
python3 scripts/devserver.py run bob unlock art/enemy.png   # act as either user
```

Needs Python 3.12 or later. An extension itself only ever calls the `pyn` CLI; the server is there so the CLI has something
to talk to. On Linux the script downloads the released CLI and server and needs nothing else. pyn releases no server binary
for macOS or Windows, so there it runs the server from the release image and needs Docker. `make` is optional:
`python3 scripts/devserver.py up` does the same as `make dev`.

Everything lives in `~/.pyn-extensions-dev` (override with `PYN_DEV_DIR`), the sample workspace in `workspace/` below it. It
must be outside any git checkout: inside one, `pyn` works on that git repository and its remote. The server listens on
`127.0.0.1:7878` (override with `PYN_DEV_PORT`), keeps its data in memory and has throwaway passwords.

## Versions and releases

- Every extension keeps its own semantic version in its own manifest (`package.json`, `plugin.cfg`, `Pyn.uplugin`,
  `blender_manifest.toml`) and its own `CHANGELOG.md`.
- A release is a tag `<extension>-v<version>` on `main`, for example `godot-v0.1.0`. The tag must match the manifest version.
- Each extension has a publish workflow that runs only for its own tag prefix, and a CI workflow that runs only when its
  directory or `shared/` changes. A change to one extension never triggers another's checks or release.
- Releasing one extension never requires releasing another, and extensions never need matching versions with each other.
- The first publish of each extension to its store is a separate go; later releases follow the normal release flow.
- A `vscode-v*` tag attaches the `.vsix` to a GitHub release and publishes it to the Visual Studio Marketplace, through
  Trusted Publishing (no stored token). The Marketplace trusts the workflow by name: renaming `vscode-publish.yml` breaks it.
  With the repository variable `OPENVSX_PUBLISH` set to `true` it also publishes to Open VSX the same way, once the
  workflow is registered there as the trusted publisher of `avalon-initiative.pyn`. Registration needs a first version
  published with an access token.
- A `godot-v*` tag runs `make check-godot-package` on Godot 4.6 and 4.8, then attaches `pyn-godot-<version>.zip` and its
  `SHA256SUMS.txt` to a GitHub release. The zip holds only `addons/pyn/`, with a LICENSE and a short README, and is the same
  file `make package-godot` builds locally (reproducible: fixed order and timestamps). Nothing is uploaded to the Godot
  Asset Store by the workflow.
- The release is then posted to the Discord releases channel. The post opens with the version's changelog section, so start
  that section with one or two sentences for users and put the list below them.

### Releasing the Godot add-on

1. Set `version` in `godot/addons/pyn/plugin.cfg` and add a `## <version>` section to `godot/CHANGELOG.md` (one or two
   sentences for users, then the list). Merge to `main`.
2. Run `make check-godot-package GODOT=/path/to/godot` locally, and push the tag `godot-v<version>` on `main` once the owner
   says go.
3. The workflow checks that the tag equals the `plugin.cfg` version, builds the zip and creates the GitHub release.
4. Manual: download `pyn-godot-<version>.zip` from the release page, sign in at https://store.godotengine.org, and upload it
   as a new version of the PYN asset (the first time, create the asset), pasting the changelog section.

## Issues and pull requests

Extension issues live in this repository. A need for a new CLI flag, `--json` field, `pyn agent` message or server route is a
contract change in [pyn](https://github.com/avalon-initiative/pyn): open it there and wait for it, never work around it here.

Pull request titles follow the organization format: `[#<issue>] - <short description>`.

## Moving an extension out

If an extension ever needs a repository of its own, it moves with its history, tag prefix and package names unchanged.
