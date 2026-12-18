extends SceneTree
## Unit tests; needs no server. Run with `make check-godot`.

const PynClient := preload("res://addons/pyn/pyn_client.gd")

var failures := 0


func expect(condition: bool, label: String) -> void:
	print(("ok   " if condition else "FAIL ") + label)
	if not condition:
		failures += 1


func example(name: String) -> String:
	var path := ProjectSettings.globalize_path("res://").path_join("../shared/schemas/examples/" + name)
	return FileAccess.get_file_as_string(path)


func _init() -> void:
	var locks := PynClient.parse(0, example("locks.two.json"))
	expect(locks.ok and locks.data.locks.size() == 2, "reads a lock list")
	var held := PynClient.parse(128, example("error.lock-held.json"))
	expect(not held.ok and held.code == "lock_held", "reads an error document")
	expect(PynClient.parse(129, "").code == "not_pyn", "treats a usage error as not a pyn workspace")
	expect(PynClient.parse(0, "not json").code == "error", "survives unreadable output")
	expect(PynClient.parse(0, '{"version": 2}').code == "old_addon", "refuses a newer document version")

	expect(PynClient.at_least("0.4.3", "0.4.3"), "accepts the minimum version")
	expect(PynClient.at_least("0.10.0", "0.4.3"), "compares version parts as numbers")
	expect(not PynClient.at_least("0.4.2", "0.4.3"), "refuses an older version")

	expect(PynClient.to_res_path("art/a.png", "") == "res://art/a.png", "maps a path at the root")
	expect(PynClient.to_res_path("game/art/a.png", "game/") == "res://art/a.png", "maps a path in a subfolder")
	expect(PynClient.to_res_path("tools/a.png", "game/") == "", "drops a path outside the project")

	var held_error := PynClient.parse(128, example("error.lock-held.json"))
	expect(held_error.lock.owner == "bob", "keeps the lock of a lock_held error")
	expect(PynClient.describe("res://art/enemy.png", held_error) == "art/enemy.png is locked by bob until 2030-01-01 20:00 UTC.", "names the holder and lease end")
	expect(PynClient.describe("res://README.md", PynClient.parse(128, example("error.not-exclusive.json"))).contains("not an exclusive path"), "shows the CLI's message otherwise")
	expect(PynClient.describe("res://a.png", {"ok": true, "data": {"needs_resolve": {"base": 1, "head": 2}}}).contains("--keep-mine"), "explains needs_resolve")
	expect(PynClient.describe("res://a.png", {"ok": true, "data": {}}) == "", "says nothing on success")

	var files: Dictionary = PynClient.parse(0, example("files.sample.json")).data
	var states := PynClient.lock_states(files, "alice", "")
	var states_of := func(path: String): return states[path].state
	expect(states_of.call("res://README.md") == PynClient.State.SHARED, "a shared file has no lock state")
	expect(states_of.call("res://art/enemy.png") == PynClient.State.TAKEN and states["res://art/enemy.png"].owner == "bob", "another user's lock is taken")
	expect(PynClient.lock_states(files, "bob", "")["res://art/enemy.png"].state == PynClient.State.YOURS, "your own lock is yours")
	expect(PynClient.lock_states(files, "", "")["res://art/enemy.png"].state == PynClient.State.TAKEN, "unknown user never owns a lock")
	var free_path := ""
	for path in states:
		if states[path].state == PynClient.State.FREE:
			free_path = path
	expect(free_path != "", "an exclusive file without a lock is free")
	expect(PynClient.lock_states(files, "alice", "game/").is_empty(), "files outside the project have no state")
	expect(PynClient.lock_states(files, "alice", "art/").has("res://enemy.png"), "states follow the project prefix")

	var agent_lock := {"mode": "exclusive", "lock": {"owner": "alice", "yours": false}}
	expect(PynClient.classify(agent_lock, "alice").state == PynClient.State.TAKEN, "a lock of your agent is not yours")

	var choices := PynClient.menu_choices(PackedStringArray([free_path, "res://art/enemy.png", "res://README.md", "res://art/", "res://unknown.png"]), states)
	expect(choices.lock == [free_path] and choices.unlock.is_empty() and choices.taken == ["res://art/enemy.png"], "offers lock on free and holder on taken only")
	expect(PynClient.menu_choices(PackedStringArray(["res://README.md"]), states) == {"lock": [], "unlock": [], "taken": []}, "offers nothing on shared files")
	expect(PynClient.menu_choices(PackedStringArray(["res://art/enemy.png"]), PynClient.lock_states(files, "bob", "")).unlock.size() == 1, "offers unlock on your own lock")
	expect(PynClient.cli_path("res://art/a.png") == "art/a.png", "gives the CLI a path below the project")

	expect(PynClient.new("no-such-pyn").check().code == "no_cli", "reports a missing CLI")
	quit(1 if failures else 0)
