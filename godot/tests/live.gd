extends SceneTree
## Runs the lock service and dock in the dev server's sample project (as alice, with art/enemy.png held by bob). Run with `make check-godot-live`.

const PynClient := preload("res://addons/pyn/pyn_client.gd")
const LockService := preload("res://addons/pyn/lock_service.gd")

var dock: Control
var menu: LockService
var devserver := ""
var messages: Array = []
var frames := 0
var failures := 0
var done := false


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
	menu.stop()
	var output := []
	OS.execute("ps", ["-p", str(pid), "-o", "stat="], output)
	expect(str(output[0]).strip_edges() in ["", "Z"], "the watch process ends with the service: %s" % [output])
	done = true
	quit(1 if failures else 0)


func _process(_delta: float) -> bool:
	frames += 1
	if not done and frames > 6000:
		print("FAIL the live test never finished")
		quit(1)
	OS.delay_msec(5)
	return false
