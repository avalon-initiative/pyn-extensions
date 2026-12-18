@tool
extends VBoxContainer
## Lists the locks on files in this project.

const PynClient := preload("pyn_client.gd")

## Emitted on the main thread when a read finished.
signal reloaded

var client: PynClient
var tree := Tree.new()
var message := Label.new()
var button := Button.new()
var _thread: Thread


func _init(pyn_client: PynClient = null) -> void:
	client = pyn_client if pyn_client else PynClient.new()
	name = "Locks"
	button.text = "Refresh"
	button.pressed.connect(refresh)
	message.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	tree.columns = 2
	tree.column_titles_visible = true
	tree.set_column_title(0, "File")
	tree.set_column_title(1, "Held by")
	tree.hide_root = true
	tree.size_flags_vertical = Control.SIZE_EXPAND_FILL
	for child in [button, message, tree]:
		add_child(child)


func _ready() -> void:
	refresh()


func _exit_tree() -> void:
	if _thread:
		_thread.wait_to_finish()
		_thread = null


func is_busy() -> bool:
	return _thread != null


func refresh() -> void:
	if _thread:
		return
	button.disabled = true
	message.text = "Reading locks..."
	_thread = Thread.new()
	_thread.start(_read)


func _read() -> void:
	var result := client.check()
	if result.ok:
		result = client.locks()
	_show.call_deferred(result)


func _show(result: Dictionary) -> void:
	if _thread:
		_thread.wait_to_finish()
		_thread = null
	button.disabled = false
	reloaded.emit()
	tree.clear()
	if not result.ok:
		message.text = result.message
		return
	var prefix := PynClient.project_prefix(ProjectSettings.globalize_path("res://"))
	var root := tree.create_item()
	for lock in result.data.locks:
		var path := PynClient.to_res_path(lock.path, prefix)
		if path.is_empty():
			continue
		var item := tree.create_item(root)
		item.set_text(0, path.trim_prefix("res://"))
		item.set_text(1, lock.get("owner", "someone"))
		if lock.has("expires_at"):
			item.set_tooltip_text(1, "Lease ends " + lock.expires_at)
	var count := root.get_child_count()
	message.text = "No files are locked." if count == 0 else "%d locked" % count
