extends SceneTree
## Unit tests; needs no server. Run with `make check-godot`.

const PynClient := preload("res://addons/pyn/pyn_client.gd")
const LockService := preload("res://addons/pyn/lock_service.gd")
const LockWatch := preload("res://addons/pyn/lock_watch.gd")
const Rules := preload("res://addons/pyn/rules.gd")
const EditWatch := preload("res://addons/pyn/edit_watch.gd")

class Console extends Logger:
	var errors := []

	func _log_error(_function: String, _file: String, _line: int, code: String, rationale: String, _notify: bool, _type: int, _traces: Array) -> void:
		errors.append(code + rationale)


var failures := 0
var console := Console.new()
var _wrappers := []


func expect(condition: bool, label: String) -> void:
	print(("ok   " if condition else "FAIL ") + label)
	if not condition:
		failures += 1


func example(name: String) -> String:
	var path := ProjectSettings.globalize_path("res://").path_join("../shared/schemas/examples/" + name)
	return FileAccess.get_file_as_string(path)


func _init() -> void:
	OS.add_logger(console)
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

	expect(PynClient.to_key("art/a.png", "") == "res://art/a.png", "maps a path at the root")
	expect(PynClient.to_key("game/art/a.png", "game/") == "res://art/a.png", "maps a path in a subfolder")
	expect(PynClient.to_key("tools/a.png", "game/") == "tools/a.png", "keeps the repository path outside the project")

	var held_error := PynClient.parse(128, example("error.lock-held.json"))
	expect(held_error.lock.owner == "bob", "keeps the lock of a lock_held error")
	expect(PynClient.describe("res://art/enemy.png", held_error) == "art/enemy.png is locked by bob until 2030-01-01 20:00 UTC.", "names the holder and lease end")
	expect(PynClient.describe("res://README.md", PynClient.parse(128, example("error.not-exclusive.json"))).contains("not an exclusive path"), "shows the CLI's message otherwise")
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
	expect(PynClient.lock_states(files, "alice", "game/")["art/enemy.png"].owner == "bob", "files outside the project keep their repository path")
	expect(PynClient.lock_states(files, "alice", "art/").has("res://enemy.png"), "states follow the project prefix")

	var agent_lock := {"mode": "exclusive", "lock": {"owner": "alice", "yours": false}}
	expect(PynClient.classify(agent_lock, "alice").state == PynClient.State.TAKEN, "a lock of your agent is not yours")

	var choices := PynClient.menu_choices(PackedStringArray([free_path, "res://art/enemy.png", "res://README.md", "res://art/", "res://unknown.png"]), states)
	expect(choices.lock == [free_path] and choices.unlock.is_empty() and choices.taken == ["res://art/enemy.png"], "offers lock on free and holder on taken only")
	expect(PynClient.menu_choices(PackedStringArray(["res://README.md"]), states) == {"lock": [], "unlock": [], "taken": []}, "offers nothing on shared files")
	expect(PynClient.menu_choices(PackedStringArray(["res://art/enemy.png"]), PynClient.lock_states(files, "bob", "")).unlock.size() == 1, "offers unlock on your own lock")
	expect(PynClient.cli_path("res://art/a.png") == "art/a.png", "gives the CLI a path below the project")

	_test_events(states)
	_test_outdated()
	_test_rules()
	_test_stored_resources()
	if OS.get_name() != "Windows":
		_test_end()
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
	expect(console.errors.is_empty(), "nothing was printed as an error: %s" % [console.errors])
	OS.remove_logger(console)
	for path in _wrappers:
		DirAccess.remove_absolute(path)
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
	expect(LockService.apply_event(states, event.call("lock.acquired", "art/new.png", "bob"), "alice", "").reread, "a lock on a file that is not known yet is read")
	expect(not LockService.apply_event(states, event.call("lock.released", "art/new.png"), "alice", "").reread, "a release of one is nothing to show")
	expect(LockService.apply_event({"other/a.png": {"state": PynClient.State.FREE, "owner": "", "expires_at": ""}}, event.call("lock.acquired", "other/a.png", "bob"), "alice", "game/").path == "other/a.png", "a file outside the project follows too")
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
	watch.start("echo")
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
	var slow := wrapper("exec sleep 30")
	var again := LockWatch.new()
	again.start(slow)
	OS.delay_msec(200)
	var started := Time.get_ticks_msec()
	again.stop()
	again.stop()
	expect(not again.is_running() and Time.get_ticks_msec() - started < 500, "stop returns at once and can be called twice")
	var child := LockWatch.new()
	child.start(wrapper("sleep 6"))
	OS.delay_msec(200)
	started = Time.get_ticks_msec()
	child.stop()
	expect(Time.get_ticks_msec() - started < 500, "a child that keeps the pipes open does not hold up stop")


## Only what is not the server's newest revision is refused, whatever else is said about the file.
func _test_outdated() -> void:
	var entry := func(path: String, states: Array, revision = 1, staged := "-") -> Dictionary:
		return {"path": path, "states": states, "revision": revision, "staged": staged}
	var doc := {"files": [
		entry.call("game/behind.tscn", ["behind"]),
		entry.call("game/both.tscn", ["modified", "behind"]),
		entry.call("game/gone.tscn", ["deleted_locally"]),
		entry.call("game/unknown.tscn", ["untracked"], null),
		entry.call("game/added.tscn", [], null, "added"),
		entry.call("game/edited.tscn", ["modified"], 2),
		entry.call("game/commit.tscn", ["local_commit", "needs_lock"], null),
		entry.call("game/shared.gd", ["modified"], null),
		entry.call("game/zero.gd", ["modified"], 0),
	]}
	var server := {"res://gone.tscn": 2, "res://edited.tscn": 2, "res://commit.tscn": 2, "res://shared.gd": 0, "res://zero.gd": 2}
	expect(PynClient.outdated(doc, server, "game/") == ["res://behind.tscn", "res://both.tscn", "res://gone.tscn", "res://unknown.tscn", "res://added.tscn"], "tells the copies that are not the newest: %s" % [PynClient.outdated(doc, server, "game/")])
	expect(PynClient.outdated({}, {}, "").is_empty(), "nothing listed is nothing outdated")
	var files: Dictionary = PynClient.parse(0, example("files.sample.json")).data
	expect(PynClient.revisions(files, "").get("res://art/enemy.png") is int, "reads revisions as whole numbers")
	var unnumbered := {"files": [{"path": "a.gd", "revision": null}, {"path": "b.gd", "revision": 0}]}
	expect(PynClient.revisions(unnumbered, "") == {"res://a.gd": 0, "res://b.gd": 0}, "a file with no revision number is still on the server")


## A script in the temporary folder that stands in for the CLI.
func wrapper(body: String) -> String:
	var path := OS.get_temp_dir().path_join("pyn-godot-%d-%d.sh" % [OS.get_process_id(), body.hash()])
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string("#!/bin/sh\n%s\n" % body)
	file.close()
	FileAccess.set_unix_permissions(path, 0x1ED)
	_wrappers.append(path)
	return path


func _test_stored_resources() -> void:
	var particles := GPUParticles3D.new()
	var material := StandardMaterial3D.new()
	particles.material_override = material
	expect(EditWatch.stored_resources(particles) == [material], "finds the resources a node stores, and reads no hidden draw pass")
	particles.free()
	expect(EditWatch.stored_resources(material) == [material] and EditWatch.stored_resources(null).is_empty(), "a resource counts itself")


func _test_rules() -> void:
	var S := PynClient.State
	var info := func(state: int, owner := "bob") -> Dictionary: return {"state": state, "owner": owner, "expires_at": "2030-01-01T20:00:00Z"}
	expect(Rules.warns(info.call(S.FREE)) and Rules.warns(info.call(S.TAKEN)), "free and taken files warn")
	expect(not Rules.warns(info.call(S.YOURS)) and not Rules.warns(info.call(S.SHARED)) and not Rules.warns({}), "yours, shared and unknown files do not")
	expect(Rules.signature(info.call(S.FREE)) != Rules.signature(info.call(S.YOURS)), "a state change changes the signature")
	expect(Rules.signature(info.call(S.TAKEN)) != Rules.signature(info.call(S.TAKEN, "carol")), "a new holder changes the signature")
	var renewed: Dictionary = info.call(S.TAKEN)
	renewed.expires_at = "2030-01-02T00:00:00Z"
	expect(Rules.signature(info.call(S.TAKEN)) == Rules.signature(renewed), "a renewed lease keeps the signature")
	expect(Rules.is_scene("res://a.tscn") and Rules.is_scene("res://a.scn") and not Rules.is_scene("res://a.tres"), "scenes are told by extension")
	expect(Rules.bar_text("res://a.tscn", info.call(S.FREE), false) == "pyn: exclusive, not locked by you.", "the bar says a free file is not locked by you")
	expect(Rules.bar_text("res://a.tscn", info.call(S.TAKEN), false) == "pyn: locked by bob until 2030-01-01 20:00 UTC.", "the bar names the holder and the lease end")
	expect(Rules.bar_text("res://a.tscn", info.call(S.TAKEN), true).ends_with("(state may be old)"), "the bar says when its state is old")
	expect(Rules.edit_text("res://a.tscn", info.call(S.FREE)).contains("nobody holds it"), "a first edit of a free file says nobody holds it")
	expect(Rules.edit_text("res://a.tscn", info.call(S.TAKEN)).contains("locked by bob until"), "a first edit of a held file says who")
	expect(Rules.save_text("res://a.tscn", info.call(S.FREE)).contains("without the lock"), "a save of a free file says it has no lock")
	expect(Rules.save_text("res://a.tscn", info.call(S.TAKEN)).contains("locked by bob until 2030-01-01 20:00 UTC"), "a save of a held file says who")
	var one := Rules.newer_text(["res://my level.tscn"])
	expect(one.contains("pyn update") and one.contains('pyn lock --keep-mine "my level.tscn"') and one.contains('pyn lock --take-theirs "my level.tscn"'), "a file that is not the newest gets the commands: " + one)
	var many := Rules.newer_text(range(7).map(func(i): return "res://%d.tscn" % i))
	expect(many.contains("4.tscn and 2 more") and many.contains("--keep-mine <file>"), "many files fit in one message")
	expect(Rules.unlock_text(["res://a.tscn"]).contains("Unsaved changes: a.tscn"), "the unlock text names the file")


## A call that is ended returns at once, also when the program started another that keeps the pipes open.
func _test_end() -> void:
	var client := PynClient.new(wrapper("sleep 6"))
	var got := [null]
	var thread := Thread.new()
	thread.start(func(): got[0] = client.exec([]))
	OS.delay_msec(300)
	var started := Time.get_ticks_msec()
	client.end()
	thread.wait_to_finish()
	expect(Time.get_ticks_msec() - started < 500, "an ended call returns at once")
	expect(client.exec([]).code == -1, "an ended client runs nothing")
	var other := PynClient.new("echo")
	var echoed := other.exec(["hello"])
	expect(echoed.code == 0 and echoed.out == "hello", "a call returns its output and exit code: %s" % [echoed])
	var split := PynClient.new(wrapper("printf 'caf\\303'; sleep 0.2; printf '\\251\\nend'")).exec([])
	expect(split.out == "café\nend", "output that arrives in pieces is put together: %s" % [split])
	var loud := PynClient.new(wrapper("seq 1 60000 >&2; seq 1 60000")).exec([])
	expect(loud.code == 0 and loud.out.ends_with("60000"), "a program that fills both pipes ends")
	expect(PynClient.new("false").exec([]).code == 1, "a call returns the exit code of a failure")
