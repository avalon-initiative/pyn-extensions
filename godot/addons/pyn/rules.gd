@tool
extends RefCounted
## What the add-on decides and says. Static and free of editor state, so tests reach every row.

const PynClient := preload("pyn_client.gd")


static func is_scene(path: String) -> bool:
	return path.get_extension() in ["tscn", "scn"]


## Exclusive and not yours: the only states a warning is about.
static func warns(info: Dictionary) -> bool:
	return info.get("state", PynClient.State.SHARED) in [PynClient.State.FREE, PynClient.State.TAKEN]


## Changes with who holds the file, not with the lease, so a warning is not repeated when a lease is renewed.
static func signature(info: Dictionary) -> String:
	return "%s|%s" % [info.get("state", -1), info.get("owner", "")]


static func bar_text(path: String, info: Dictionary, stale: bool) -> String:
	var text: String
	if info.state == PynClient.State.FREE:
		text = "pyn: exclusive, not locked by you."
	else:
		text = "pyn: locked by %s." % holder_until(info)
	return text + (" (state may be old)" if stale else "")


static func holder_until(info: Dictionary) -> String:
	var who: String = info.owner if not info.owner.is_empty() else "someone"
	return who + (" until " + PynClient.utc_text(info.expires_at) if not info.expires_at.is_empty() else "")


static func edit_text(path: String, info: Dictionary) -> String:
	if info.state == PynClient.State.FREE:
		return "%s is exclusive and nobody holds it. Lock it, or the change cannot be pushed." % PynClient.cli_path(path)
	return "%s Your change cannot be pushed while they hold it." % PynClient.holder_text(path, info)


static func save_text(path: String, info: Dictionary) -> String:
	if info.state == PynClient.State.FREE:
		return "Saved %s without the lock. Lock it, or it cannot be pushed." % PynClient.cli_path(path)
	return "Saved %s, but it is locked by %s. It cannot be pushed." % [PynClient.cli_path(path), holder_until(info)]


static func newer_text(paths: Array) -> String:
	var file := '"%s"' % PynClient.cli_path(paths[0]) if paths.size() == 1 else "<file>"
	return ("Not locked, because the server has a newer version: %s.\n" % names(paths)
		+ "Not changed by you: run `pyn update`, switch back to Godot and let it reload, then lock it.\n"
		+ "Changed by you: save it, then run `pyn lock --keep-mine %s` or `pyn lock --take-theirs %s`." % [file, file])


static func unlock_text(paths: Array) -> String:
	return "Unsaved changes: %s.\n\nOnce unlocked, they cannot be pushed." % names(paths)


static func names(paths: Array) -> String:
	var text := ", ".join(paths.slice(0, 5).map(PynClient.cli_path))
	return text + (" and %d more" % (paths.size() - 5) if paths.size() > 5 else "")
