extends SceneTree
## Loads the dock and menu in the dev server's sample project (as alice, with art/enemy.png held by bob). Run with `make check-godot-live`.

const PynClient := preload("res://addons/pyn/pyn_client.gd")
const LockService := preload("res://addons/pyn/lock_service.gd")

var dock: Control
var menu: LockService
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
	dock = load("res://addons/pyn/lock_dock.gd").new(client)
	menu = LockService.new(client, func(message: String): messages.append(message))
	root.add_child(dock)
	_run.call_deferred()


func _idle() -> void:
	while dock.is_busy() or menu.is_busy():
		await process_frame


func state_of(path: String) -> int:
	return menu.states.get(path, {}).get("state", -1)


func _run() -> void:
	await _idle()
	var items: Array = dock.tree.get_root().get_children()
	var rows := items.map(func(item: TreeItem): return [item.get_text(0), item.get_text(1)])
	expect(rows == [["art/enemy.png", "bob"]], "dock shows %s (%s)" % [rows, dock.message.text])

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
	done = true
	quit(1 if failures else 0)


func _process(_delta: float) -> bool:
	frames += 1
	if not done and frames > 6000:
		print("FAIL the live test never finished")
		quit(1)
	OS.delay_msec(5)
	return false
