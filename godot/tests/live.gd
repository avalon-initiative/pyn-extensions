extends SceneTree
## Runs the lock service and dock in the dev server's sample project (as alice, with art/enemy.png held by bob). Run with `make check-godot-live`.

const PynClient := preload("res://addons/pyn/pyn_client.gd")
const LockService := preload("res://addons/pyn/lock_service.gd")
const Rules := preload("res://addons/pyn/rules.gd")

var dock: Control
var menu: LockService
var devserver := ""
var messages: Array = []
var frames := 0
var failures := 0
var done := false
var report := {}
var arena := "res://levels/arena.tscn"


func expect(condition: bool, label: String) -> void:
	print(("ok   " if condition else "FAIL ") + label)
	if not condition:
		failures += 1


func _initialize() -> void:
	var client := PynClient.new(OS.get_environment("PYN_BIN"))
	menu = LockService.new(client, func(message: String): messages.append(message))
	dock = load("res://addons/pyn/lock_dock.gd").new(menu)
	devserver = get_script().resource_path.get_base_dir().path_join("../../scripts/devserver.py").simplify_path()
	root.add_child(dock)
	menu.start()
	_run.call_deferred()


func _idle() -> void:
	while menu.is_busy():
		await process_frame


func state_of(path: String) -> int:
	return menu.states.get(path, {}).get("state", -1)


func bob(args: Array) -> void:
	var output := []
	OS.execute("python3", ["-I", devserver, "run", "bob"] + args, output)


func alice(args: Array) -> void:
	var output := []
	OS.execute("python3", ["-I", devserver, "run", "alice"] + args, output)


func text_of(path: String) -> String:
	return FileAccess.get_file_as_string(path)


## Replaces the file the way the editor saves: a new file over the read-only one.
func write(path: String, content: String) -> void:
	DirAccess.remove_absolute(path)
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(content)


func scene(node: String) -> String:
	return '[gd_scene format=3]\n\n[node name="%s" type="Node2D"]\n' % node


## bob locks, saves, commits and pushes a new version of a file.
func bob_pushes(path: String, content: String) -> void:
	bob(["lock", path])
	write(OS.get_environment("PYN_DEV_DIR").path_join("workspace-bob").path_join(path), content)
	bob(["add", path])
	bob(["commit", "-m", "bob: " + path])
	bob(["push"])
	bob(["unlock", path])


## Locks one file as the add-on does and returns the report.
func lock(path: String, level: int, resolve := "") -> Dictionary:
	menu.level_of = func(_p: String): return level
	report = {}
	menu.lock_files([path], func(r: Dictionary): report = r, resolve)
	await _idle()
	return report


func _unlock_arena() -> void:
	menu.unlock_files([arena])
	await _idle()


## Waits for the watch to bring a change, with no refresh asked for.
func _until(condition: Callable) -> bool:
	for i in 1000:
		if condition.call():
			return true
		await create_timer(0.01).timeout
	return false


func _run() -> void:
	await _idle()
	var items: Array = dock.tree.get_root().get_children()
	var rows := items.map(func(item: TreeItem): return [item.get_text(0), item.get_text(1)])
	expect(rows == [["art/enemy.png", "bob"]], "dock shows %s (%s)" % [rows, dock.message.text])

	expect(menu.known and menu.exclusive_read_only, "the state is known and exclusive files are read-only here")
	var pid := menu.watch_pid()
	expect(pid > 0 and OS.is_process_running(pid), "the lock watch runs")

	bob(["unlock", "art/enemy.png"])
	expect(await _until(func(): return state_of("res://art/enemy.png") == PynClient.State.FREE), "bob's unlock reaches the state by itself")
	var rows_now: Array = dock.tree.get_root().get_children().map(func(item: TreeItem): return item.get_text(0))
	expect(rows_now.is_empty(), "the dock follows: %s" % [rows_now])
	bob(["lock", "art/enemy.png"])
	expect(await _until(func(): return state_of("res://art/enemy.png") == PynClient.State.TAKEN), "bob's lock reaches the state by itself")

	menu.refresh()
	await _idle()
	expect(state_of("res://art/hero.png") == PynClient.State.FREE, "a free exclusive file is free")
	expect(state_of("res://art/enemy.png") == PynClient.State.TAKEN, "bob's file is taken")
	expect(state_of("res://README.md") == PynClient.State.SHARED, "a shared file has no state")

	menu.lock_files(["res://art/hero.png"])
	await _idle()
	expect(state_of("res://art/hero.png") == PynClient.State.YOURS and messages.is_empty(), "locks quietly")
	expect(FileAccess.get_unix_permissions("res://art/hero.png") & 0x80 != 0, "the locked file is writable")

	menu.unlock_files(["res://art/hero.png"])
	await _idle()
	expect(state_of("res://art/hero.png") == PynClient.State.FREE and messages.is_empty(), "unlocks quietly")
	expect(FileAccess.get_unix_permissions("res://art/hero.png") & 0x80 == 0, "the unlocked file is read-only")

	menu.lock_files(["res://art/enemy.png"])
	await _idle()
	expect(state_of("res://art/enemy.png") == PynClient.State.TAKEN, "bob keeps his lock")
	expect(messages.size() == 1 and messages[0].contains("locked by bob until"), "names the holder: %s" % [messages])

	messages.clear()
	menu.lock_files(["res://-dash.gd"])
	await _idle()
	expect(messages.size() == 1 and not messages[0].contains("not in a pyn workspace"), "a name starting with - is a path: %s" % [messages])

	var choices := PynClient.menu_choices(PackedStringArray(["res://art/enemy.png", "res://README.md"]), menu.states)
	expect(choices.lock.is_empty() and choices.unlock.is_empty() and choices.taken.size() == 1, "offers no lock or unlock on those")
	await _newer_version_cases()
	await _stale_and_close(pid)
	done = true
	quit(1 if failures else 0)


## A newer version on the server: bob's work must survive alice's lock, save and push.
func _newer_version_cases() -> void:
	var L := Rules.Level
	bob_pushes("levels/arena.tscn", scene("Bob1"))
	menu.refresh()
	await _idle()
	var before := text_of(arena)
	var r := await lock(arena, L.UNSAVED)
	expect(r.behind == [arena] and state_of(arena) == PynClient.State.FREE and text_of(arena) == before, "unsaved edits and a newer server version: not locked, file untouched: %s" % [r])
	expect(r.resolve.is_empty() and r.changed.is_empty(), "nothing else is reported")

	# Alice saves (Godot writes the file), then locks: a side must be chosen
	write(arena, scene("Alice1"))
	r = await lock(arena, L.OPEN)
	expect(r.resolve == [arena] and state_of(arena) == PynClient.State.YOURS and text_of(arena) == scene("Alice1"), "a saved file behind the server takes the lock and needs a side: %s" % [r])
	r = await lock(arena, L.OPEN, "--keep-mine")
	expect(state_of(arena) == PynClient.State.YOURS and text_of(arena) == scene("Alice1") and r.older.is_empty(), "keep mine locks and keeps the saved file: %s" % [r])
	alice(["add", "levels/arena.tscn"])
	alice(["commit", "-m", "alice: arena on top of bob"])
	alice(["push"])
	var log := []
	OS.execute("python3", ["-I", devserver, "run", "alice", "log", "--oneline"], log)
	expect(str(log[0]).contains("bob: levels/arena.tscn") and str(log[0]).contains("alice: arena on top of bob"), "bob's version stays in the history under alice's: %s" % [log])
	await _unlock_arena()

	# Take theirs: the server's version is on disk and alice's is set aside
	bob_pushes("levels/arena.tscn", scene("Bob2"))
	menu.refresh()
	await _idle()
	write(arena, scene("Alice2"))
	r = await lock(arena, L.OPEN)
	expect(r.resolve == [arena], "a second newer version needs a side: %s" % [r])
	r = await lock(arena, L.UNSAVED, "--take-theirs")
	expect(text_of(arena) == scene("Bob2") and text_of(arena + ".mine") == scene("Alice2"), "take theirs puts bob's version in place and alice's in .mine")
	expect(r.older == [arena] and state_of(arena) == PynClient.State.YOURS, "the open version is told apart as older: %s" % [r])
	await _unlock_arena()
	DirAccess.remove_absolute(arena + ".mine")

	# A clean open scene follows the file; a closed one is only locked
	bob_pushes("levels/arena.tscn", scene("Bob3"))
	menu.refresh()
	await _idle()
	r = await lock(arena, L.OPEN)
	expect(r.reload == [arena] and text_of(arena) == scene("Bob3") and state_of(arena) == PynClient.State.YOURS, "a clean open scene that the lock changed is reloaded: %s" % [r])
	await _unlock_arena()
	bob_pushes("levels/arena.tscn", scene("Bob4"))
	menu.refresh()
	await _idle()
	r = await lock(arena, L.CLOSED)
	expect(r.reload.is_empty() and r.older.is_empty() and r.changed == [arena] and text_of(arena) == scene("Bob4"), "a closed file is locked and brought up to date: %s" % [r])
	await _unlock_arena()
	menu.level_of = func(_p: String): return L.CLOSED


## A failed read keeps the last state; closing the editor with a silent server does not wait.
func _stale_and_close(watch_pid: int) -> void:
	var cli := menu.client.cli
	menu.client.cli = "no-such-pyn"
	menu.refresh()
	await _idle()
	expect(menu.known and menu.stale and not menu.states.is_empty(), "a failed read keeps the last state and marks it old")
	expect(dock.message.text.contains("Out of date"), "the dock says the state is old: %s" % dock.message.text)
	menu.client.cli = cli
	menu.refresh()
	await _idle()
	expect(menu.known and not menu.stale and not dock.message.text.contains("Out of date"), "the next good read clears it")

	if OS.get_name() == "Windows":
		return
	var server_pid := int(FileAccess.get_file_as_string(OS.get_environment("PYN_DEV_DIR").path_join("server.pid")))
	OS.execute("kill", ["-STOP", str(server_pid)])
	menu.refresh()
	await create_timer(0.6).timeout
	var started := Time.get_ticks_msec()
	menu.stop()
	var took := Time.get_ticks_msec() - started
	OS.execute("kill", ["-CONT", str(server_pid)])
	expect(took < 2000, "closing with a silent server does not wait (%d ms)" % took)
	var children := []
	OS.execute("pgrep", ["-P", str(OS.get_process_id())], children)
	var rest := PackedStringArray(str(children[0]).split("\n", false)).size()
	OS.execute("ps", ["-p", str(watch_pid), "-o", "stat="], children)
	expect(str(children[-1]).strip_edges() in ["", "Z"], "the watch process is gone: %s" % [children])
	expect(rest <= 1, "no CLI process is left behind (%d children)" % rest)


func _process(_delta: float) -> bool:
	frames += 1
	if not done and frames > 6000:
		print("FAIL the live test never finished")
		quit(1)
	OS.delay_msec(5)
	return false
