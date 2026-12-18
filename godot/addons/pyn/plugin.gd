@tool
extends EditorPlugin

const PynClient := preload("pyn_client.gd")
const LockDock := preload("lock_dock.gd")
const LockService := preload("lock_service.gd")
const LockMenu := preload("lock_menu.gd")
const CLI_SETTING := "pyn/cli_path"

var _dock: LockDock
var _service: LockService
var _menu: LockMenu


func _enter_tree() -> void:
	var client := PynClient.new(_cli_path())
	_dock = LockDock.new(client)
	_service = LockService.new(client, _toast)
	_menu = LockMenu.new(_service)
	_dock.reloaded.connect(_service.refresh)
	_service.finished.connect(_dock.refresh)
	add_control_to_dock(DOCK_SLOT_LEFT_BR, _dock)
	add_context_menu_plugin(EditorContextMenuPlugin.CONTEXT_SLOT_FILESYSTEM, _menu)


func _exit_tree() -> void:
	remove_context_menu_plugin(_menu)
	_service.stop()
	remove_control_from_docks(_dock)
	_dock.queue_free()


static func _toast(message: String) -> void:
	EditorInterface.get_editor_toaster().push_toast(message, EditorToaster.SEVERITY_ERROR)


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
