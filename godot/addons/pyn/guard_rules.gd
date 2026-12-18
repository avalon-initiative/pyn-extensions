@tool
extends RefCounted
## Decisions and texts of the edit guard. Static and free of editor state, so tests can reach every row.

const PynClient := preload("pyn_client.gd")
const HELD_DIR := "res://.godot/pyn/held/"

## What stands between the user and a write of a file.
enum Verdict { OPEN, FREE, TAKEN }
enum Disk { MISSING, READ_ONLY, WRITABLE }


## `info` is a PynClient.classify() result, empty when the file is not known to the server.
static func verdict(known: bool, info: Dictionary, disk: int, read_only_policy: bool) -> int:
	if not known or info.is_empty() or disk == Disk.MISSING:
		return Verdict.OPEN
	# Writable although pyn keeps exclusive files read-only: locked since the last read
	if read_only_policy and disk == Disk.WRITABLE:
		return Verdict.OPEN
	match info.state:
		PynClient.State.FREE:
			return Verdict.FREE
		PynClient.State.TAKEN:
			return Verdict.TAKEN
	return Verdict.OPEN


static func disk_of(path: String) -> int:
	if not FileAccess.file_exists(path):
		return Disk.MISSING
	var writable := FileAccess.get_unix_permissions(path) & 0x80 != 0
	if OS.get_name() == "Windows":
		writable = not FileAccess.get_read_only_attribute(path)
	return Disk.WRITABLE if writable else Disk.READ_ONLY


## Changes with the state, so a question is asked once until the state moves.
static func signature(info: Dictionary) -> String:
	return "%s|%s|%s" % [info.get("state", -1), info.get("owner", ""), info.get("expires_at", "")]


static func is_scene(path: String) -> bool:
	return path.get_extension() in ["tscn", "scn"]


static func extensions_for(res: Resource) -> PackedStringArray:
	if res is PackedScene:
		return PackedStringArray(["tscn", "scn"])
	if res is Script:
		return PackedStringArray(["gd", "cs"])
	if res is Shader:
		return PackedStringArray(["gdshader"])
	return PackedStringArray(["tres", "res"])


static func copy_path(path: String) -> String:
	return HELD_DIR + path.trim_prefix("res://")


static func original_of(copy: String) -> String:
	return "res://" + copy.trim_prefix(HELD_DIR)


static func is_copy(path: String) -> bool:
	return path.begins_with(HELD_DIR)


## Every copy kept by a held save, as res:// paths.
static func list_copies(folder := HELD_DIR) -> Array:
	var found := []
	if not DirAccess.dir_exists_absolute(folder):
		return found
	for file in DirAccess.get_files_at(folder):
		found.append(folder + file)
	for sub in DirAccess.get_directories_at(folder):
		found.append_array(list_copies(folder + sub + "/"))
	return found


static func shown(path: String) -> String:
	return path.trim_prefix("res://")


static func edit_text(path: String, verdict_of: int, info: Dictionary) -> String:
	if verdict_of == Verdict.FREE:
		return "%s is exclusive and nobody holds it.\n\nLock it to keep your change. It cannot be saved otherwise." % shown(path)
	return "%s\n\nYour change cannot be saved while they hold it." % PynClient.holder_text(path, info)


static func held_text(free: Array, taken: Array, states: Dictionary) -> String:
	var lines := PackedStringArray()
	if not free.is_empty():
		lines.append("Not saved: you have not locked")
		for path in free:
			lines.append("  " + shown(path))
	for path in taken:
		lines.append(PynClient.holder_text(path, states.get(path, {})).replace("res://", ""))
	lines.append("")
	lines.append("Your changes stay open. A copy is kept in .godot/pyn/held.")
	return "\n".join(lines)


## One line, for a file that was already explained.
static func held_toast(paths: Array) -> String:
	var names := PackedStringArray()
	for path in paths:
		names.append(shown(path))
	return "Not saved, a copy is kept: %s." % ", ".join(names)


static func unlock_text(paths: Array) -> String:
	var names := PackedStringArray()
	for path in paths:
		names.append(shown(path))
	return "%s has unsaved changes.\n\nIf you unlock it, they cannot be saved." % ", ".join(names)


static func copies_text(copies: Array) -> String:
	var lines := PackedStringArray(["Changes that were not saved last time are kept as copies:"])
	for copy in copies:
		lines.append("  " + shown(original_of(copy)))
	return "\n".join(lines)
