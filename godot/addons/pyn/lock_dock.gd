@tool
extends VBoxContainer
## Lists every lock in the repository, from the lock service.

const PynClient := preload("pyn_client.gd")
const LockService := preload("lock_service.gd")

var service: LockService
var tree := Tree.new()
var message := Label.new()
var button := Button.new()


func _init(lock_service: LockService = null) -> void:
	service = lock_service
	name = "Locks"
	button.text = "Refresh"
	button.pressed.connect(service.refresh)
	message.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	tree.columns = 2
	tree.column_titles_visible = true
	tree.set_column_title(0, "File")
	tree.set_column_title(1, "Held by")
	tree.hide_root = true
	tree.set_column_expand(1, false)
	tree.set_column_custom_minimum_width(1, 70)
	tree.set_column_clip_content(0, true)
	tree.custom_minimum_size.x = 220 * EditorInterface.get_editor_scale()
	tree.size_flags_vertical = Control.SIZE_EXPAND_FILL
	for child in [button, message, tree]:
		add_child(child)
	service.changed.connect(_show)
	service.busy_changed.connect(_busy)
	_show()


func _busy() -> void:
	button.disabled = service.is_busy()
	if service.is_busy() and not service.known:
		message.text = "Reading locks..."


func _show(_paths := []) -> void:
	tree.clear()
	if not service.known:
		message.text = service.message if not service.message.is_empty() else "Reading locks..."
		return
	var old := "  Out of date: %s" % service.message if service.stale else ""
	var root := tree.create_item()
	var paths := service.states.keys()
	paths.sort()
	for path in paths:
		var info: Dictionary = service.states[path]
		if info.state != PynClient.State.YOURS and info.state != PynClient.State.TAKEN:
			continue
		var item := tree.create_item(root)
		item.set_text(0, PynClient.cli_path(path) if path.begins_with("res://") else path + " (outside this project)")
		item.set_text(1, info.owner if not info.owner.is_empty() else "someone")
		if not info.expires_at.is_empty():
			item.set_tooltip_text(1, "Lease ends " + info.expires_at)
	var count := root.get_child_count()
	message.text = ("No files are locked." if count == 0 else "%d locked." % count) + old
