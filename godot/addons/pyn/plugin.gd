@tool
extends EditorPlugin

const PynClient := preload("pyn_client.gd")
const LockDock := preload("lock_dock.gd")
const LockService := preload("lock_service.gd")
const LockMenu := preload("lock_menu.gd")
const LockBar := preload("lock_bar.gd")
const EditWatch := preload("edit_watch.gd")
const Notifier := preload("notifier.gd")
const CLI_SETTING := "pyn/cli_path"

var _dock: EditorDock
var _service: LockService
var _menu: LockMenu
var _notifier: Notifier
var _bars := {}


func _enter_tree() -> void:
	_service = LockService.new(PynClient.new(_cli_path()), _toast)
	_dock = EditorDock.new()
	_dock.title = "Locks"
	_dock.default_slot = EditorDock.DOCK_SLOT_LEFT_UL
	_dock.layout_key = "pyn_locks"
	_dock.custom_minimum_size.x = 240 * EditorInterface.get_editor_scale()
	_dock.add_child(LockDock.new(_service))
	add_dock(_dock)
	# Outside a pyn workspace nothing runs
	if PynClient.in_workspace(ProjectSettings.globalize_path("res://")):
		var watch := EditWatch.new(self)
		_notifier = Notifier.new(_service, watch)
		_menu = LockMenu.new(_service, watch)
		add_context_menu_plugin(EditorContextMenuPlugin.CONTEXT_SLOT_FILESYSTEM, _menu)
		for container in [CONTAINER_CANVAS_EDITOR_MENU, CONTAINER_SPATIAL_EDITOR_MENU]:
			_bars[container] = LockBar.new(_service)
			add_control_to_container(container, _bars[container])
		_service.changed.connect(_refresh_bars)
		_service.busy_changed.connect(_refresh_bars)
		scene_changed.connect(_refresh_bars)
		scene_closed.connect(_refresh_bars)
	_service.start()


func _exit_tree() -> void:
	_service.stop()
	if _menu:
		remove_context_menu_plugin(_menu)
		_menu.close()
		_menu = null
	_notifier = null
	for container in _bars:
		remove_control_from_container(container, _bars[container])
		_bars[container].queue_free()
	_bars.clear()
	remove_dock(_dock)
	_dock.queue_free()


func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_IN and _service:
		_service.refresh_on_focus()


## After the frame, when the editor has settled on its open scene.
func _refresh_bars(_changed = null) -> void:
	for bar in _bars.values():
		bar.refresh.call_deferred()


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
