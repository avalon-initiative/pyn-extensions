@tool
extends EditorPlugin

const PynClient := preload("pyn_client.gd")
const LockDock := preload("lock_dock.gd")
const LockService := preload("lock_service.gd")
const LockMenu := preload("lock_menu.gd")
const LockFlow := preload("lock_flow.gd")
const LockBar := preload("lock_bar.gd")
const EditWatch := preload("edit_watch.gd")
const Notifier := preload("notifier.gd")
const CLI_SETTING := "pyn/cli_path"

var _dock: LockDock
var _frame: Control
var _service: LockService
var _flow: LockFlow
var _menu: LockMenu
var _watch: EditWatch
var _notifier: Notifier
var _bars := {}


func _enter_tree() -> void:
	_service = LockService.new(PynClient.new(_cli_path()), _toast)
	_flow = LockFlow.new(_service)
	_dock = LockDock.new(_service)
	_menu = LockMenu.new(_service, _flow)
	_add_dock()
	add_context_menu_plugin(EditorContextMenuPlugin.CONTEXT_SLOT_FILESYSTEM, _menu)
	# Outside a pyn workspace nothing runs
	if PynClient.in_workspace(ProjectSettings.globalize_path("res://")):
		_watch = EditWatch.new(self)
		_watch.attach()
		_notifier = Notifier.new(_service, _watch)
		_service.level_of = _watch.level_of
		for container in [CONTAINER_CANVAS_EDITOR_MENU, CONTAINER_SPATIAL_EDITOR_MENU]:
			var bar := LockBar.new(_service, _flow.lock)
			add_control_to_container(container, bar)
			_bars[container] = bar
		_service.changed.connect(_refresh_bars)
		_service.busy_changed.connect(_refresh_bars)
		scene_changed.connect(_on_scene)
		scene_closed.connect(_refresh_later)
	_service.start()


func _exit_tree() -> void:
	_service.stop()
	_flow.close()
	remove_context_menu_plugin(_menu)
	if _watch:
		_watch.detach()
		_watch = null
		_service.changed.disconnect(_refresh_bars)
		_service.busy_changed.disconnect(_refresh_bars)
		scene_changed.disconnect(_on_scene)
		scene_closed.disconnect(_refresh_later)
		for container in _bars:
			remove_control_from_container(container, _bars[container])
			_bars[container].queue_free()
		_bars.clear()
	_remove_dock()


func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_IN and _service:
		_service.refresh_on_focus()


## The edited scene is not the new one yet when scene_changed is emitted (4.4), so the signal's scene is used.
func _on_scene(root: Node) -> void:
	for bar in _bars.values():
		bar.refresh(root)


func _refresh_later(_path = null) -> void:
	_refresh_bars.call_deferred()


func _refresh_bars(_paths = null) -> void:
	for bar in _bars.values():
		bar.refresh()


## EditorDock from 4.6, where add_control_to_dock is deprecated.
func _add_dock() -> void:
	if ClassDB.class_exists("EditorDock"):
		_frame = ClassDB.instantiate("EditorDock")
		_frame.set("title", "Locks")
		_frame.set("default_slot", 0)
		_frame.set("layout_key", "pyn_locks")
		_frame.add_child(_dock)
		call("add_dock", _frame)
	else:
		add_control_to_dock(DOCK_SLOT_LEFT_UL, _dock)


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
