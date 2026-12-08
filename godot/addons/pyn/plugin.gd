@tool
extends EditorPlugin

const PynClient := preload("pyn_client.gd")
const LockDock := preload("lock_dock.gd")
const CLI_SETTING := "pyn/cli_path"

var _dock: LockDock


func _enter_tree() -> void:
	_dock = LockDock.new(PynClient.new(_cli_path()))
	add_control_to_dock(DOCK_SLOT_LEFT_BR, _dock)


func _exit_tree() -> void:
	remove_control_from_docks(_dock)
	_dock.queue_free()


## PYN_BIN, then the editor setting, then pyn on the PATH.
func _cli_path() -> String:
	var settings := EditorInterface.get_editor_settings()
	if not settings.has_setting(CLI_SETTING):
		settings.set_setting(CLI_SETTING, "")
	settings.add_property_info({"name": CLI_SETTING, "type": TYPE_STRING, "hint": PROPERTY_HINT_GLOBAL_FILE})
	var env := OS.get_environment("PYN_BIN")
	if not env.is_empty():
		return env
	var chosen: String = settings.get_setting(CLI_SETTING)
	return "pyn" if chosen.is_empty() else chosen
