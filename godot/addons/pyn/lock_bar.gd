@tool
extends HBoxContainer
## A line in the 2D and 3D editor's menu bar while the edited scene is exclusive and not yours.

const PynClient := preload("pyn_client.gd")
const LockService := preload("lock_service.gd")
const Rules := preload("rules.gd")

var service: LockService
var label := Label.new()
var button := Button.new()


func _init(lock_service: LockService) -> void:
	service = lock_service
	name = "PynLockBar"
	button.text = "Lock"
	button.pressed.connect(_pressed)
	add_child(label)
	add_child(button)
	visible = false


func refresh() -> void:
	var path := _path()
	var info: Dictionary = service.states.get(path, {})
	visible = service.known and Rules.warns(info)
	if not visible:
		return
	label.text = Rules.bar_text(path, info, service.stale)
	tooltip_text = label.text
	label.tooltip_text = label.text
	button.visible = info.state == PynClient.State.FREE
	button.disabled = service.is_busy()


func _path() -> String:
	var root := EditorInterface.get_edited_scene_root()
	return root.scene_file_path if root else ""


func _pressed() -> void:
	service.lock_files([_path()])
