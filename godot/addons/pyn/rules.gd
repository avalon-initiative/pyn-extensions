@tool
extends RefCounted
## What the add-on decides and says. Static and free of editor state, so tests reach every row.

const PynClient := preload("pyn_client.gd")

## How a file is open in the editor.
enum Level { CLOSED, OPEN, UNSAVED }


## What came of locking one file: behind (not locked), resolve (a side must be chosen), older (the open
## version is older than the disk), reload (the clean open scene follows the disk), or locked.
static func lock_outcome(level: int, behind: bool, needs_resolve: bool, changed: bool) -> String:
	if level == Level.UNSAVED and behind:
		return "behind"
	if needs_resolve:
		return "resolve"
	if changed and level == Level.UNSAVED:
		return "older"
	if changed and level == Level.OPEN:
		return "reload"
	return "locked"


static func is_scene(path: String) -> bool:
	return path.get_extension() in ["tscn", "scn"]


## Exclusive and not yours: the only states a warning is about.
static func warns(info: Dictionary) -> bool:
	return info.get("state", PynClient.State.SHARED) in [PynClient.State.FREE, PynClient.State.TAKEN]


## Changes with who holds the file, not with the lease, so a warning is not repeated when a lease is renewed.
static func signature(info: Dictionary) -> String:
	return "%s|%s" % [info.get("state", -1), info.get("owner", "")]


static func shown(path: String) -> String:
	return path.trim_prefix("res://")


static func bar_text(path: String, info: Dictionary, stale: bool) -> String:
	var text: String
	if info.state == PynClient.State.FREE:
		text = "pyn: %s is exclusive and you do not hold it." % shown(path)
	else:
		text = "pyn: " + PynClient.holder_text(path, info)
	return text + (" (state may be old)" if stale else "")


static func holder_until(info: Dictionary) -> String:
	var who: String = info.owner if not info.owner.is_empty() else "someone"
	return who + (" until " + PynClient.utc_text(info.expires_at) if not info.expires_at.is_empty() else "")


static func edit_text(path: String, info: Dictionary) -> String:
	if info.state == PynClient.State.FREE:
		return "%s is exclusive and nobody holds it. Lock it, or the change cannot be pushed." % shown(path)
	return "%s Your change cannot be pushed while they hold it." % PynClient.holder_text(path, info)


static func save_text(path: String, info: Dictionary) -> String:
	if info.state == PynClient.State.FREE:
		return "Saved %s without the lock. Lock it, or it cannot be pushed." % shown(path)
	return "Saved %s, but it is locked by %s. It cannot be pushed." % [shown(path), holder_until(info)]


static func behind_text(path: String) -> String:
	return "%s has unsaved changes and the server has a newer version. Save it first, then lock it." % shown(path)


static func older_text(path: String, took_theirs: bool) -> String:
	var text := "The version of %s open in the editor is older than the one now on disk." % shown(path)
	if took_theirs:
		text += " Your version is saved as %s.mine." % shown(path)
	return text + "\n\nReload opens the newer one and drops the unsaved changes in the editor."


static func resolve_text(path: String) -> String:
	return "%s changed on the server since your copy.\n\nKeep Mine puts your version on top of theirs. Take Theirs uses the server's version and saves yours as %s.mine. Later keeps your lock and your file as they are, and the file cannot be committed until you choose." % [shown(path), shown(path)]


static func unlock_text(paths: Array) -> String:
	var names := PackedStringArray()
	for path in paths:
		names.append(shown(path))
	return "%s has unsaved changes.\n\nIf you unlock it, they cannot be pushed." % ", ".join(names)
