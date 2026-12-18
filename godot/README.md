# pyn for Godot

Locks for the files that cannot be merged (art, audio, models, scenes), inside the Godot editor: who holds what, lock and
unlock from the editor, and a warning before you work on a file you do not hold.

## Install

1. Download `pyn-godot-<version>.zip` from the [releases page](https://github.com/avalon-initiative/pyn-extensions/releases)
   (tags `godot-v<version>`), or find **pyn** in the Asset Library inside Godot (AssetLib tab) once it is published there.
2. Unpack it into your project, so that `addons/pyn/` exists, or install it from the AssetLib tab.
3. Enable **pyn** under Project, Project Settings, Plugins.
4. Install the [pyn CLI](https://github.com/avalon-initiative/pyn/releases) and sign in once with `pyn login`. If `pyn` is not
   on your `PATH`, set `pyn/cli_path` in Editor Settings.

Needs Godot 4.4 or later (tested on 4.4 and 4.8) and a project inside a pyn repository. Outside a pyn workspace the add-on
runs nothing.

## What it does

- **Locks dock** (upper left, next to Scene and Import): every lock in the repository, who holds it and when it ends. It
  follows `pyn locks --watch`, so a lock taken or released elsewhere shows within a moment. When the state cannot be read it
  keeps the last one and says it is out of date.
- **A bar in the 2D and 3D editor** (next to the toolbar) while the open scene is exclusive and not yours: "exclusive, not
  locked by you" with a **Lock** button, or who holds it and until when. It follows the state live and the open tab.
- **Notifications** at the first edit and at the save of an exclusive file you do not hold: lock it, or it cannot be pushed.
  Once per file and holder, for scenes, `.tres` and `.res` resources and scripts.
- **pyn: Lock** and **pyn: Unlock** in the FileSystem dock's right-click menu, for one file or a selection. Unlocking a file
  with unsaved changes asks first.
- **Locking never puts an old version over a newer one.** A scene with unsaved edits is not locked while the server has a
  newer version: save it first. If the lock changes the file under an open scene that has no unsaved edits, the scene is
  reloaded; if it has unsaved edits you are asked whether to reload.
- **Keep Mine / Take Theirs** when a lock finds your saved file older than the server's. Keep Mine puts your version on top
  of theirs; Take Theirs uses the server's and saves yours as `<file>.mine`; Later leaves both (the file cannot be committed
  until you choose). Several files are asked one after another.

The add-on never saves, holds back or redirects a save. Godot saves through a temporary file and a rename, so the read-only
bit of an exclusive file does not stop it: a save always works, and the server refuses to push an exclusive file you have not
locked. Every window the add-on opens is non-exclusive.

## What is not covered

- Files Godot writes without any hook: `project.godot`, `.import`, `.csproj` and the files Godot rewrites when you rename
  or move a file. Keep those out of the exclusive paths.
- Shader files are not noticed at the first edit. External resources edited inside a node's inspector are noticed from Godot
  4.6 (earlier versions only see a resource open in the inspector itself). Edits made by a script, bypassing the editor's
  undo history, are not noticed.
- After a crash of the editor, `pyn locks --watch` ends when it next writes, which can be at the next lock change anywhere
  in the repository; until then it idles.

## Develop

| File | What it is |
| --- | --- |
| `addons/pyn/pyn_client.gd` | runs the CLI and reads its JSON; every call can be ended; no UI |
| `addons/pyn/lock_service.gd` | the one store of lock state (dock, bar and menu read it): reads, lock and unlock and the watch |
| `addons/pyn/lock_watch.gd` | runs `pyn locks --watch --json` on threads |
| `addons/pyn/rules.gd` | what the add-on decides and says, as static functions with tests |
| `addons/pyn/edit_watch.gd` | notices first edits and saves, and which files have unsaved edits; only reads |
| `addons/pyn/notifier.gd` | the first-edit and save notifications |
| `addons/pyn/lock_bar.gd` | the bar in the 2D and 3D editor |
| `addons/pyn/lock_flow.gd` | lock, unlock and the Keep Mine / Take Theirs choice |
| `addons/pyn/windows.gd` | the small non-exclusive question windows |
| `addons/pyn/lock_dock.gd`, `lock_menu.gd` | the dock and the FileSystem right-click entries |
| `addons/pyn/plugin.gd` | adds all of it to the editor |

From the repository root:

```bash
make dev                              # local pyn server and sample project
make godot GODOT=/path/to/godot       # opens the sample project with the add-on
python3 scripts/devserver.py run bob unlock art/enemy.png   # change a lock from a terminal; the dock follows
make check-godot GODOT=/path/to/godot         # unit tests, no server needed
make check-godot-live GODOT=/path/to/godot    # against the dev server
make check-godot-package GODOT=/path/to/godot # the release zip loads with no errors
```

Behaviour to follow: the [specification](../shared/specifications/behaviour.md).

## Releases

- Version and changelog: this directory only (`CHANGELOG.md`).
- Release tag: `godot-v<version>`; the zip is attached to the release page.
- Published to: the Godot Asset Library (first publish is a separate go).
- Supported pyn versions: see [compatibility](../docs/compatibility.md).
