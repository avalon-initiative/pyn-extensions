@tool
extends EditorPlugin

const PynClient := preload("pyn_client.gd")
const LockDock := preload("lock_dock.gd")
const LockService := preload("lock_service.gd")
const LockMenu := preload("lock_menu.gd")
const Guard := preload("guard.gd")
const CLI_SETTING := "pyn/cli_path"

var _dock: LockDock
var _frame: Control
var _service: LockService
var _menu: LockMenu
var _guard: Guard


func _enter_tree() -> void:
	var client := PynClient.new(_cli_path())
	_service = LockService.new(client, _toast)
	_dock = LockDock.new(_service)
	_menu = LockMenu.new(_service)
	_add_dock()
	add_context_menu_plugin(EditorContextMenuPlugin.CONTEXT_SLOT_FILESYSTEM, _menu)
	# Outside a pyn workspace nothing runs and no save is touched
	if PynClient.in_workspace(ProjectSettings.globalize_path("res://")):
		_guard = Guard.new(self, _service)
		_menu.unlock_with = _guard.unlock
		_guard.attach()
	_service.start()


func _exit_tree() -> void:
	remove_context_menu_plugin(_menu)
	if _guard:
		_guard.detach()
		_guard = null
	_service.stop()
	_remove_dock()


func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_IN and _service:
		_service.refresh_on_focus()
	elif what == NOTIFICATION_WM_CLOSE_REQUEST and _service:
		_service.stop()


## EditorDock from 4.6, where add_control_to_dock is deprecated.
func _add_dock() -> void:
	if ClassDB.class_exists("EditorDock"):
		_frame = ClassDB.instantiate("EditorDock")
		_frame.set("title", "Locks")
		_frame.set("default_slot", 3)
		_frame.set("layout_key", "pyn_locks")
		_frame.add_child(_dock)
		call("add_dock", _frame)
	else:
		add_control_to_dock(DOCK_SLOT_LEFT_BR, _dock)


func _remove_dock() -> void:
	if _frame:
		call("remove_dock", _frame)
		_frame.queue_free()
		_frame = null
	else:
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
