extends SceneTree
## Loads the dock in the dev server's sample project and checks what it lists. Run with `make check-godot-live`.

var dock: Control
var frames := 0


func _initialize() -> void:
	var client: RefCounted = load("res://addons/pyn/pyn_client.gd").new(OS.get_environment("PYN_BIN"))
	dock = load("res://addons/pyn/lock_dock.gd").new(client)
	root.add_child(dock)


func _process(_delta: float) -> bool:
	frames += 1
	if frames > 1 and not dock.is_busy():
		var items: Array = dock.tree.get_root().get_children() if dock.tree.get_root() else []
		var rows := items.map(func(item: TreeItem): return [item.get_text(0), item.get_text(1)])
		var good: bool = rows == [["art/enemy.png", "bob"]]
		print("%s dock shows %s (%s)" % ["ok  " if good else "FAIL", rows, dock.message.text])
		quit(0 if good else 1)
	elif frames > 3000:
		print("FAIL the dock never finished reading")
		quit(1)
	OS.delay_msec(5)
	return false
