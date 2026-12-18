extends SceneTree
## Unit tests; needs no server. Run with `make check-godot`.

const PynClient := preload("res://addons/pyn/pyn_client.gd")
const LockService := preload("res://addons/pyn/lock_service.gd")
const LockWatch := preload("res://addons/pyn/lock_watch.gd")
const Rules := preload("res://addons/pyn/guard_rules.gd")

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

	_test_events(states)
	_test_rules()
	expect(PynClient.in_workspace(OS.get_temp_dir()) == DirAccess.dir_exists_absolute(OS.get_temp_dir().path_join(".pyn")), "a folder without .pyn is not a workspace")
	var scratch := OS.get_temp_dir().path_join("pyn-godot-test-%d" % OS.get_process_id())
	DirAccess.make_dir_recursive_absolute(scratch.path_join("sub/deeper"))
	expect(not PynClient.in_workspace(scratch.path_join("sub/deeper")), "no .pyn above means no workspace")
	DirAccess.make_dir_recursive_absolute(scratch.path_join(".pyn"))
	expect(PynClient.in_workspace(scratch.path_join("sub/deeper")), "a .pyn above makes a workspace")
	DirAccess.remove_absolute(scratch.path_join(".pyn"))
	DirAccess.remove_absolute(scratch.path_join("sub/deeper"))
	DirAccess.remove_absolute(scratch.path_join("sub"))
	DirAccess.remove_absolute(scratch)

	expect(PynClient.new("no-such-pyn").check().code == "no_cli", "reports a missing CLI")
	_later.call_deferred()


func _later() -> void:
	if OS.get_name() != "Windows":
		await _test_watch()
	quit(1 if failures else 0)


func _test_events(base: Dictionary) -> void:
	var enemy := "res://art/enemy.png"
	var event := func(type: String, path: String, holder = null, expires = null) -> Dictionary:
		return {"version": 1, "type": type, "path": path, "holder": holder, "expires_at": expires}
	var states := base.duplicate(true)
	var free_path := ""
	for path in states:
		if states[path].state == PynClient.State.FREE:
			free_path = path
	var result := LockService.apply_event(states, event.call("lock.released", "art/enemy.png"), "alice", "")
	expect(result.path == enemy and states[enemy].state == PynClient.State.FREE and states[enemy].owner == "", "a release frees the file")
	result = LockService.apply_event(states, event.call("lock.acquired", "art/enemy.png", "bob", "2030-01-02T00:00:00Z"), "alice", "")
	expect(result.path == enemy and states[enemy].state == PynClient.State.TAKEN and states[enemy].owner == "bob" and states[enemy].expires_at == "2030-01-02T00:00:00Z", "someone else's lock takes the file")
	expect(LockService.apply_event(states, event.call("lock.acquired", "art/enemy.png", "bob", "2030-01-02T00:00:00Z"), "alice", "").path == "", "a repeated event changes nothing")
	result = LockService.apply_event(states, event.call("lock.acquired", "art/enemy.png", "alice", "2030-01-02T00:00:00Z"), "alice", "")
	expect(result.reread and result.path == "", "a lock by your account is read again to tell your agent's apart")
	states[enemy] = PynClient.classify({"mode": "exclusive", "lock": {"owner": "alice", "yours": true, "expires_at": "2030-01-01T00:00:00Z"}}, "alice")
	result = LockService.apply_event(states, event.call("lock.expiring", "art/enemy.png", "alice", "2030-01-01T01:00:00Z"), "alice", "")
	expect(result.path == enemy and states[enemy].expires_at == "2030-01-01T01:00:00Z" and states[enemy].state == PynClient.State.YOURS, "an expiring lock moves its end")
	expect(LockService.apply_event(states, event.call("lock.expired", "art/enemy.png"), "alice", "").path == enemy and states[enemy].state == PynClient.State.FREE, "an expired lock frees the file")
	expect(LockService.apply_event(states, event.call("lock.forced", "art/enemy.png", null, null), "alice", "").path == "", "a file that is free stays free")
	expect(LockService.apply_event(states, event.call("lock.acquired", "art/hidden.png", "bob"), "alice", "").path == "", "a file with no state is left alone")
	expect(LockService.apply_event(states, event.call("lock.acquired", "other/enemy.png", "bob"), "alice", "game/").path == "", "a file outside the project is left alone")
	expect(LockService.apply_event(states, {"type": "lock.later", "path": "art/enemy.png"}, "alice", "").path == "", "an event type from a later version is skipped")
	expect(LockService.apply_event(states, event.call("lock.acquired", "art/enemy.png", null), "alice", "").path == enemy and states[enemy].owner == "", "a public repository gives no holder")
	expect(LockService.diff({"a": 1, "b": 2}, {"b": 3, "c": 4}).size() == 3, "a read reports what changed, appeared and went")
	expect(LockService.diff({"a": 1}, {"a": 1}).is_empty(), "a read of the same state reports nothing")


## `echo` stands in for a CLI that prints one line and ends.
func _test_watch() -> void:
	var watch := LockWatch.new()
	var lines := []
	var ended := [false]
	watch.line.connect(func(text: String): lines.append(text))
	watch.ended.connect(func(): ended[0] = true)
	expect(watch.start("echo"), "starts a process")
	for i in 500:
		if ended[0]:
			break
		await create_timer(0.01).timeout
	expect(lines == ["locks --watch --json"] and ended[0], "reads its line and notices that it ended: %s" % [lines])
	expect(not watch.is_running(), "an ended watch is not running")
	var missing := LockWatch.new()
	var missing_ended := [false]
	missing.ended.connect(func(): missing_ended[0] = true)
	missing.start("no-such-pyn")
	for i in 500:
		if missing_ended[0]:
			break
		await create_timer(0.01).timeout
	expect(missing_ended[0], "a program that cannot run ends the watch at once")
	var again := LockWatch.new()
	again.start("cat")
	again.stop()
	again.stop()
	expect(not again.is_running(), "stop can be called twice")


func _test_rules() -> void:
	var S := PynClient.State
	var V := Rules.Verdict
	var D := Rules.Disk
	var info := func(state: int) -> Dictionary: return {"state": state, "owner": "bob", "expires_at": "2030-01-01T20:00:00Z"}
	# known, state (-1: not on the server), disk, exclusive_read_only, expected
	var rows := [
		[false, S.FREE, D.READ_ONLY, true, V.OPEN, "state not read yet"],
		[false, S.TAKEN, D.READ_ONLY, true, V.OPEN, "state not read yet, held by someone"],
		[true, -1, D.READ_ONLY, true, V.OPEN, "a file the server does not know"],
		[true, S.SHARED, D.READ_ONLY, true, V.OPEN, "shared and read-only"],
		[true, S.SHARED, D.WRITABLE, true, V.OPEN, "shared and writable"],
		[true, S.YOURS, D.WRITABLE, true, V.OPEN, "locked by you"],
		[true, S.YOURS, D.READ_ONLY, true, V.OPEN, "locked by you, still read-only on disk"],
		[true, S.FREE, D.READ_ONLY, true, V.FREE, "free and read-only"],
		[true, S.TAKEN, D.READ_ONLY, true, V.TAKEN, "held by someone and read-only"],
		[true, S.FREE, D.WRITABLE, true, V.OPEN, "free but writable: locked since the last read"],
		[true, S.TAKEN, D.WRITABLE, true, V.OPEN, "held but writable: changed since the last read"],
		[true, S.FREE, D.WRITABLE, false, V.FREE, "free, writable, files are not kept read-only"],
		[true, S.TAKEN, D.WRITABLE, false, V.TAKEN, "held, writable, files are not kept read-only"],
		[true, S.FREE, D.READ_ONLY, false, V.FREE, "free and read-only, files are not kept read-only"],
		[true, S.FREE, D.MISSING, true, V.OPEN, "a free file that is not on disk"],
		[true, S.TAKEN, D.MISSING, false, V.OPEN, "a held file that is not on disk"],
	]
	for row in rows:
		var entry: Dictionary = {} if row[1] == -1 else info.call(row[1])
		expect(Rules.verdict(row[0], entry, row[2], row[3]) == row[4], "verdict: " + row[5])
	expect(Rules.signature(info.call(S.FREE)) != Rules.signature(info.call(S.YOURS)), "a state change changes the signature")
	var moved: Dictionary = info.call(S.TAKEN)
	moved.owner = "carol"
	expect(Rules.signature(info.call(S.TAKEN)) != Rules.signature(moved), "a new holder changes the signature")
	expect(Rules.signature(info.call(S.TAKEN)) == Rules.signature(info.call(S.TAKEN)), "the same state keeps its signature")
	expect(Rules.copy_path("res://levels/arena.tscn") == "res://.godot/pyn/held/levels/arena.tscn", "a copy keeps the folder and the extension")
	expect(Rules.original_of(Rules.copy_path("res://a/b.tres")) == "res://a/b.tres", "a copy maps back to its file")
	expect(Rules.is_copy(Rules.copy_path("res://a.tscn")) and not Rules.is_copy("res://a.tscn"), "recognizes its own copies")
	expect(Rules.extensions_for(PackedScene.new()) == PackedStringArray(["tscn", "scn"]), "a scene is held as tscn or scn")
	expect(Rules.extensions_for(GDScript.new()) == PackedStringArray(["gd", "cs"]), "a script is held as gd or cs")
	expect(Rules.extensions_for(Shader.new()) == PackedStringArray(["gdshader"]), "a shader is held as gdshader")
	expect(Rules.extensions_for(Resource.new()) == PackedStringArray(["tres", "res"]), "other resources are held as tres or res")
	expect(Rules.edit_text("res://a.tscn", V.FREE, info.call(S.FREE)).contains("nobody holds it"), "a free file says nobody holds it")
	expect(Rules.edit_text("res://a.tscn", V.TAKEN, info.call(S.TAKEN)).contains("locked by bob until 2030-01-01 20:00 UTC"), "a held file says who and until when")
	var held := Rules.held_text(["res://a.tscn"], ["res://b.tres"], {"res://b.tres": info.call(S.TAKEN)})
	expect(held.contains("a.tscn") and held.contains("b.tres is locked by bob"), "the held text names both kinds")
	expect(Rules.held_toast(["res://a.tscn", "res://b.tres"]) == "Not saved, a copy is kept: a.tscn, b.tres.", "the toast is one line naming the files")
	expect(Rules.unlock_text(["res://a.tscn"]).contains("a.tscn has unsaved changes"), "the unlock text names the file")
