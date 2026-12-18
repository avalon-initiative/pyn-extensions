# pyn for Godot

Locks for the files that cannot be merged (art, audio, models, scenes), inside the Godot editor.

**Status: early.** The add-on adds a **Locks** dock that lists who holds what, and **Lock** and **Unlock** in the
FileSystem dock's right-click menu. There is no release. Help is welcome: see [#4](https://github.com/avalon-initiative/pyn-extensions/issues/4).

## Try it

Needs Godot 4.4 or later. From the repository root:

```bash
make dev                              # local pyn server and sample project
make godot GODOT=/path/to/godot       # opens the sample project with the add-on
```

The Locks dock (lower left) shows `art/enemy.png` held by bob. Change it from a terminal and the dock follows within a
moment, with no Refresh:

```bash
python3 scripts/devserver.py run bob unlock art/enemy.png
```

Right-click files in the FileSystem dock (one or several): free exclusive files offer **pyn: Lock**, your own locks
**pyn: Unlock**, and a file someone else holds shows **pyn: locked by <name>** (it explains when the lease ends; there is no
forced unlock). Shared files get nothing. A refused lock shows a notification; a success is quiet and the dock refreshes. If a
file changed on the server since your copy, the add-on only says so for now; choose a side with `pyn lock --keep-mine` or
`--take-theirs` in a terminal. The menu needs Godot 4.4 or later.

The add-on follows `pyn locks --watch --json` in the background, restarts it when it ends, and stops it when the plugin is
disabled or the editor closes. When the watch cannot run (older server, no connection) it reads again when the editor window
gets focus. Outside a pyn workspace the add-on runs nothing.

In a pyn project of your own, copy `addons/pyn/` into its `addons/` folder, enable **pyn** under Project Settings, Plugins,
and sign in once with `pyn login`. If `pyn` is not on your `PATH`, set `pyn/cli_path` in Editor Settings.

## Develop

| File | What it is |
| --- | --- |
| `addons/pyn/pyn_client.gd` | runs the CLI and reads its JSON; no UI |
| `addons/pyn/lock_dock.gd` | the dock; shows what the lock service holds |
| `addons/pyn/lock_service.gd` | the one store of lock state (dock, menu and guard read it): reads, lock and unlock actions and the watch; no UI |
| `addons/pyn/lock_watch.gd` | runs `pyn locks --watch --json` on threads |
| `addons/pyn/lock_menu.gd` | the FileSystem dock's right-click entries |
| `addons/pyn/plugin.gd` | adds the dock and menu to the editor |

The sample project links to `addons/pyn/` here, so edit these files and reload the plugin to see a change (on Windows
without symlink rights it is a copy: run `make godot` again).

```bash
make check-godot GODOT=/path/to/godot         # unit tests, no server needed
make check-godot-live GODOT=/path/to/godot    # the service and dock against the dev server, watch included
```

Behaviour to follow: the [specification](../shared/specifications/behaviour.md).

## Releases

- Version and changelog: this directory only (`CHANGELOG.md` once the first release is cut).
- Release tag: `godot-v<version>`.
- Published to: the Godot Asset Library (first publish is a separate go).
- Supported pyn versions: see [compatibility](../docs/compatibility.md).
