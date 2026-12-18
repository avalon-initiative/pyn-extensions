extends SceneTree
## Runs the lock service and dock in the dev server's sample project (as alice, with art/enemy.png held by bob). Run with `make check-godot-live`.

const PynClient := preload("res://addons/pyn/pyn_client.gd")
const LockService := preload("res://addons/pyn/lock_service.gd")

var dock: Control
var menu: LockService
var devserver := ""
var wrapper := ""
var messages: Array = []
var frames := 0
var failures := 0
var done := false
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
	bob(["pull"])
	bob(["lock", path])
	write(OS.get_environment("PYN_DEV_DIR").path_join("workspace-bob").path_join(path), content)
	bob(["add", path])
	bob(["commit", "-m", "bob: " + path])
	bob(["push"])
	bob(["unlock", path])


## Locks one file as the add-on does and returns what it told the user.
func lock(path: String) -> String:
	messages.clear()
	menu.lock_files([path])
	await _idle()
	return "\n".join(messages)


func unlock(path: String) -> void:
	menu.unlock_files([path])
	await _idle()


func is_writable(path: String) -> bool:
	return FileAccess.get_unix_permissions(path) & 0x80 != 0


## The processes whose command line holds `text`, as pids.
func running(text: String) -> PackedStringArray:
	var output := []
	OS.execute("pgrep", ["-f", text], output)
	return str(output[0]).split("\n", false)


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

	expect(menu.known, "the state is known")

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
	expect(is_writable("res://art/hero.png"), "the locked file is writable")

	menu.unlock_files(["res://art/hero.png"])
	await _idle()
	expect(state_of("res://art/hero.png") == PynClient.State.FREE and messages.is_empty(), "unlocks quietly")
	expect(not is_writable("res://art/hero.png"), "the unlocked file is read-only")

	menu.lock_files(["res://art/enemy.png"])
	await _idle()
	expect(state_of("res://art/enemy.png") == PynClient.State.TAKEN, "bob keeps his lock")
	expect(messages.size() == 1 and messages[0].contains("locked by bob until"), "names the holder: %s" % [messages])

	for path in ["levels/-dash.tscn", "levels/we ird [x] ü.tscn"]:
		write("res://" + path, scene("New"))
		alice(["add", "--", path])
		alice(["lock", "--", path])
	alice(["commit", "-m", "odd names"])
	alice(["push"])
	for path in ["levels/-dash.tscn", "levels/we ird [x] ü.tscn"]:
		alice(["unlock", "--", path])
		menu.refresh()
		await _idle()
		expect(state_of("res://" + path) == PynClient.State.FREE, "%s is on the server" % path)
		expect(await lock("res://" + path) == "" and state_of("res://" + path) == PynClient.State.YOURS, "locks %s: %s" % [path, messages])
		await unlock("res://" + path)
	expect((await lock("res://no-such.png")).contains("not on the server"), "a file the server does not have is said so: %s" % [messages])

	var choices := PynClient.menu_choices(PackedStringArray(["res://art/enemy.png", "res://README.md"]), menu.states)
	expect(choices.lock.is_empty() and choices.unlock.is_empty() and choices.taken.size() == 1, "offers no lock or unlock on those")
	await _live_state_cases()
	await _newer_version_cases()
	await _subfolder()
	await _stale_and_close()
	done = true
	quit(1 if failures else 0)


## What the watch alone would miss.
func _live_state_cases() -> void:
	var hero := "res://art/hero.png"
	for pid in running(menu.client.cli + " [l]ocks --watch"):
		OS.execute("kill", [pid])
	bob(["lock", "art/hero.png"])
	expect(await _until(func(): return state_of(hero) == PynClient.State.TAKEN), "a lock taken while the watch was down shows by itself")
	expect(await _until(func(): return menu._watch != null), "the watch runs again")

	menu._watch.stop()
	menu._watch = null
	menu._watch_code = "unauthenticated"
	menu.refresh()
	await _idle()
	expect(menu._watch != null, "after a refused sign-in, a good read starts the watch again")
	bob(["unlock", "art/hero.png"])
	expect(await _until(func(): return state_of(hero) == PynClient.State.FREE), "and changes arrive")

	var folder := OS.get_environment("PYN_DEV_DIR").path_join("workspace-bob/levels")
	DirAccess.make_dir_recursive_absolute(folder)
	write(folder.path_join("brand_new.tscn"), scene("New"))
	bob(["lock", "levels/brand_new.tscn"])
	expect(await _until(func(): return state_of("res://levels/brand_new.tscn") == PynClient.State.TAKEN), "a lock on a file that is new to the repository shows by itself")
	bob(["unlock", "levels/brand_new.tscn"])


## A file the server has a newer version of is never locked and never changed, and the commands in the message work.
func _newer_version_cases() -> void:
	var path := "levels/arena.tscn"
	var ours := PynClient.State.YOURS
	bob_pushes(path, scene("Bob1"))
	var before := text_of(arena)
	var said := await lock(arena)
	expect(said.contains("pyn update") and state_of(arena) == PynClient.State.FREE and text_of(arena) == before, "an old copy is not locked or touched: " + said)
	alice(["update"])
	expect(text_of(arena) == scene("Bob1"), "pyn update brings bob's version")
	var modified := FileAccess.get_modified_time(arena)
	expect(await lock(arena) == "" and state_of(arena) == ours and is_writable(arena), "then it locks")
	expect(FileAccess.get_modified_time(arena) == modified and text_of(arena) == scene("Bob1"), "the lock changes nothing but the read-only bit")
	write(arena, scene("Alice0"))
	await unlock(arena)
	expect(text_of(arena) == scene("Alice0"), "unlocking leaves changes alone")
	expect(await lock(arena) == "" and text_of(arena) == scene("Alice0"), "a changed copy of the newest version locks")
	await unlock(arena)

	# Saved without the lock while bob publishes: the command keeps alice's version on top of bob's
	bob_pushes(path, scene("Bob2"))
	write(arena, scene("Alice1"))
	said = await lock(arena)
	expect(said.contains('pyn lock --keep-mine "levels/arena.tscn"') and state_of(arena) == PynClient.State.FREE and text_of(arena) == scene("Alice1"), "a changed old copy is not locked or touched")
	alice(["lock", "--keep-mine", path])
	expect(text_of(arena) == scene("Alice1"), "keep mine keeps the saved file")
	alice(["add", path])
	alice(["commit", "-m", "alice: arena on top of bob"])
	alice(["push"])
	var log := []
	OS.execute("python3", ["-I", devserver, "run", "alice", "log", "--oneline"], log)
	expect(str(log[0]).contains("bob: levels/arena.tscn") and str(log[0]).contains("alice: arena on top of bob"), "bob's version stays in the history under alice's")
	alice(["unlock", path])

	bob_pushes(path, scene("Bob3"))
	write(arena, scene("Alice2"))
	expect((await lock(arena)).contains("--take-theirs"), "the message names the other side too")
	alice(["lock", "--take-theirs", path])
	expect(text_of(arena) == scene("Bob3") and text_of(arena + ".mine") == scene("Alice2"), "take theirs puts bob's version in place and alice's in .mine")
	alice(["unlock", path])
	DirAccess.remove_absolute(arena + ".mine")

	# A commit of alice's that was never pushed, on an older version than bob's
	alice(["lock", path])
	write(arena, scene("Alice3"))
	alice(["add", path])
	alice(["commit", "-m", "alice: not pushed"])
	alice(["unlock", path])
	bob_pushes(path, scene("Bob4"))
	expect((await lock(arena)).contains("newer version") and text_of(arena) == scene("Alice3"), "an unpushed commit on an old version is not locked")
	alice(["reset", "HEAD~1"])
	alice(["lock", "--take-theirs", path])
	alice(["unlock", path])
	DirAccess.remove_absolute(arena + ".mine")
	expect(text_of(arena) == scene("Bob4"), "back on the server's version")

	# A push between the look and the lock: the server refuses the old revision
	var revision: int = PynClient.revisions(menu.client.files().data, "")[arena]
	bob_pushes(path, scene("Bob5"))
	var refused := menu.client.lock(path, revision)
	expect(not refused.ok and refused.code == "stale_base" and text_of(arena) == scene("Bob4"), "a push in that moment makes the server refuse: %s" % [refused])
	alice(["update"])

	# One old file does not stop the others
	bob_pushes(path, scene("Bob6"))
	messages.clear()
	menu.lock_files([arena, "res://art/hero.png"])
	await _idle()
	expect(messages.size() == 1 and state_of(arena) == PynClient.State.FREE and state_of("res://art/hero.png") == ours, "the rest of a selection is locked: %s" % [messages])
	await unlock("res://art/hero.png")
	alice(["update"])


## A project in a subfolder of the repository: the CLI runs in the project folder.
func _subfolder() -> void:
	var prefix := PynClient.project_prefix(ProjectSettings.globalize_path("res://levels"))
	var read := LockService.read_states(menu.client, ProjectSettings.globalize_path("res://levels"), "alice")
	expect(prefix == "levels/" and read.states["art/enemy.png"].owner == "bob" and read.states.has("res://arena.tscn"), "locks outside the project are kept with their repository path")


## A failed read keeps the last state; closing the editor with a silent server does not wait.
func _stale_and_close() -> void:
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
	# A wrapper that starts the CLI as a child, without exec, and a server that does not answer
	wrapper = OS.get_temp_dir().path_join("pyn-godot-live-%d.sh" % OS.get_process_id())
	var file := FileAccess.open(wrapper, FileAccess.WRITE)
	file.store_string('#!/bin/sh\n"%s" "$@"\nexit $?\n' % cli)
	file.close()
	FileAccess.set_unix_permissions(wrapper, 0x1ED)
	var server := FileAccess.get_file_as_string(OS.get_environment("PYN_DEV_DIR").path_join("server.pid"))
	for program in [cli, wrapper]:
		menu.stop()
		menu = LockService.new(PynClient.new(program), func(message: String): messages.append(message))
		menu.start()
		await _idle()
		expect(menu.known, "reads through %s" % program.get_file())
		expect(await _until(func(): return not running(program + " [l]ocks --watch").is_empty()), "the lock watch runs")
		OS.execute("kill", ["-STOP", server])
		menu.refresh()
		await create_timer(0.6).timeout
		var started := Time.get_ticks_msec()
		menu.stop()
		var took := Time.get_ticks_msec() - started
		OS.execute("kill", ["-CONT", server])
		expect(took < 500, "stopping with a silent server does not wait (%d ms)" % took)
		expect(running(program + " [l]ocks --watch").is_empty(), "the watch process is gone")
	DirAccess.remove_absolute(wrapper)


func _process(_delta: float) -> bool:
	frames += 1
	if not done and frames > 20000:
		print("FAIL the live test never finished")
		quit(1)
	OS.delay_msec(5)
	return false
